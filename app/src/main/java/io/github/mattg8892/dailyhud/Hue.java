package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lights in words: what rooms, lights and scenes there are, and what "dim the kitchen to thirty percent" comes
 * down to for the bridge. Nothing here talks to the network.
 */
final class Hue {

    private Hue() {}

    static final String ROOM = "room", ZONE = "zone", LIGHT = "light", HOME = "home";

    static final class Place {
        String kind, name;
        String id;              // of the room or zone: what scenes belong to
        String target;          // where commands go: "grouped_light/..." or "light/..."
        boolean on;
        int percent = -1;
    }

    static final class Scene { String id, name, place; }

    static final class Home {
        final List<Place> places = new ArrayList<>();
        final List<Scene> scenes = new ArrayList<>();

        /** From everything the bridge knows. */
        static Home read(JSONArray data) {
            Home h = new Home();
            Map<String, JSONObject> groups = new HashMap<>();
            for (int i = 0; i < data.length(); i++) {
                JSONObject r = data.optJSONObject(i);
                if (r != null && "grouped_light".equals(r.optString("type"))) groups.put(r.optString("id"), r);
            }
            for (String type : new String[] {"room", "zone", "light", "bridge_home"}) for (int i = 0; i < data.length(); i++) {
                JSONObject r = data.optJSONObject(i);
                if (r == null || !type.equals(r.optString("type"))) continue;
                Place p = new Place();
                p.id = r.optString("id");
                JSONObject meta = r.optJSONObject("metadata");
                p.name = meta == null ? "" : meta.optString("name").trim();
                JSONObject state = r;
                if (!"light".equals(type)) {
                    JSONArray services = r.optJSONArray("services");
                    for (int k = 0; services != null && k < services.length(); k++) {
                        JSONObject s = services.optJSONObject(k);
                        if (s != null && "grouped_light".equals(s.optString("rtype"))) p.target = "grouped_light/" + s.optString("rid");
                    }
                    if (p.target == null) continue;                  // a room with no lights in it
                    state = groups.get(p.target.substring(14));
                } else p.target = "light/" + p.id;
                p.kind = "bridge_home".equals(type) ? HOME : type;
                if (HOME.equals(p.kind)) p.name = "All lights";
                if (p.name.isEmpty()) continue;
                if (state != null) {
                    JSONObject on = state.optJSONObject("on"), dim = state.optJSONObject("dimming");
                    p.on = on != null && on.optBoolean("on");
                    if (dim != null) p.percent = (int) Math.round(dim.optDouble("brightness", -1));
                }
                h.places.add(p);
            }
            for (int i = 0; i < data.length(); i++) {
                JSONObject r = data.optJSONObject(i);
                if (r == null || !"scene".equals(r.optString("type")) || r.optJSONObject("group") == null || r.optJSONObject("metadata") == null) continue;
                Scene s = new Scene();
                s.id = r.optString("id");
                s.name = r.optJSONObject("metadata").optString("name").trim();
                s.place = r.optJSONObject("group").optString("rid");
                if (!s.name.isEmpty()) h.scenes.add(s);
            }
            return h;
        }

        /** Names only, to know them again before the bridge has answered. */
        JSONObject save() throws Exception {
            JSONArray p = new JSONArray(), s = new JSONArray();
            for (Place x : places) p.put(new JSONObject().put("k", x.kind).put("n", x.name).put("i", x.id).put("t", x.target).put("o", x.on).put("b", x.percent));
            for (Scene x : scenes) s.put(new JSONObject().put("i", x.id).put("n", x.name).put("p", x.place));
            return new JSONObject().put("places", p).put("scenes", s);
        }

        static Home load(JSONObject o) {
            Home h = new Home();
            JSONArray p = o.optJSONArray("places"), s = o.optJSONArray("scenes");
            for (int i = 0; p != null && i < p.length(); i++) {
                JSONObject x = p.optJSONObject(i);
                Place q = new Place();
                q.kind = x.optString("k"); q.name = x.optString("n"); q.id = x.optString("i"); q.target = x.optString("t"); q.on = x.optBoolean("o"); q.percent = x.optInt("b", -1);
                h.places.add(q);
            }
            for (int i = 0; s != null && i < s.length(); i++) {
                JSONObject x = s.optJSONObject(i);
                Scene q = new Scene();
                q.id = x.optString("i"); q.name = x.optString("n"); q.place = x.optString("p");
                h.scenes.add(q);
            }
            return h;
        }

