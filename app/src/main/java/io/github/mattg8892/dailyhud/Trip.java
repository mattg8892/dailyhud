package io.github.mattg8892.dailyhud;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;
import java.util.Locale;

/**
 * Where DailyHUD is navigating to. The glasses app follows the car and asks here for places, routes and
 * streets; the TomTom key never leaves this app. The trip is remembered, so it goes on if Android restarts this app.
 */
final class Trip {

    private static final long FORGET_MS = 30 * 60_000;      // the glasses stopped asking this long ago
    private static final Roads roads = new Roads(Web::get);
    private static int count;
    private static String name = "";
    private static double lat;
    private static double lon;
    private static boolean on;
    private static long seenAt;
    private static final long LONGEST_MS = 12 * 3600_000L;
    private static android.content.SharedPreferences saved;

    private Trip() {}

    /** Picks a trip up again after Android restarted this app in the middle of it. */
    static synchronized void open(Context app) {
        if (saved != null) return;
        saved = app.getSharedPreferences("trip", Context.MODE_PRIVATE);
        count = saved.getInt("count", 0);
        long began = saved.getLong("began", 0);
        long now = System.currentTimeMillis();
        if (began == 0 || now < began || now - began > LONGEST_MS) return;
        name = saved.getString("name", "");
        lat = Double.longBitsToDouble(saved.getLong("lat", 0));
        lon = Double.longBitsToDouble(saved.getLong("lon", 0));
        on = true;
        seenAt = now;
    }

    private static void save(long began) {
        if (saved == null) return;
        if (began == 0) saved.edit().clear().putInt("count", count).apply();      // where you went is not kept
        else saved.edit().putInt("count", count).putLong("began", began).putString("name", name)
                .putLong("lat", Double.doubleToLongBits(lat)).putLong("lon", Double.doubleToLongBits(lon)).apply();
    }

    static synchronized String to() { return active() ? name : ""; }

    private static boolean active() {
        if (on && System.currentTimeMillis() - seenAt > FORGET_MS) { on = false; save(0); }
        return on;
    }

    static synchronized void start(String to, double toLat, double toLon) {
        count++;
        name = to;
        lat = toLat;
        lon = toLon;
        on = true;
        seenAt = System.currentTimeMillis();
        save(seenAt);
    }

    static synchronized boolean stop() {
        boolean had = active();
        on = false;
        save(0);
        return had;
    }

    static synchronized JSONObject json() throws Exception {
        if (!active()) return null;
        seenAt = System.currentTimeMillis();              // the glasses are still there
        return new JSONObject().put("id", count).put("name", name).put("lat", lat).put("lon", lon);
    }

    private static TomTom tomtom(Context app) { return new TomTom(TomTomKey.get(app), Web::get); }

    static JSONObject handle(Context app, String op, JSONObject in) throws Exception {
        JSONObject out = new JSONObject().put("ok", true);
        double a = in.optDouble("lat", 99);
        double b = in.optDouble("lon", 999);
        boolean place = Math.abs(a) <= 85 && Math.abs(b) <= 180;
        if (!op.equals("navStop") && !place) return new JSONObject().put("ok", false).put("error", "No location");
        try {
            switch (op) {
                case "navFind": {
                    String q = in.optString("q", "");
                    List<TomTom.Place> found = tomtom(app).find(q.length() > 120 ? q.substring(0, 120) : q, a, b);
                    JSONArray list = new JSONArray();
                    for (TomTom.Place p : found) list.put(new JSONObject().put("name", p.name).put("address", p.address).put("lat", p.lat).put("lon", p.lon).put("meters", Math.round(p.meters)));
                    return out.put("places", list).put("miles", miles());
                }
                case "navStart":
                    start(in.optString("name", "your destination"), a, b);
                    Local.touch();
                    return out;
                case "navStop":
                    if (stop()) Local.touch();
                    return out;
                case "navRoute": {
                    double toLat;
                    double toLon;
                    synchronized (Trip.class) {
                        if (!active() || in.optInt("id", -1) != count) return new JSONObject().put("ok", false).put("error", "That trip is over");
                        seenAt = System.currentTimeMillis();
                        toLat = lat;
                        toLon = lon;
                    }
                    return out.put("route", tomtom(app).route(a, b, in.optInt("heading", -1), toLat, toLon)).put("miles", miles());
                }
                case "navRoads":
                    synchronized (Trip.class) { seenAt = System.currentTimeMillis(); }
                    return out.put("roads", roads.around(a, b, Math.max(100, Math.min(2500, in.optInt("reach", 600))), in.optBoolean("wide", false), Math.max(1, Math.min(20, in.optDouble("fine", 2)))));
                default:
                    return new JSONObject().put("ok", false).put("error", "Unknown request");
            }
        } catch (TomTom.Refused e) {
            return new JSONObject().put("ok", false).put("error", e.getMessage());
        } catch (java.io.IOException e) {
            return new JSONObject().put("ok", false).put("error", "No connection");
        }
    }

    static String far(double meters) {
        return miles() ? String.format(Locale.US, meters < 16_000 ? "%.1f mi" : "%.0f mi", meters / 1609.344) : String.format(Locale.US, meters < 10_000 ? "%.1f km" : "%.0f km", meters / 1000);
    }

    private static boolean miles() {
        String c = Locale.getDefault().getCountry();
        return c.isEmpty() || c.equals("US") || c.equals("GB") || c.equals("LR") || c.equals("MM");
    }
}
