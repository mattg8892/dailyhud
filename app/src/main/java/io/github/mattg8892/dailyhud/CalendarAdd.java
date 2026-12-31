package io.github.mattg8892.dailyhud;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Reminders;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;

/** Puts an event on one of the phone's calendars: the one picked in Setup. It never changes or deletes one. */
final class CalendarAdd {

    static final class Cal {
        final long id;
        final String name;
        final String account;
        final boolean primary;
        Cal(long id, String name, String account, boolean primary) { this.id = id; this.name = name; this.account = account; this.primary = primary; }
    }

    private static final int REMIND_MINUTES = 60;

    private CalendarAdd() {}

    static boolean allowed(Context c) {
        return PhoneInfo.canReadCalendar(c) && PhoneInfo.has(c, Manifest.permission.WRITE_CALENDAR);
    }

    /** Calendars that new events can be put on. */
    static List<Cal> calendars(Context c) {
        List<Cal> out = new ArrayList<>();
        if (!PhoneInfo.canReadCalendar(c)) return out;
        String[] cols = {Calendars._ID, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ACCOUNT_NAME, Calendars.IS_PRIMARY};
        try (Cursor q = c.getContentResolver().query(Calendars.CONTENT_URI, cols,
                Calendars.CALENDAR_ACCESS_LEVEL + " >= " + Calendars.CAL_ACCESS_CONTRIBUTOR + " AND " + Calendars.VISIBLE + " = 1", null, Calendars.CALENDAR_DISPLAY_NAME)) {
            while (q != null && q.moveToNext()) {
                String name = q.getString(1);
                String account = q.getString(2);
                out.add(new Cal(q.getLong(0), name == null || name.isEmpty() ? "Calendar" : name, account == null ? "" : account,
                        q.getInt(3) == 1 || name != null && name.equals(account)));
            }
        } catch (RuntimeException ignored) {
            // No calendar on this phone.
        }
        return out;
    }

    /** The picked calendar, else the main one of an account, else the first. Null when there is none. */
    static Cal chosen(Context c) {
        List<Cal> all = calendars(c);
        SharedPreferences p = prefs(c);
        String name = p.getString("name", null);
        String account = p.getString("account", "");
        for (Cal k : all) if (k.name.equals(name) && k.account.equals(account)) return k;
        for (Cal k : all) if (k.primary) return k;
        return all.isEmpty() ? null : all.get(0);
    }

    static boolean picked(Context c) { return prefs(c).contains("name"); }

    static void pick(Context c, Cal k) { prefs(c).edit().putString("name", k.name).putString("account", k.account).apply(); }

    /** Adds it. Returns null when it is on the calendar (also when the very same event already was), or a reason. */
    static String add(Context c, String title, String when, int minutes) {
        String t = title == null ? "" : title.replaceAll("\\s+", " ").trim();
        String start = When.tidy(when);
        if (t.isEmpty()) return "The event has no name";
        if (start == null) return "That date did not make sense";
        if (!allowed(c)) return "Open DailyHUD on the phone, go to Setup, and tap \"Allow adding events\".";
        Cal cal = chosen(c);
        if (cal == null) return "No calendar on this phone can take new events.";
        boolean allDay = !When.timed(start);
        long begin;
        long end;
        if (allDay) {
            LocalDate day = LocalDate.parse(start);
            begin = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
            end = day.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
        } else {
            begin = LocalDateTime.parse(start).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
            end = begin + Math.max(5, Math.min(24 * 60, minutes)) * 60_000L;
        }
        ContentResolver r = c.getContentResolver();
        try {
            // A second try after a slow answer must not put the same thing on twice.
            try (Cursor q = r.query(Events.CONTENT_URI, new String[] {Events._ID},
                    Events.CALENDAR_ID + " = ? AND " + Events.TITLE + " = ? AND " + Events.DTSTART + " = ? AND " + Events.DELETED + " = 0",
                    new String[] {String.valueOf(cal.id), t, String.valueOf(begin)}, null)) {
                if (q != null && q.moveToFirst()) return null;
            }
            ContentValues v = new ContentValues();
            v.put(Events.CALENDAR_ID, cal.id);
            v.put(Events.TITLE, t);
            v.put(Events.DTSTART, begin);
            v.put(Events.DTEND, end);
            v.put(Events.ALL_DAY, allDay ? 1 : 0);
            v.put(Events.EVENT_TIMEZONE, allDay ? "UTC" : ZoneId.systemDefault().getId());
            Uri made = r.insert(Events.CONTENT_URI, v);
            if (made == null) return "The calendar did not take it";
            if (!allDay) {
                try {
                    ContentValues remind = new ContentValues();
                    remind.put(Reminders.EVENT_ID, ContentUris.parseId(made));
                    remind.put(Reminders.MINUTES, REMIND_MINUTES);
                    remind.put(Reminders.METHOD, Reminders.METHOD_ALERT);
                    r.insert(Reminders.CONTENT_URI, remind);
                } catch (RuntimeException ignored) {
                    // The event is on; it just has no reminder.
                }
            }
        } catch (RuntimeException e) {
            return "The calendar did not take it";
        }
        PhoneInfo.forgetEvents();
        Bridge.changed();
        return null;
    }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("calendar", Context.MODE_PRIVATE); }
}
