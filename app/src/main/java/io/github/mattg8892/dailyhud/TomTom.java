package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Finding a place and the way there, from TomTom, with the user's own key. */
final class TomTom {

    static final class Refused extends Exception {
        Refused(String why) { super(why); }
    }

    static final class Place {
        String name;
        String address;
        double lat;
        double lon;
        double meters;
    }

    static final String NO_KEY = "Directions need a TomTom key. Open DailyHUD on the phone, then Setup, then Directions.";

    /** Anything that could be a whole key. TomTom itself says whether it is one. "abc…" is the shortened form on its site. */
    static final String KEY_SHAPE = "(?!https?:)[!-~]{12,300}(?<!\\.\\.\\.)";

    private static final String BASE = "https://api.tomtom.com/";
    private final String key;
    private final Web.Get web;

    TomTom(String key, Web.Get web) { this.key = key; this.web = web; }

    /** Places that match the words, best and nearest first. */
    List<Place> find(String words, double lat, double lon) throws Exception {
        String q = words.replaceAll("\\s+", " ").trim();
        if (q.isEmpty()) throw new Refused("Where to?");
        List<Place> near = search(q, lat, lon, 80_000);
        return near.isEmpty() ? search(q, lat, lon, 0) : near;
    }

    /** The same without knowing where you are. */
    List<Place> find(String words) throws Exception {
        String q = words.replaceAll("\\s+", " ").trim();
        if (q.isEmpty()) throw new Refused("Where to?");
        return search(q, Double.NaN, Double.NaN, 0);
    }

    /** The street address at a spot, or "" when there is none to be had. */
    String address(double lat, double lon) {
        try {
            JSONArray all = ask(BASE + "search/2/reverseGeocode/" + String.format(Locale.US, "%.6f,%.6f", lat, lon) + ".json?language=en-US").optJSONArray("addresses");
            JSONObject a = all == null || all.length() == 0 ? null : all.getJSONObject(0).optJSONObject("address");
            return a == null ? "" : a.optString("freeformAddress", "");
        } catch (Exception e) {
            return "";
        }
    }

    private List<Place> search(String q, double lat, double lon, int radius) throws Exception {
        String text = URLEncoder.encode(q, "UTF-8").replace("+", "%20").replace("%2F", "%20");
        JSONObject out = ask(BASE + "search/2/search/" + text + ".json?limit=10&language=en-US" + (Double.isNaN(lat) ? "" : String.format(Locale.US, "&lat=%.5f&lon=%.5f", lat, lon))
                + (radius > 0 ? "&radius=" + radius : ""));
        List<Place> all = new ArrayList<>();
        List<Double> scores = new ArrayList<>();
        JSONArray results = out.optJSONArray("results");
        for (int i = 0; results != null && i < results.length(); i++) {
            JSONObject r = results.optJSONObject(i);
            JSONObject at = r == null ? null : r.optJSONObject("position");
            if (at == null || !at.has("lat") || !at.has("lon")) continue;
            Place p = new Place();
            JSONObject a = r.optJSONObject("address");
            JSONObject poi = r.optJSONObject("poi");
            p.address = a == null ? "" : a.optString("freeformAddress", "");
            p.name = poi == null ? "" : poi.optString("name", "");
            if (p.name.isEmpty()) p.name = p.address.isEmpty() ? q : p.address;
            // Driving somewhere means its entrance, when TomTom knows it.
            JSONArray doors = r.optJSONArray("entryPoints");
            JSONObject door = doors == null || doors.length() == 0 ? null : doors.getJSONObject(0).optJSONObject("position");
            p.lat = (door == null ? at : door).optDouble("lat");
            p.lon = (door == null ? at : door).optDouble("lon");
            p.meters = Double.isNaN(lat) ? 0 : Geo.meters(lat, lon, p.lat, p.lon);
            all.add(p);
            scores.add(r.optDouble("score", 0));
        }
        // Among equally good matches (every branch of one store) the nearest comes first.
        double top = 0;
        for (double s : scores) top = Math.max(top, s);
        List<Place> good = new ArrayList<>();
        List<Place> rest = new ArrayList<>();
        for (int i = 0; i < all.size(); i++) (scores.get(i) >= top * 0.9 ? good : rest).add(all.get(i));
        good.sort((x, y) -> Double.compare(x.meters, y.meters));
        good.addAll(rest);
        return good.size() > 5 ? new ArrayList<>(good.subList(0, 5)) : good;
    }