        List<Place> rooms() {
            List<Place> out = new ArrayList<>();
            for (Place p : places) if (ROOM.equals(p.kind) || ZONE.equals(p.kind)) out.add(p);
            return out;
        }

        Place all() { for (Place p : places) if (HOME.equals(p.kind)) return p; return null; }

        /** The place meant by these words, or null. `sure` takes only its own name, not something like it. */
        Place find(String said, boolean sure) {
            String n = norm(said);
            if (n.matches("all|everything|every|everywhere|(whole |entire )?(house|home|place)|all lights?")) return all();
            if (n.isEmpty()) return null;
            for (Place p : places) if (!HOME.equals(p.kind) && norm(p.name).equals(n)) return p;
            String tight = n.replace(" ", "");
            for (Place p : places) if (!HOME.equals(p.kind) && norm(p.name).replace(" ", "").equals(tight)) return p;
            if (sure || n.contains(" and ")) return null;
            // "the big living room" or just "living": only when one room fits, and no guessing between two.
            Place only = null;
            for (Place p : rooms()) {
                String m = " " + norm(p.name) + " ";
                // Words around a room's name count only when lights were said: "the office alarm" is not the office.
                if (!m.contains(" " + n + " ") && !(said.contains("light") && (" " + n + " ").contains(m))) continue;
                if (only != null) return null;
                only = p;
            }
            return only;
        }

        Scene scene(String said, Place in) {
            String n = norm(said).replaceAll(" scene$", "");
            Scene only = null;
            for (Scene s : scenes) {
                if (!norm(s.name).equals(n) || (in != null && !HOME.equals(in.kind) && !s.place.equals(in.id))) continue;
                if (only != null) return null;                       // in more than one room: it has to be said which
                only = s;
            }
            return only;
        }

        Place of(Scene s) { for (Place p : places) if (p.id.equals(s.place)) return p; return null; }

        /** For Claude: what there is and how it stands. */
        String describe() {
            StringBuilder sb = new StringBuilder();
            for (Place p : rooms()) {
                sb.append("- ").append(line(p));
                List<String> names = new ArrayList<>();
                for (Scene s : scenes) if (s.place.equals(p.id) && names.size() < 15) names.add(flat(s.name));
                if (!names.isEmpty()) sb.append("; scenes: ").append(String.join(", ", names));
                sb.append('\n');
            }
            List<String> lights = new ArrayList<>();
            for (Place p : places) if (LIGHT.equals(p.kind) && lights.size() < 40) lights.add(line(p));
            if (!lights.isEmpty()) sb.append("Single lights: ").append(String.join(", ", lights));
            return sb.toString().trim();
        }

        private static String line(Place p) { return flat(p.name) + " (" + (p.on ? p.percent >= 0 ? "on, " + p.percent + "%" : "on" : "off") + ")"; }
    }

    /** One thing to do, with what to say once it is done. */
    static final class Command {
        Place where;
        String path;
        JSONObject body;
        String say;
        Boolean on;
        int percent = -1;
    }

    /** What the words came down to: something to do, or something to ask back. Null when they are not plainly about lights. */
    static final class Heard {
        Command command;
        String ask;
        JSONObject wish;        // what to do once it is known where
    }

    // ---- Words ------------------------------------------------------------------------

    private static final String[] ONES = {"zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"};
    private static final String[] TENS = {"twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"};

    /** Spoken numbers as digits, as far as percentages need them. */
    static String digits(String t) {
        t = t.replaceAll("\\b(a|one) hundred\\b", "100").replaceAll("\\bhalf\\b(?! of)", "50 percent");
        for (int i = 0; i < TENS.length; i++) {
            for (int k = 1; k < 10; k++) t = t.replaceAll("\\b" + TENS[i] + "[ -]" + ONES[k] + "\\b", String.valueOf((i + 2) * 10 + k));
            t = t.replaceAll("\\b" + TENS[i] + "\\b", String.valueOf((i + 2) * 10));
        }
        for (int i = 2; i < ONES.length; i++) t = t.replaceAll("\\b" + ONES[i] + "(?= percent\\b)", String.valueOf(i));
        return t;
    }

