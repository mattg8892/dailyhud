package io.github.mattg8892.dailyhud;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Notifications from the apps picked in Setup, waiting to pop up on the glasses. They are kept in
 * memory only, for ten minutes at most, and are never sent anywhere else (Claude does not see them).
 */
final class Alerts {

    static final class Alert {
        final String id;
        final String key;
        final String app;
        final String text;
        final long at;
        Alert(String id, String key, String app, String text, long at) { this.id = id; this.key = key; this.app = app; this.text = text; this.at = at; }
    }

    static final long KEEP_MS = 10 * 60_000L;
    static final int SHOW = 3;                    // waiting at once; a flood keeps only the newest
    private static final int MAX_TEXT = 1200;

    private static final List<Alert> waiting = new ArrayList<>();      // oldest first
    // What each notification last said, so an app that posts the same thing again does not pop up again.
    private static final Map<String, String> said = new LinkedHashMap<String, String>() {
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> e) { return size() > 200; }
    };
    private static long next = System.currentTimeMillis();              // ids are not reused after a restart

    private Alerts() {}

    /** Returns true when there is something new to show. */
    static synchronized boolean put(String key, String app, String title, String text, long now) {
        String t = flat(title);
        String x = flat(text);
        if (t.equalsIgnoreCase(app)) t = "";
        String all = t.isEmpty() ? x : x.isEmpty() ? t : x.startsWith(t) ? x : t + ": " + x;
        if (all.isEmpty() || all.equals(said.get(key))) return false;
        said.put(key, all);
        if (all.length() > MAX_TEXT) all = all.substring(0, MAX_TEXT) + "…";
        waiting.removeIf(a -> a.key.equals(key));                       // a newer version replaces the one waiting
        waiting.add(new Alert(String.valueOf(next++), key, app, all, now));
        while (waiting.size() > SHOW) waiting.remove(0);
        return true;
    }

    static synchronized List<Alert> list(long now) {
        waiting.removeIf(a -> now - a.at > KEEP_MS || a.at - now > KEEP_MS);
        return new ArrayList<>(waiting);
    }

    /** Shown or closed on the glasses. The notification itself stays on the phone. */
    static synchronized void done(String id) { waiting.removeIf(a -> a.id.equals(id)); }

    /** Opened or swiped away on the phone. */
    static synchronized boolean removed(String key) {
        said.remove(key);
        return waiting.removeIf(a -> a.key.equals(key));
    }

    static synchronized void clear() { waiting.clear(); said.clear(); }

    private static String flat(String s) { return s == null ? "" : s.replaceAll("\\s+", " ").trim(); }
}
