package io.github.mattg8892.dailyhud;

import android.app.Notification;
import android.content.Context;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;

/** Reads Google Maps' navigation notification, when that is switched on in Setup. */
final class MapsWatch {

    private static final String MAPS = "com.google.android.apps.maps";

    private MapsWatch() {}

    static boolean on(Context c) { return c.getSharedPreferences("maps", Context.MODE_PRIVATE).getBoolean("on", false); }

    static void set(Context c, boolean on) {
        c.getSharedPreferences("maps", Context.MODE_PRIVATE).edit().putBoolean("on", on).apply();
        if (on) ReplyListenerService.lookAgain();          // directions may already be running
        else if (Nav.clear()) Bridge.changed();
    }

    /** Returns true when the glasses have something new to show. */
    static boolean take(Context c, StatusBarNotification sbn) {
        if (sbn == null || !MAPS.equals(sbn.getPackageName()) || !on(c)) return false;
        Notification n = sbn.getNotification();
        if (n == null || n.extras == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return false;
        Bundle x = n.extras;
        String title = text(x, Notification.EXTRA_TITLE);
        String text = text(x, Notification.EXTRA_TEXT);
        String small = text(x, Notification.EXTRA_SUB_TEXT);
        boolean ongoing = (n.flags & (Notification.FLAG_ONGOING_EVENT | Notification.FLAG_FOREGROUND_SERVICE)) != 0;
        // Maps also posts traffic alerts, reviews and location sharing: only directions count.
        if (!Notification.CATEGORY_NAVIGATION.equals(n.category) && !(ongoing && Nav.startsWithDistance(title, text))) return false;
        StringBuilder all = new StringBuilder("category: " + n.category);
        for (String k : x.keySet()) {
            Object v = x.get(k);
            if (v instanceof CharSequence && v.toString().length() > 0 && !k.contains("template")) all.append('\n').append(k.replace("android.", "")).append(": ").append(v);
        }
        return Nav.put(sbn.getKey(), title, text, small, all.toString());
    }

    private static String text(Bundle x, String key) {
        CharSequence s = x.getCharSequence(key);
        return s == null ? "" : s.toString();
    }
}