    private static String flat(String s) { return s.replaceAll("\\s+", " ").trim(); }

    /** A name without what people leave out or add when they say it. */
    static String norm(String s) {
        String t = flat(s.toLowerCase(Locale.US).replaceAll("['’]", "").replaceAll("[^a-z0-9 ]", " "));
        String bare = flat(t.replaceAll("\\b(the|my|our|in|lights?)\\b", " "));
        return bare.isEmpty() && t.matches(".*\\ball\\b.*") ? "all" : bare;
    }

    private static final Map<String, Object> COLORS = new LinkedHashMap<>();
    static {
        Object[] c = {"red", 0xff0000, "orange", 0xff7f00, "yellow", 0xffdc00, "lime", 0xa0ff00, "green", 0x00ff00, "teal", 0x00c8a0, "turquoise", 0x30e0d0, "cyan", 0x00ffff, "light blue", 0x60b0ff, "sky blue", 0x60b0ff,
                "blue", 0x0000ff, "dark blue", 0x0000c0, "indigo", 0x4b00c8, "purple", 0x9000ff, "violet", 0x9000ff, "lavender", 0xb080ff, "magenta", 0xff00ff, "pink", 0xff50a0, "hot pink", 0xff1080, "gold", 0xffb020, "amber", 0xff9a00, "peach", 0xffa070, "coral", 0xff6040,
                "warm white", "370", "soft white", "370", "warm", "400", "candlelight", "454", "white", "300", "neutral white", "285", "cool white", "230", "cool", "230", "bright white", "200", "daylight", "156", "cold white", "156"};
        for (int i = 0; i < c.length; i += 2) COLORS.put((String) c[i], c[i + 1]);
    }

    /** Where a colour lies for the bridge. */
    static double[] xy(int rgb) {
        double[] v = new double[3];
        for (int i = 0; i < 3; i++) {
            double c = ((rgb >> (16 - 8 * i)) & 255) / 255.0;
            v[i] = c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92;
        }
        double x = v[0] * 0.4124 + v[1] * 0.3576 + v[2] * 0.1805, y = v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722, z = v[0] * 0.0193 + v[1] * 0.1192 + v[2] * 0.9505;
        double sum = x + y + z;
        return sum == 0 ? new double[] {0.3227, 0.329} : new double[] {Math.round(x / sum * 10000) / 10000.0, Math.round(y / sum * 10000) / 10000.0};
    }

    private static final String COLOR = "(?:the color |color )?(" + String.join("|", longestFirst()) + ")(?: light)?";
    private static List<String> longestFirst() {
        List<String> names = new ArrayList<>(COLORS.keySet());
        names.sort((a, b) -> b.length() - a.length());
        return names;
    }

