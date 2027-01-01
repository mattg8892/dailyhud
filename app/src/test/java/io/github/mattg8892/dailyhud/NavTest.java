package io.github.mattg8892.dailyhud;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class NavTest {

    // ---- A tiny map tile, made by hand ------------------------------------------------------

    private static final class Out extends ByteArrayOutputStream {
        Out num(long v) { while ((v & ~127L) != 0) { write((int) (v & 127 | 128)); v >>>= 7; } write((int) v); return this; }
        Out bytes(int field, byte[] b) { num(field << 3 | 2).num(b.length); write(b, 0, b.length); return this; }
        Out text(int field, String s) { return bytes(field, s.getBytes(StandardCharsets.UTF_8)); }
    }

    private static byte[] road(int kind, int... xy) {
        Out g = new Out();
        int x = 0;
        int y = 0;
        for (int i = 0; i < xy.length; i += 2) {
            if (i == 0) g.num(1 << 3 | 1); else if (i == 2) g.num((xy.length / 2 - 1) << 3 | 2);
            int dx = xy[i] - x;
            int dy = xy[i + 1] - y;
            g.num((dx << 1) ^ (dx >> 31)).num((dy << 1) ^ (dy >> 31));
            x = xy[i];
            y = xy[i + 1];
        }
        Out f = new Out();
        f.bytes(2, new Out().num(0).num(kind).toByteArray());
        f.num(3 << 3).num(2);
        return f.bytes(4, g.toByteArray()).toByteArray();
    }

    private static byte[] tile() {
        Out l = new Out();
        l.text(1, "transportation");
        l.bytes(2, road(0, 0, 2048, 4096, 2048)).bytes(2, road(1, 2048, 0, 2048, 1000, 2048, 4096)).bytes(2, road(2, 0, 0, 4096, 4096));
        l.text(3, "class");
        for (String v : new String[] {"motorway", "minor", "path"}) l.bytes(4, new Out().text(1, v).toByteArray());
        l.num(5 << 3).num(4096);
        Out other = new Out();
        other.text(1, "water");
        return new Out().bytes(3, other.toByteArray()).bytes(3, l.toByteArray()).toByteArray();
    }

    private static Roads fake(List<String> asked) {
        return new Roads(address -> {
            asked.add(address);
            if (address.endsWith("/planet")) return new Web.Answer(200, "{\"tiles\":[\"https://tiles.openfreemap.org/planet/v1/{z}/{x}/{y}.pbf\"]}".getBytes(StandardCharsets.UTF_8));
            return new Web.Answer(200, tile());
        });
    }

    @Test public void streetsAreReadCutAndKept() throws Exception {
        List<String> asked = new ArrayList<>();
        Roads roads = fake(asked);
        // The middle of tile 14/4200/6000.
        double lon = 4200.5 / 16384 * 360 - 180;
        double lat = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * 6000.5 / 16384))));
        JSONArray near = roads.around(lat, lon, 300, false, 2);
        assertEquals("the path is left out", 2, near.length());
        assertEquals("the highway comes first", 0, near.getJSONArray(0).getInt(0));
        assertEquals("the side street", 3, near.getJSONArray(1).getInt(0));
        JSONArray h = near.getJSONArray(0);
        assertEquals("the highway runs east and west through here", 0, h.getInt(2));
        double across = 40_075_017 * Math.cos(Math.toRadians(lat)) / 16384;
        assertEquals(across / 2, h.getInt(3), 1.0);
        JSONArray side = near.getJSONArray(1);
        assertTrue("north is up", side.getInt(2) > 0 && side.getInt(4) < 0);
        assertEquals("a straight road is two points", 5, side.length());
        assertEquals(2, asked.size());
        roads.around(lat, lon, 300, false, 2);
        assertEquals("not fetched twice", 2, asked.size());
        lon = 1050.5 / 4096 * 360 - 180;
        lat = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * 1500.5 / 4096))));
        JSONArray far = roads.around(lat, lon, 300, true, 2);
        assertEquals("only main roads when zoomed out", 1, far.length());
        assertEquals(0, far.getJSONArray(0).getInt(0));
    }

    @Test public void aBrokenTileIsAnErrorNotACrash() {
        try { Roads.read(new byte[] {26, 100, 1, 2, 3}); fail(); } catch (RuntimeException e) { assertEquals("bad map tile", e.getMessage()); }
    }

    // ---- TomTom ----------------------------------------------------------------------------------

    private static TomTom says(int status, String body, List<String> asked) {
        return new TomTom("SECRETKEY", address -> { asked.add(address); return new Web.Answer(status, body.getBytes(StandardCharsets.UTF_8)); });
    }

    private static JSONObject place(String name, double lat, double score) throws Exception {
        return new JSONObject().put("score", score).put("poi", new JSONObject().put("name", name)).put("address", new JSONObject().put("freeformAddress", name + " St"))
                .put("position", new JSONObject().put("lat", lat).put("lon", -87.0));
    }

    @Test public void theNearestGoodMatchComesFirst() throws Exception {
        List<String> asked = new ArrayList<>();
        String body = new JSONObject().put("results", new JSONArray().put(place("Far", 42.5, 10)).put(place("Near", 42.01, 9.8)).put(place("Poor", 42.001, 3))).toString();
        List<TomTom.Place> found = says(200, body, asked).find("Home  Depot/5", 42, -87);
        assertEquals("Near", found.get(0).name);
        assertEquals("Far", found.get(1).name);
        assertEquals("Poor", found.get(2).name);
        assertEquals(1113, found.get(0).meters, 2);
        assertTrue(asked.get(0), asked.get(0).startsWith("https://api.tomtom.com/search/2/search/Home%20Depot%205.json?"));
    }

    @Test public void aPinGetsAnAddressWhenThereIsOne() throws Exception {
        List<String> asked = new ArrayList<>();
        assertEquals("1 Main St, Springfield", says(200, "{\"addresses\":[{\"address\":{\"freeformAddress\":\"1 Main St, Springfield\"}}]}", asked).address(42.5, -87.25));
        assertTrue(asked.get(0), asked.get(0).startsWith("https://api.tomtom.com/search/2/reverseGeocode/42.500000,-87.250000.json?"));
        assertEquals("", says(200, "{\"addresses\":[]}", asked).address(42.5, -87.25));
        assertEquals("", says(500, "", asked).address(42.5, -87.25));
        asked.clear();
        says(200, "{\"results\":[]}", asked).find("Main St");
        assertFalse("no location is made up", asked.get(0).contains("lat="));
    }

    @Test public void keysOfAnyKindAreTried() {
        for (String k : new String[] {"AbCdEf0123456789AbCdEf0123456789", "0a1b2c3d-1111-2222-3333-444455556666", "tt_live.abc_DEF-123456789~x="}) assertTrue(k, k.matches(TomTom.KEY_SHAPE));
        for (String k : new String[] {"", "abc", "AbCdEf012345…", "AbCdEf0123456789...", "https://my.tomtom.com/keys", "My first API key"}) assertFalse(k, k.matches(TomTom.KEY_SHAPE));
    }

    @Test public void nothingNearbyLooksFurther() throws Exception {
        List<String> asked = new ArrayList<>();
        assertTrue(says(200, "{\"results\":[]}", asked).find("Nowhere", 42, -87).isEmpty());
        assertEquals(2, asked.size());
        assertTrue(asked.get(0).contains("radius=") && !asked.get(1).contains("radius="));
    }

    @Test public void theKeyIsNeverInAnError() {
        for (int status : new int[] {400, 401, 403, 429, 500}) {
            try { says(status, "{\"detailedError\":{\"code\":\"X\",\"message\":\"SECRETKEY\"}}", new ArrayList<>()).find("x", 42, -87); fail(); }
            catch (Exception e) { assertTrue(e instanceof TomTom.Refused); assertFalse(e.getMessage().contains("SECRETKEY")); }
        }
        TomTom offline = new TomTom("SECRETKEY", address -> { throw new java.io.IOException(address); });
        try { offline.route(42, -87, -1, 43, -87); fail(); } catch (Exception e) { assertFalse(e.getMessage().contains("SECRETKEY")); }
    }

    private static JSONObject step(String code, int at, String street) throws Exception {
        return new JSONObject().put("maneuver", code).put("pointIndex", at).put("street", street).put("instructionType", "TURN");
    }

    @Test public void aRouteIsPackedWithItsTurns() throws Exception {
        JSONArray points = new JSONArray();
        for (int i = 0; i <= 10; i++) points.put(new JSONObject().put("latitude", 42 + i * 0.001).put("longitude", -87));          // north
        for (int i = 1; i <= 10; i++) points.put(new JSONObject().put("latitude", 42.01).put("longitude", -87 + i * 0.001));       // then east
        JSONArray steps = new JSONArray().put(step("DEPART", 0, "A")).put(step("STRAIGHT", 5, "B")).put(step("ENTER_HIGHWAY", 10, "Main St")).put(step("ARRIVE", 20, "Main St"));
        JSONObject r = TomTom.pack(new JSONObject().put("legs", new JSONArray().put(new JSONObject().put("points", points)))
                .put("guidance", new JSONObject().put("instructions", steps)).put("summary", new JSONObject().put("travelTimeInSeconds", 300)));
        assertEquals("[{at:1,arrow:right,road:Main St}, {at:2,arrow:end,road:}]", flat(r.getJSONArray("turns")));
        assertEquals("42,-87 42.01,-87 42.01,-86.99", unpack(r.getString("line")));
        assertEquals(300, r.getInt("seconds"));
    }

    private static String flat(JSONArray turns) throws Exception {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < turns.length(); i++) { JSONObject t = turns.getJSONObject(i); out.add("{at:" + t.getInt("at") + ",arrow:" + t.getString("arrow") + ",road:" + t.getString("road") + "}"); }
        return out.toString();
    }

    private static String unpack(String s) {
        StringBuilder sb = new StringBuilder();
        long[] v = new long[2];
        for (int i = 0, k = 0; i < s.length(); k ^= 1) {
            long n = 0;
            int shift = 0;
            int c;
            do { c = s.charAt(i++) - 63; n |= (long) (c & 31) << shift; shift += 5; } while (c >= 32);
            v[k] += (n & 1) != 0 ? ~(n >> 1) : n >> 1;
            if (k == 1) sb.append(sb.length() == 0 ? "" : " ").append(new java.math.BigDecimal(v[0]).movePointLeft(5).stripTrailingZeros().toPlainString()).append(',').append(new java.math.BigDecimal(v[1]).movePointLeft(5).stripTrailingZeros().toPlainString());
        }
        return sb.toString();
    }

    @Test public void packedTheUsualWay() {
        // The example from the format's own description.
        assertEquals("_p~iF~ps|U_ulLnnqC_mqNvxq`@", Geo.pack(java.util.Arrays.asList(new double[] {38.5, -120.2}, new double[] {40.7, -120.95}, new double[] {43.252, -126.453})));
    }

    @Test public void arrows() {
        String[][] want = {{"TURN_LEFT", "0", "left"}, {"KEEP_RIGHT", "-9", "slight-right"}, {"TAKE_EXIT", "12", "slight-right"}, {"TAKE_EXIT", "-12", "slight-left"}, {"TAKE_EXIT", "2", ""},
                {"ROUNDABOUT_LEFT", "80", "round"}, {"MAKE_UTURN", "-170", "uturn-left"}, {"ENTRANCE_RAMP", "95", "right"}, {"ARRIVE_LEFT", "0", "end"}};
        for (String[] w : want) assertEquals(w[0], w[2], TomTom.arrow(w[0], Double.parseDouble(w[1])));
    }

    /** With the internet at hand (LIVE_MAP=1, on GitHub), a real piece of downtown Milwaukee. */
    @Test public void aRealMapTile() throws Exception {
        Assume.assumeTrue("1".equals(System.getenv("LIVE_MAP")));
        for (boolean wide : new boolean[] {false, true}) {
            JSONArray near = new Roads(Web::get).around(43.0389, -87.9065, wide ? 1400 : 550, wide, wide ? 5 : 2);
            int points = 0;
            int[] ranks = new int[4];
            for (int i = 0; i < near.length(); i++) { points += near.getJSONArray(i).length() / 2; ranks[near.getJSONArray(i).getInt(0)]++; }
            System.out.println("live map, wide " + wide + ": " + near.length() + " roads, " + points + " points, by rank " + java.util.Arrays.toString(ranks) + ", " + near.toString().length() + " characters");
            assertTrue(near.length() > 20);
            assertTrue(points <= 950);
        }
    }

    /** The Go map's style is still there, and everything it loads comes from the one host the app allows. */
    @Test public void theRealMapStyle() throws Exception {
        Assume.assumeTrue("1".equals(System.getenv("LIVE_MAP")));
        Web.Answer a = Web.get("https://tiles.openfreemap.org/styles/liberty");
        assertEquals(200, a.status);
        JSONObject style = new JSONObject(new String(a.body, StandardCharsets.UTF_8));
        List<String> all = new ArrayList<>();
        all.add(style.getString("sprite"));
        all.add(style.getString("glyphs"));
        for (java.util.Iterator<String> it = style.getJSONObject("sources").keys(); it.hasNext(); ) {
            JSONObject source = style.getJSONObject("sources").getJSONObject(it.next());
            all.add(source.has("url") ? source.getString("url") : source.getJSONArray("tiles").getString(0));
        }
        System.out.println("live map, style loads: " + all);
        for (String u : all) assertTrue(u, u.startsWith("https://tiles.openfreemap.org/"));
    }

    @Test public void whatIsReadAloudIsPlain() {
        assertEquals("Sunny and 31 degrees. See", Speak.plain("**Sunny** and 31°F. See https://example.com/a?b=c \u2600\uFE0F"));
        assertEquals("", Speak.plain(null));
        assertEquals("", Speak.plain(" \uD83D\uDE00 "));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 100; i++) sb.append("This is a sentence. ");
        String cut = Speak.plain(sb.toString());
        assertTrue(cut.length() <= 701 && cut.endsWith("sentence."));
    }

    @Test public void carsAndLoudspeakersAreNotHeadphones() {
        assertTrue(Speak.loud(0x420));
        assertTrue(Speak.loud(0x414));
        assertFalse(Speak.loud(0x418));
        assertFalse(Speak.loud(0x404));
        assertFalse("the phone's own speaker", Speak.bluetooth(2));
    }
}
