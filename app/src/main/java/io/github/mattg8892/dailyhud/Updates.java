package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Looks for a newer DailyHUD on GitHub, at most once a day and only while the app is open.
 * It asks for the latest version number and sends nothing about the user. It never downloads or
 * installs anything: the notice opens the release page in the browser.
 */
final class Updates {

    static final String PAGE = "https://github.com/mattg8892/dailyhud/releases/latest";
    private static final String LATEST = "https://api.github.com/repos/mattg8892/dailyhud/releases/latest";
    private static final long EVERY_MS = 24 * 60 * 60_000L;
    private static boolean busy;

    private Updates() {}

    static String installed(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; }
        catch (Exception e) { return "0"; }
    }

    /** The newer version's number, or "" when this one is current as far as is known. */
    static String available(Context c) {
        String latest = prefs(c).getString("latest", "");
        return newer(latest, installed(c)) ? latest : "";
    }

    /** Checks when it is due, or right away when asked to. `then` runs on the main thread with a line to show. */
    static synchronized void check(Context context, boolean now, java.util.function.Consumer<String> then) {
        final Context c = context.getApplicationContext();
        long last = prefs(c).getLong("checked", 0);
        long age = System.currentTimeMillis() - last;
        if (busy || (!now && age >= 0 && age < EVERY_MS)) return;
        busy = true;
        Thread t = new Thread(() -> {
            String line;
            try {
                HttpURLConnection h = (HttpURLConnection) new URL(LATEST).openConnection();
                h.setConnectTimeout(8000);
                h.setReadTimeout(8000);
                h.setRequestProperty("Accept", "application/vnd.github+json");
                h.setRequestProperty("User-Agent", "DailyHUD");
                int code = h.getResponseCode();
                String tag = "";
                if (code == 200) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    try (InputStream in = h.getInputStream()) {
                        byte[] chunk = new byte[4096];
                        int n;
                        while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
                    }
                    tag = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8)).optString("tag_name", "").replaceFirst("^v", "");
                }
                h.disconnect();
                if (code == 200 || code == 404) {              // 404: nothing has been released yet
                    prefs(c).edit().putLong("checked", System.currentTimeMillis()).putString("latest", tag).apply();
                    line = newer(tag, installed(c)) ? "Version " + tag + " is available." : "You have the latest version.";
                } else line = "GitHub answered " + code + ". Try again later.";
            } catch (Exception e) {
                line = "Could not reach GitHub.";
            }
            synchronized (Updates.class) { busy = false; }
            final String said = line;
            new Handler(Looper.getMainLooper()).post(() -> then.accept(said));
        }, "dailyhud-update");
        t.setDaemon(true);
        t.start();
    }

    /** True when version a is newer than b, comparing the numbers one by one ("0.10.0" is newer than "0.9.2"). */
    static boolean newer(String a, String b) {
        if (a == null || !a.matches("\\d+(\\.\\d+)*")) return false;
        String[] x = a.split("\\.");
        String[] y = b.split("[^0-9]+");
        for (int i = 0; i < Math.max(x.length, y.length); i++) {
            long p = i < x.length ? num(x[i]) : 0;
            long q = i < y.length ? num(y[i]) : 0;
            if (p != q) return p > q;
        }
        return false;
    }

    private static long num(String s) {
        try { return Long.parseLong(s); } catch (NumberFormatException e) { return 0; }
    }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("updates", Context.MODE_PRIVATE); }
}