    private static final String DO = "(?:turn|switch|shut|flip|put|set|make|change|bring)";
    private static final Pattern LEVEL = Pattern.compile("^(?:(?:" + DO + "|dim|brighten|lower|raise)(?: (?:on|up|down))? )?(.+?)(?: (?:up|down|back))?(?: (?:to|at)(?: about| around)? (\\d{1,3})(?: percent)?| (\\d{1,3}) percent)(?: brightness)?$");
    private static final Pattern FULL = Pattern.compile("^" + DO + "(?: up)? (.+?)(?: to| all the way| on)? (?:up|full|max|full brightness|maximum|maximum brightness|full blast)$");
    private static final Pattern POWER1 = Pattern.compile("^(?:turn|switch|shut|flip|put) (on|off|of) (.+)$");
    private static final Pattern POWER2 = Pattern.compile("^(?:turn|switch|shut|flip|put) (.+?) (?:back )?(on|off|of)$");
    private static final Pattern POWER3 = Pattern.compile("^(.+?) (on|off)$");
    private static final Pattern LESS = Pattern.compile("^(?:dim|lower) (.+?)(?: down)?(?: a (?:bit|little))?$|^(?:turn|bring) down (.+)$|^(?:turn|bring) (.+?) down(?: a (?:bit|little))?$|^(?:make|turn) (.+?)(?: a (?:bit|little))? (?:dimmer|darker|lower)$");
    private static final Pattern MORE = Pattern.compile("^(?:brighten|raise) (.+?)(?: up)?(?: a (?:bit|little))?$|^(?:turn|bring) up (.+)$|^(?:turn|bring) (.+?) up(?: a (?:bit|little))?$|^(?:make|turn) (.+?)(?: a (?:bit|little))? brighter$");
    private static final Pattern TINT = Pattern.compile("^(?:" + DO + " )?(.+?)(?: to)? " + COLOR + "$");
    private static final Pattern SCENE1 = Pattern.compile("^(?:set|turn on|activate|start|put on|play|use) (.+?)(?: scene)? in (.+)$");
    private static final Pattern SCENE2 = Pattern.compile("^(?:set|turn|change|put|switch) (.+?) (?:to|on) (.+?)(?: scene)?$");
    private static final Pattern SCENE3 = Pattern.compile("^(?:set|turn on|activate|start|put on|play|use) (.+?)(?: scene)?$");

    /** What was said, without the politeness around it. */
    static String bare(String said) {
        String t = flat(said.toLowerCase(Locale.US).replace("%", " percent ").replaceAll("[.,!?]", " "));
        t = t.replaceAll("^(hey |ok |okay |so |and |now |please |can you |could you |would you |will you |go ahead and |i want you to |i need you to )+", "").replaceAll("( please| for me| right now| now| thanks| thank you)+$", "");
        return digits(flat(t));
    }

    /** Takes the plain ones at once. Anything less plain is for Claude. `last` is where a light was last changed, a moment ago. */
    static Heard hear(Home h, String said, Place last) throws Exception {
        String t = bare(said);
        if (t.isEmpty() || t.split(" ").length > 14 || t.matches(".*\\b(and then|when|if|until|after|before|except|but|not|dont|tomorrow|tonight|minutes?|hours?|oclock|why|what|how|did|is|are)\\b.*")) return null;
        Matcher m;
        if ((m = LEVEL.matcher(t)).matches()) {
            int n = Integer.parseInt(m.group(2) != null ? m.group(2) : m.group(3));
            if (n <= 100) return at(h, m.group(1), last, new JSONObject().put("brightness", n), true);
        }
        if ((m = FULL.matcher(t)).matches() && !t.endsWith(" up")) { Heard r = at(h, m.group(1), last, new JSONObject().put("brightness", 100), true); if (r != null) return r; }
        if ((m = POWER1.matcher(t)).matches()) { Heard r = at(h, m.group(2), last, power(m.group(1)), false); if (r != null) return r; }
        if ((m = POWER2.matcher(t)).matches()) { Heard r = at(h, m.group(1), last, power(m.group(2)), false); if (r != null) return r; }
        if ((m = TINT.matcher(t)).matches()) { Heard r = at(h, m.group(1), last, new JSONObject().put("color", m.group(2)), true); if (r != null) return r; }
        if ((m = LESS.matcher(t)).matches()) { Heard r = at(h, some(m), last, new JSONObject().put("change", -25), true); if (r != null) return r; }
        if ((m = MORE.matcher(t)).matches()) { Heard r = at(h, some(m), last, new JSONObject().put("change", 25), true); if (r != null) return r; }
        if ((m = POWER3.matcher(t)).matches()) { Heard r = at(h, m.group(1), last, power(m.group(2)), true); if (r != null) return r; }
        if ((m = SCENE1.matcher(t)).matches()) { Place p = h.find(m.group(2), false); if (p != null && h.scene(m.group(1), p) != null) return done(make(h, p, new JSONObject().put("scene", m.group(1)))); }
        if ((m = SCENE2.matcher(t)).matches()) { Place p = h.find(m.group(1), false); if (p != null && h.scene(m.group(2), p) != null) return done(make(h, p, new JSONObject().put("scene", m.group(2)))); }
        if ((m = SCENE3.matcher(t)).matches() && h.scene(m.group(1), null) != null) return done(make(h, null, new JSONObject().put("scene", m.group(1))));
        return null;
    }

