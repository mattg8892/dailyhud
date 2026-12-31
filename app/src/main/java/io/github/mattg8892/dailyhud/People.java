package io.github.mattg8892.dailyhud;

import android.Manifest;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract;
import android.telecom.TelecomManager;
import android.telephony.SmsManager;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Quick contacts: the people starred as Favorites in the phone's Contacts app.
 *
 * The glasses only ever get a name and a short id. Phone numbers stay in this app, which sends
 * the text or places the call itself, through the phone's normal texting and calling.
 */
final class People {

    static final class Person {
        String id;       // the contact's id on this phone
        String name;
        int pinned;          // place in the phone's Favorites, or 0 when it has none
        String number;
    }

    private static final int MAX = 15;
    private static List<Person> last = new ArrayList<>();
    private static long readAt;

    private People() {}

    static boolean canRead(Context c) { return PhoneInfo.has(c, Manifest.permission.READ_CONTACTS); }
    static boolean canText(Context c) { return PhoneInfo.has(c, Manifest.permission.SEND_SMS); }
    static boolean canCall(Context c) { return PhoneInfo.has(c, Manifest.permission.CALL_PHONE); }

    /** Favorites with a phone number, by name. Read at most once a minute. */
    static synchronized List<Person> list(Context context) {
        long now = System.currentTimeMillis();
        if (now - readAt > 60_000 || (last.isEmpty() && now - readAt > 5_000)) {
            readAt = now;
            last = read(context);
        }
        return last;
    }

    /** Says where the order of the list came from, for the phone screen. */
    static volatile String orderNote = "";

    private static List<Person> read(Context context) {
        if (!canRead(context)) return new ArrayList<>();
        // First try with the phone's own Favorites order. A phone that does not offer it gets the
        // same list without it.
        List<Person> people = read(context, true);
        if (people == null) people = read(context, false);
        if (people == null) return new ArrayList<>();
        boolean ordered = false;
        for (Person p : people) if (p.pinned > 0) { ordered = true; break; }
        if (ordered) {
            // In the order they sit in the phone's Favorites; any without a place go last, by name.
            java.util.Collections.sort(people, (x, y) -> {
                boolean px = x.pinned > 0;
                boolean py = y.pinned > 0;
                if (px && py) return Integer.compare(x.pinned, y.pinned);
                if (px != py) return px ? -1 : 1;
                return x.name.compareToIgnoreCase(y.name);
            });
            orderNote = "Quick contacts are in your phone's Favorites order.";
        } else {
            orderNote = people.isEmpty() ? "" : "Quick contacts are in name order: this phone does not share its Favorites order.";
        }
        if (people.size() > MAX) people = new ArrayList<>(people.subList(0, MAX));
        return people;
    }

    /** Null when the phone refuses the question (for instance, it has no Favorites order to give). */
    private static List<Person> read(Context context, boolean withOrder) {
        Map<String, Person> byId = new LinkedHashMap<>();
        Map<String, Integer> rank = new LinkedHashMap<>();
        String[] plain = {
                ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER,
                ContactsContract.CommonDataKinds.Phone.TYPE,
                ContactsContract.CommonDataKinds.Phone.IS_SUPER_PRIMARY,
        };
        String[] cols = plain;
        if (withOrder) {
            cols = java.util.Arrays.copyOf(plain, plain.length + 1);
            cols[plain.length] = ContactsContract.Contacts.PINNED;
        }
        try (Cursor c = context.getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI, cols,
                ContactsContract.CommonDataKinds.Phone.STARRED + "=1", null,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC")) {
            if (c == null) return null;
            while (c.moveToNext()) {
                String id = c.getString(0);
                String name = c.getString(1);
                String number = c.getString(2);
                if (id == null || number == null || number.trim().isEmpty()) continue;
                if (name == null || name.trim().isEmpty()) name = number;
                // One number per person: the one marked default, else a mobile, else the first.
                int score = c.getInt(4) != 0 ? 3
                        : c.getInt(3) == ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE ? 2 : 1;
                Integer had = rank.get(id);
                if (had != null && had >= score) continue;
                Person p = new Person();
                p.id = id;
                p.name = name.trim();
                p.number = number.trim();
                p.pinned = withOrder && !c.isNull(5) ? c.getInt(5) : 0;
                byId.put(id, p);
                rank.put(id, score);
            }
        } catch (RuntimeException e) {
            // No contacts on this phone, access was taken away, or it does not know that column.
            return withOrder ? null : new ArrayList<>();
        }
        return new ArrayList<>(byId.values());
    }

    static Person find(Context context, String id) {
        for (Person p : list(context)) if (p.id.equals(id)) return p;
        return null;
    }

    /** Matches a spoken name ("my wife", "Dad") to one quick contact, or null when none or several fit. */
    static Person byName(Context context, String spoken) {
        String want = spoken == null ? "" : spoken.trim().toLowerCase(Locale.US);
        if (want.isEmpty()) return null;
        Person partial = null;
        int partials = 0;
        for (Person p : list(context)) {
            String name = p.name.toLowerCase(Locale.US);
            if (name.equals(want)) return p;
            if (name.contains(want) || want.contains(name)) {
                partial = p;
                partials++;
            }
        }
        return partials == 1 ? partial : null;
    }

    /** Sends a text as an ordinary SMS from this phone. Returns null on success or a short reason. */
    static String text(Context context, String id, String message) {
        String body = message == null ? "" : message.trim();
        if (body.isEmpty()) return "Empty message";
        if (!canText(context)) return "Open DailyHUD on the phone and tap \"Allow sending texts\".";
        Person p = find(context, id);
        if (p == null) return "That person is no longer in your Favorites.";
        try {
            SmsManager sms = android.os.Build.VERSION.SDK_INT >= 31
                    ? context.getSystemService(SmsManager.class) : SmsManager.getDefault();
            ArrayList<String> parts = sms.divideMessage(body);
            sms.sendMultipartTextMessage(p.number, null, parts, null, null);
            return null;
        } catch (RuntimeException e) {
            return "The phone would not send it (" + e.getClass().getSimpleName() + ").";
        }
    }

    /** Places a phone call from this phone. Returns null on success or a short reason. */
    static String call(Context context, String id) {
        if (!canCall(context)) return "Open DailyHUD on the phone and tap \"Allow phone calls\".";
        Person p = find(context, id);
        if (p == null) return "That person is no longer in your Favorites.";
        try {
            TelecomManager telecom = (TelecomManager) context.getSystemService(Context.TELECOM_SERVICE);
            telecom.placeCall(Uri.fromParts("tel", p.number, null), null);
            return null;
        } catch (RuntimeException e) {
            return "The phone would not place the call (" + e.getClass().getSimpleName() + ").";
        }
    }
}
