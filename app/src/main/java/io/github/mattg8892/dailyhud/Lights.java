package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.nio.charset.StandardCharsets;

/** The user's own Hue Bridge: finding it, connecting to it once, and carrying out what was asked. */
final class Lights {

    private Lights() {}

    static final class Result { boolean ok; String text; Result(boolean ok, String text) { this.ok = ok; this.text = text; } }
    static final class Found { String ip, id; }

    private static final String LOST = "Could not reach your Hue Bridge. Is the phone on your home Wi-Fi?";
    private static final long LAST_MS = 120_000;

    private static Hue.Home home;
    private static long readAt;
    private static HueWire wire;
    private static boolean reading;
    private static volatile boolean away;
    private static Hue.Place last;
    private static long lastAt;
    private static JSONObject wish;      // waiting for "which room?"
    private static long wishAt;
    private static long lookedAt;

    private static SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences("hue", Context.MODE_PRIVATE); }

    static boolean isSet(Context c) { return HueKey.isSet(c) && !prefs(c).getString("ip", "").isEmpty() && !prefs(c).getString("pin", "").isEmpty(); }

    static synchronized void forget(Context c) {
        HueKey.remove(c);
        prefs(c).edit().clear().apply();
        home = null; wire = null; last = null; wish = null; readAt = 0;
    }

    private static synchronized HueWire wire(Context c) {
        if (wire == null) wire = new HueWire(prefs(c).getString("ip", ""), HueKey.get(c), prefs(c).getString("pin", ""));
        return wire;
    }

    private static synchronized Hue.Home known(Context c) {
        if (home == null) try { home = Hue.Home.load(new JSONObject(prefs(c).getString("home", "{}"))); } catch (Exception e) { home = new Hue.Home(); }
        return home;
    }

    /** One request to the bridge. If it is not where it was, it is looked for, at most once a minute. */
    private static Object send(Context c, String method, String path, JSONObject body) throws Exception {
        HueWire w = wire(c);
        try {
            Object out = w.send(method, path, body, 443);
            away = false;
            return out;
        } catch (IOException e) {
            synchronized (Lights.class) {
                if (System.currentTimeMillis() - lookedAt < 60_000) { away = true; throw e; }
                lookedAt = System.currentTimeMillis();
            }
            String id = prefs(c).getString("id", "");
            for (Found f : nearby(c, 2500)) {
                if (f.ip.equals(w.ip) || (!id.isEmpty() && !f.id.isEmpty() && !f.id.equalsIgnoreCase(id))) continue;
                HueWire moved = new HueWire(f.ip, HueKey.get(c), prefs(c).getString("pin", ""));
                try {
                    Object out = moved.send(method, path, body, 443);
                    synchronized (Lights.class) { wire = moved; }
                    prefs(c).edit().putString("ip", f.ip).apply();
                    away = false;
                    return out;
                } catch (IOException ignored) { /* not this one */ }
            }
            away = true;
            throw e;
        }
    }

    /** Reads what there is and how it stands. Blocks. */
    static void read(Context c) throws Exception {
        Object o = send(c, "GET", "/clip/v2/resource", null);
        JSONArray data = o instanceof JSONObject ? ((JSONObject) o).optJSONArray("data") : null;
        if (data == null) throw new IllegalStateException("nothing came back");
        Hue.Home h = Hue.Home.read(data);
        synchronized (Lights.class) { home = h; readAt = System.currentTimeMillis(); }
        prefs(c).edit().putString("home", h.save().toString()).apply();
    }

    /** A question may be coming: have the lights' state at hand. */
    static void warm(Context context) {
        final Context c = context.getApplicationContext();
        if (!isSet(c)) return;
        synchronized (Lights.class) {
            if (reading || System.currentTimeMillis() - readAt < 15_000) return;
            reading = true;
        }
        Thread t = new Thread(() -> {
            try { read(c); } catch (Exception ignored) { /* the last known names do */ }
            finally { synchronized (Lights.class) { reading = false; } }
        }, "dailyhud-hue");
        t.setDaemon(true);
        t.start();
    }

    /** What Claude is told about the lights. Null when no bridge is connected. */
    static String describe(Context c, String question) {
        if (!isSet(c)) return null;
        if (question.toLowerCase(Locale.US).matches(".*\\b(lights?|lamps?|bright\\w*|dim\\w*|scenes?|dark\\w*)\\b.*")) {
            boolean old;
            synchronized (Lights.class) { old = System.currentTimeMillis() - readAt > 15_000; }
            if (old) try { read(c); } catch (Exception ignored) { /* said below */ }
        }
        boolean stale;
        synchronized (Lights.class) { stale = away || System.currentTimeMillis() - readAt > 120_000; }
        return (stale ? "(The bridge has not answered just now, so on and off below may be out of date.)\n" : "") + known(c).describe();
    }

    /** Plain requests, done at once without asking Claude. Null when the words are not plainly about lights. Blocks. */
    static Result hear(Context c, String said, boolean fresh) {
        if (!isSet(c)) return null;
        try {
            Hue.Home h = known(c);
            JSONObject waiting;
            Hue.Place before;
            synchronized (Lights.class) {
                long now = System.currentTimeMillis();
                waiting = !fresh && now - wishAt < 60_000 ? wish : null;
                wish = null;
                before = now - lastAt < LAST_MS ? last : null;
            }
            if (waiting != null) {
                Hue.Place p = h.find(Hue.bare(said), false);
                if (p != null) return run(c, Hue.make(h, p, waiting));
            }
            Hue.Heard heard = Hue.hear(h, said, before);
            if (heard == null) return null;
            if (heard.ask != null) {
                synchronized (Lights.class) { wish = heard.wish; wishAt = System.currentTimeMillis(); }
                return new Result(true, heard.ask);
            }
            return heard.command == null ? null : run(c, heard.command);
        } catch (Exception e) {
            return null;
        }
    }

    /** What Claude's tool asked for, one after the other. Blocks. */
    static Result run(Context c, JSONArray asked) {
        StringBuilder said = new StringBuilder();
        boolean ok = true;
        for (int i = 0; i < asked.length() && i < 12; i++) {
            Result r;
            try {
                JSONObject want = asked.getJSONObject(i);
                Hue.Home h = known(c);
                String where = want.optString("place", "");
                Hue.Place p = h.find(where, false);
                Hue.Command k = p == null && !where.trim().isEmpty() ? null : Hue.make(h, p, want);
                r = k != null ? run(c, k) : new Result(false, p == null ? "I could not find \"" + where + "\" in your lights." : "I could not do that with " + p.name + ".");
            } catch (Exception e) { r = new Result(false, "That did not work with your lights."); }
            ok &= r.ok;
            if (said.length() > 0) said.append(' ');
            said.append(r.text);
            if (!r.ok && LOST.equals(r.text)) break;
        }
        return new Result(ok, said.toString());
    }

    private static Result run(Context c, Hue.Command k) {
        if (k == null) return new Result(false, "I could not do that with your lights.");
        try {
            send(c, "PUT", "/clip/v2/resource/" + k.path, k.body);
            synchronized (Lights.class) {
                if (k.where != null) { last = k.where; lastAt = System.currentTimeMillis(); }
                readAt = 0;                             // how things stand has changed
            }
            return new Result(true, k.say);
        } catch (HueWire.Stranger e) {
            return new Result(false, "Your Hue Bridge looks different than before. Connect it again in DailyHUD's Setup.");
        } catch (SecurityException e) {
            return new Result(false, "Your Hue Bridge no longer knows DailyHUD. Connect it again in Setup.");
        } catch (IOException e) {
            return new Result(false, LOST);
        } catch (Exception e) {
            return new Result(false, "Your Hue Bridge said no: " + (e.getMessage() == null ? "unknown reason" : e.getMessage().length() > 100 ? e.getMessage().substring(0, 100) : e.getMessage()));
        }
    }

    static String summary(Context c) {
        List<String> names = new ArrayList<>();
        for (Hue.Place p : known(c).rooms()) names.add(p.name);
        return names.isEmpty() ? "No rooms were found. Make rooms in the Hue app, then press Refresh." : String.join(", ", names);
    }

    static List<Hue.Place> rooms(Context c) { return known(c).rooms(); }

    /** From Setup: turns a room on or off, whichever it is not. */
    static Result flip(Context c, String name) {
        try { read(c); } catch (Exception ignored) { /* the request itself will say */ }
        try {
            Hue.Place p = known(c).find(name, true);
            return p == null ? new Result(false, "That room is gone.") : run(c, Hue.make(known(c), p, new JSONObject().put("power", p.on ? "off" : "on")));
        } catch (Exception e) { return new Result(false, "That did not work."); }
    }

    // ---- Connecting ----------------------------------------------------------------

    /** Bridges on this network, asked for on the network itself. Blocks for up to `ms`. */
    static List<Found> nearby(Context context, long ms) {
        final List<Found> out = new ArrayList<>();
        final NsdManager nsd = (NsdManager) context.getApplicationContext().getSystemService(Context.NSD_SERVICE);
        if (nsd == null) return out;
        final CountDownLatch first = new CountDownLatch(1);
        NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String type, int code) { first.countDown(); }
            @Override public void onStopDiscoveryFailed(String type, int code) { }
            @Override public void onDiscoveryStarted(String type) { }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onServiceLost(NsdServiceInfo s) { }
            @Override public void onServiceFound(NsdServiceInfo s) {
                try {
                    nsd.resolveService(s, new NsdManager.ResolveListener() {
                        @Override public void onResolveFailed(NsdServiceInfo x, int code) { }
                        @Override public void onServiceResolved(NsdServiceInfo x) {
                            Found f = new Found();
                            f.ip = address(x);
                            f.id = "";
                            for (Map.Entry<String, byte[]> e : x.getAttributes().entrySet())
                                if ("bridgeid".equalsIgnoreCase(e.getKey()) && e.getValue() != null) f.id = new String(e.getValue(), StandardCharsets.UTF_8);
                            if (!HueWire.homely(f.ip)) return;
                            synchronized (out) { out.add(f); }
                            first.countDown();
                        }
                    });
                } catch (RuntimeException ignored) { /* one at a time on older Android */ }
            }
        };
        try { nsd.discoverServices("_hue._tcp", NsdManager.PROTOCOL_DNS_SD, listener); } catch (RuntimeException e) { return out; }
        try { if (first.await(ms, TimeUnit.MILLISECONDS)) Thread.sleep(300); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        try { nsd.stopServiceDiscovery(listener); } catch (RuntimeException ignored) { /* never started */ }
        synchronized (out) { return new ArrayList<>(out); }
    }

    private static String address(NsdServiceInfo x) {
        List<InetAddress> all = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 34) all.addAll(x.getHostAddresses());
        else if (x.getHost() != null) all.add(x.getHost());
        for (InetAddress a : all) if (a instanceof Inet4Address) return a.getHostAddress();
        return "";
    }

    interface Progress { boolean going(); void say(String line); }

    /** Waits for the bridge's button and keeps the key it hands out. Null when connected, else what went wrong. Blocks. */
    static String pair(Context c, String ip, Progress p) {
        HueWire w = new HueWire(ip, "", "");
        long until = System.currentTimeMillis() + 90_000;
        JSONObject body;
        try { body = new JSONObject().put("devicetype", "dailyhud#phone"); } catch (Exception e) { return "Something went wrong."; }
        int misses = 0;
        while (p.going() && System.currentTimeMillis() < until) {
            try {
                Object o = w.send("POST", "/api", body, 443);
                JSONObject first = o instanceof JSONArray ? ((JSONArray) o).optJSONObject(0) : null;
                JSONObject won = first == null ? null : first.optJSONObject("success");
                String key = won == null ? "" : won.optString("username");
                if (!key.isEmpty()) {
                    if (!HueKey.save(c, key)) return "This phone could not store the bridge's key safely, so it was not saved.";
                    String id = "";
                    try { id = ((JSONObject) new HueWire(ip, "", w.seen()).send("GET", "/api/config", null, 443)).optString("bridgeid"); } catch (Exception ignored) { /* only helps to find it again */ }
                    synchronized (Lights.class) { home = null; wire = null; readAt = 0; }
                    prefs(c).edit().clear().putString("ip", ip).putString("pin", w.seen()).putString("id", id).apply();
                    try { read(c); } catch (Exception e) { return "Connected, but the bridge did not list your rooms. Press Refresh. An old round bridge will not work with this."; }
                    return null;
                }
                misses = 0;
                p.say("Found it. Now press the round button on top of the bridge.");
            } catch (Exception e) {
                if (++misses >= 3) return "Nothing answered like a Hue Bridge at " + ip + ". The phone has to be on the same Wi-Fi.";
            }
            try { Thread.sleep(1500); } catch (InterruptedException e) { return "Stopped."; }
        }
        return "The button was not pressed in time. Try again.";
    }
}