    private static JSONObject power(String word) throws Exception { return new JSONObject().put("power", "on".equals(word) ? "on" : "off"); }
    private static String some(Matcher m) { for (int i = 1; i <= m.groupCount(); i++) if (m.group(i) != null) return m.group(i); return ""; }
    private static Heard done(Command c) { Heard r = new Heard(); r.command = c; return r; }

    private static Heard at(Home h, String where, Place last, JSONObject wish, boolean sure) throws Exception {
        boolean unsaid = where.matches("(the |my )?(lights?|them|it|those|these)") ;
        if (unsaid) {
            List<Place> rooms = h.rooms();
            Place p = last != null ? last : rooms.size() == 1 ? rooms.get(0) : null;
            if (p != null) return done(make(h, p, wish));
            if (!where.contains("light")) return null;                // "turn it up" may be about anything
            Heard r = new Heard();
            List<String> names = new ArrayList<>();
            for (Place x : rooms) if (names.size() < 8) names.add(x.name);
            r.ask = "Which room? " + (names.isEmpty() ? "" : String.join(", ", names) + ", or all.");
            r.wish = wish;
            return r;
        }
        Place p = h.find(where, sure && !where.contains("light"));
        return p == null ? null : done(make(h, p, wish));
    }

    /** A wish at a place, as the bridge wants it. Used for Claude's tool as well. Null when nothing in it makes sense. */
    static Command make(Home h, Place p, JSONObject wish) throws Exception {
        Command c = new Command();
        JSONObject b = new JSONObject();
        String scene = wish.optString("scene", "").trim();
        if (!scene.isEmpty()) {
            Scene s = h.scene(scene, p);
            if (s == null) return null;
            c.where = h.of(s);
            c.path = "scene/" + s.id;
            c.body = new JSONObject().put("recall", new JSONObject().put("action", "active"));
            c.say = s.name + (c.where == null ? "" : " in " + c.where.name) + ".";
            c.on = true;
            return c;
        }
        if (p == null) return null;
        c.where = p;
        c.path = p.target;
        List<String> said = new ArrayList<>();
        String power = wish.optString("power", "").toLowerCase(Locale.US);
        int level = wish.has("brightness") ? Math.max(0, Math.min(100, wish.optInt("brightness", -1))) : -1;
        int change = wish.optInt("change", 0);
        String color = wish.optString("color", "").trim().toLowerCase(Locale.US);
        if ("off".equals(power) || level == 0) {
            c.body = b.put("on", new JSONObject().put("on", false));
            c.on = false;
            c.say = p.name + " off.";
            return c;
        }
        if (level > 0) { b.put("dimming", new JSONObject().put("brightness", level)); c.percent = level; said.add("at " + level + "%"); }
        else if (change != 0) { b.put("dimming_delta", new JSONObject().put("action", change > 0 ? "up" : "down").put("brightness_delta", Math.min(100, Math.abs(change)))); said.add(change > 0 ? "brighter" : "dimmer"); }
        if (!color.isEmpty()) {
            Object known = COLORS.get(color);
            if (known == null && color.matches("#?[0-9a-f]{6}")) known = Integer.parseInt(color.replace("#", ""), 16);
            if (known == null) return null;
            if (known instanceof String) b.put("color_temperature", new JSONObject().put("mirek", Integer.parseInt((String) known)));
            else { double[] at = xy((Integer) known); b.put("color", new JSONObject().put("xy", new JSONObject().put("x", at[0]).put("y", at[1]))); }
            said.add(0, color.matches("#?[0-9a-f]{6}") ? "in that color" : color);
        }
        if (b.length() == 0 && !"on".equals(power)) return null;
        if (change >= 0 || level > 0) b.put("on", new JSONObject().put("on", true));      // dimming a dark room leaves it dark
        c.body = b;
        c.say = p.name + " " + (said.isEmpty() ? "on" : String.join(", ", said)) + ".";
        return c;
    }

    static String colors() { return String.join(", ", COLORS.keySet()); }
}
