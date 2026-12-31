package io.github.mattg8892.dailyhud;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Person;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.StatusBarNotification;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** Watches the phone app's own notifications for a ringing call and for missed calls. */
final class CallWatch {

    private static final Pattern ANSWER = Pattern.compile("answer|accept", Pattern.CASE_INSENSITIVE);
    private static final Pattern DECLINE = Pattern.compile("decline|reject|hang up|dismiss", Pattern.CASE_INSENSITIVE);
    private static final Pattern GENERIC = Pattern.compile("incoming|calling|call from|ringing|missed call", Pattern.CASE_INSENSITIVE);
    private static final Pattern MISSED = Pattern.compile("missed call", Pattern.CASE_INSENSITIVE);
    private static final Pattern PHONE_APP = Pattern.compile("dialer|incallui|telecom|\\.phone", Pattern.CASE_INSENSITIVE);

    private static String ringKey;
    private static String ringWho = "";
    private static long ringSince;
    private static PendingIntent answer;
    private static PendingIntent decline;
    private static final Map<String, String> missed = new LinkedHashMap<>();

    private CallWatch() {}

    static synchronized boolean ringing() { return ringKey != null; }
    static synchronized String who() { return ringWho; }
    static synchronized long since() { return ringSince; }
    static synchronized boolean canAnswer() { return answer != null; }
    static synchronized boolean canDecline() { return decline != null; }
    static synchronized List<String> missedWho() { return new ArrayList<>(missed.values()); }

    static synchronized void onPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        Bundle x = n.extras == null ? new Bundle() : n.extras;
        String title = text(x.getCharSequence(Notification.EXTRA_TITLE));
        String body = text(x.getCharSequence(Notification.EXTRA_TEXT));
        String key = sbn.getKey();

        boolean phoneApp = PHONE_APP.matcher(sbn.getPackageName()).find();
        if ("missed_call".equals(n.category) || (phoneApp && (MISSED.matcher(title).find() || MISSED.matcher(body).find()))) {
            String name = MISSED.matcher(title).find() ? body : title;
            missed.put(key, name.isEmpty() ? "Unknown" : name);
            return;
        }
        if (!Notification.CATEGORY_CALL.equals(n.category)) return;

        PendingIntent a = intent(x, "android.answerIntent");
        PendingIntent d = intent(x, "android.declineIntent");
        if (n.actions != null) {
            for (Notification.Action action : n.actions) {
                if (action == null || action.actionIntent == null || action.title == null) continue;
                String label = action.title.toString();
                if (a == null && ANSWER.matcher(label).find()) a = action.actionIntent;
                else if (d == null && DECLINE.matcher(label).find()) d = action.actionIntent;
            }
        }
        int type = x.getInt("android.callType", 0);          // 1 = incoming, 2 = ongoing
        boolean incoming = type == 1 || (type == 0 && a != null);
        if (!incoming) {                                      // answered: no longer ringing
            if (key.equals(ringKey)) clearRing();
            return;
        }
        String name = "";
        try {
            Parcelable p = x.getParcelable("android.callPerson");
            if (p instanceof Person && ((Person) p).getName() != null) name = ((Person) p).getName().toString();
        } catch (RuntimeException ignored) {
            // Fall back to the notification's text.
        }
        if (name.isEmpty()) name = GENERIC.matcher(title).find() && !body.isEmpty() ? body : title;
        if (name.isEmpty()) name = "Unknown caller";
        if (!key.equals(ringKey)) ringSince = System.currentTimeMillis();
        ringKey = key;
        ringWho = name;
        answer = a;
        decline = d;
    }

    static synchronized void onRemoved(StatusBarNotification sbn) {
        if (sbn == null) return;
        String key = sbn.getKey();
        if (key.equals(ringKey)) clearRing();
        missed.remove(key);
    }

    /** "answer" or "decline". Returns null on success or a short reason. */
    static String act(Context context, String what) {
        PendingIntent target;
        synchronized (CallWatch.class) {
            target = "answer".equals(what) ? answer : decline;
        }
        if (target == null) return "The phone did not offer that for this call.";
        try {
            target.send(context, 0, new Intent());
            return null;
        } catch (PendingIntent.CanceledException | RuntimeException e) {
            return "The call is no longer ringing.";
        }
    }

    private static void clearRing() {
        ringKey = null;
        ringWho = "";
        answer = null;
        decline = null;
    }

    private static PendingIntent intent(Bundle x, String name) {
        try {
            Parcelable p = x.getParcelable(name);
            return p instanceof PendingIntent ? (PendingIntent) p : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static String text(CharSequence c) {
        return c == null ? "" : c.toString().trim();
    }
}