    /**
     * The way there: {line, turns:[{at, arrow, road}], seconds}. `at` is the turn's point on the line.
     * heading is where the car points, or -1 when it stands still.
     */
    JSONObject route(double lat, double lon, int heading, double toLat, double toLon) throws Exception {
        String way = String.format(Locale.US, "%.5f,%.5f:%.5f,%.5f", lat, lon, toLat, toLon);
        JSONObject out = ask(BASE + "routing/1/calculateRoute/" + way + "/json?instructionsType=text&language=en-US&routeType=fastest&traffic=true&travelMode=car&routeRepresentation=polyline"
                + (heading >= 0 ? "&vehicleHeading=" + (heading % 360) : ""));
        JSONArray routes = out.optJSONArray("routes");
        if (routes == null || routes.length() == 0) throw new Refused("No way there by car was found.");
        return pack(routes.getJSONObject(0));
    }

    static JSONObject pack(JSONObject route) throws Exception {
        List<double[]> all = new ArrayList<>();
        JSONArray legs = route.getJSONArray("legs");
        for (int i = 0; i < legs.length(); i++) {
            JSONArray points = legs.getJSONObject(i).getJSONArray("points");
            for (int k = 0; k < points.length(); k++) all.add(new double[] {points.getJSONObject(k).getDouble("latitude"), points.getJSONObject(k).getDouble("longitude")});
        }
        int n = all.size();
        if (n < 2) throw new Refused("You are already there.");
        double[] x = new double[n];
        double[] y = new double[n];
        for (int i = 0; i < n; i++) {
            double[] p = Geo.flat(all.get(i)[0], all.get(i)[1], all.get(0)[0], all.get(0)[1]);
            x[i] = p[0];
            y[i] = p[1];
        }
        JSONObject guidance = route.optJSONObject("guidance");
        JSONArray steps = guidance == null ? null : guidance.optJSONArray("instructions");
        boolean[] must = new boolean[n];
        List<Object[]> turns = new ArrayList<>();
        for (int i = 0; steps != null && i < steps.length(); i++) {
            JSONObject s = steps.getJSONObject(i);
            int at = Math.max(0, Math.min(n - 1, s.optInt("pointIndex", -1)));
            String code = s.optString("maneuver", "");
            if (!s.has("pointIndex") || quiet(code, s.optString("instructionType", ""))) continue;
            must[at] = true;
            turns.add(new Object[] {at, arrow(code, bend(x, y, at)), road(s, code)});
        }
        boolean[] keep = Geo.thin(x, y, 3, must);
        int[] now = new int[n];
        List<double[]> line = new ArrayList<>();
        for (int i = 0; i < n; i++) if (keep[i]) { now[i] = line.size(); line.add(all.get(i)); }
        JSONArray list = new JSONArray();
        for (Object[] t : turns) list.put(new JSONObject().put("at", now[(Integer) t[0]]).put("arrow", t[1]).put("road", t[2]));
        JSONObject sum = route.optJSONObject("summary");
        return new JSONObject().put("line", Geo.pack(line)).put("turns", list).put("seconds", sum == null ? 0 : sum.optInt("travelTimeInSeconds", 0));
    }

    /** Things TomTom mentions that ask nothing of the driver. */
    private static boolean quiet(String code, String type) {
        return code.equals("DEPART") || code.equals("STRAIGHT") || code.equals("FOLLOW") || code.startsWith("WAYPOINT") || type.equals("LOCATION_DEPARTURE") || type.equals("DIRECTION_INFO");
    }

    /** How many degrees the line bends at a point: right is positive. Looks about 30 m each way. */
    static double bend(double[] x, double[] y, int at) {
        int a = at;
        int b = at;
        while (a > 0 && Math.hypot(x[a] - x[at], y[a] - y[at]) < 30) a--;
        while (b < x.length - 1 && Math.hypot(x[b] - x[at], y[b] - y[at]) < 30) b++;
        if (a == at || b == at) return 0;
        double d = Math.toDegrees(Math.atan2(x[b] - x[at], y[b] - y[at]) - Math.atan2(x[at] - x[a], y[at] - y[a]));
        return d > 180 ? d - 360 : d < -180 ? d + 360 : d;
    }

    /** The picture for a maneuver. Where TomTom does not name a side, the bend in the road does; else none. */
    static String arrow(String code, double bend) {
        switch (code) {
            case "TURN_RIGHT": return "right";
            case "TURN_LEFT": return "left";
            case "SHARP_RIGHT": return "sharp-right";
            case "SHARP_LEFT": return "sharp-left";
            case "KEEP_RIGHT": case "BEAR_RIGHT": case "MOTORWAY_EXIT_RIGHT": return "slight-right";
            case "KEEP_LEFT": case "BEAR_LEFT": case "MOTORWAY_EXIT_LEFT": return "slight-left";
            case "MAKE_UTURN": case "TRY_MAKE_UTURN": return bend > 90 ? "uturn-right" : "uturn-left";
            case "ARRIVE": case "ARRIVE_LEFT": case "ARRIVE_RIGHT": return "end";
            default:
                if (code.startsWith("ROUNDABOUT")) return "round";
                if (Math.abs(bend) < 5) return "";
                return (Math.abs(bend) < 50 ? "slight-" : Math.abs(bend) > 130 ? "sharp-" : "") + (bend > 0 ? "right" : "left");
        }
    }

    private static String road(JSONObject s, String code) {
        String road = s.optString("street", "").trim();
        JSONArray numbers = s.optJSONArray("roadNumbers");
        String number = numbers == null || numbers.length() == 0 ? "" : numbers.optString(0, "").trim();
        if (road.isEmpty()) road = number;
        String exit = s.optString("exitNumber", "").trim();
        String sign = s.optString("signpostText", "").trim();
        if (road.isEmpty()) road = sign;
        if (code.startsWith("ARRIVE")) return "";       // the glasses put the destination's name here
        if (!exit.isEmpty()) return "Exit " + exit + (road.isEmpty() ? "" : ", " + road);
        int out = s.optInt("roundaboutExitNumber", 0);
        if (out > 0) return nth(out) + " exit" + (road.isEmpty() ? "" : ", " + road);
        return road.isEmpty() ? s.optString("message", "").trim() : road;
    }

    private static String nth(int n) { return n + (n == 1 ? "st" : n == 2 ? "nd" : n == 3 ? "rd" : "th"); }

    /** Whether TomTom takes this key: null when it does, else why not. */
    String check() {
        try { search("Main Street", 41.88, -87.63, 50_000); return null; }
        catch (Refused e) { return e.getMessage(); }
        catch (Exception e) { return "TomTom could not be reached. Check the phone's connection."; }
    }

    private JSONObject ask(String address) throws Exception {
        if (key.isEmpty()) throw new Refused(NO_KEY);
        Web.Answer a;
        try { a = web.get(address + "&key=" + URLEncoder.encode(key, "UTF-8")); }
        catch (IOException e) { throw new Refused("No connection to TomTom right now."); }
        if (a.status == 401 || a.status == 403) throw new Refused("TomTom did not accept your key. Check it in Setup on the phone.");
        if (a.status == 429) throw new Refused("Your TomTom account hit its limit for now.");
        JSONObject out;
        try { out = new JSONObject(new String(a.body, StandardCharsets.UTF_8)); } catch (Exception e) { out = new JSONObject(); }
        if (a.status >= 200 && a.status < 300) return out;
        JSONObject why = out.optJSONObject("detailedError");
        String code = why == null ? "" : why.optString("code", "");
        if (code.equals("NO_ROUTE_FOUND") || code.equals("MAP_MATCHING_FAILURE")) throw new Refused("No way there by car was found.");
        throw new Refused("TomTom had a problem (" + a.status + "). Try again.");
    }
}
