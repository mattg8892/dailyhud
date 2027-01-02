package io.github.mattg8892.dailyhud;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class HueTest {

    private static JSONObject named(String type, String id, String name) throws Exception { return new JSONObject().put("type", type).put("id", id).put("metadata", new JSONObject().put("name", name)); }
    private static JSONObject group(String id, boolean on, double b) throws Exception { return new JSONObject().put("type", "grouped_light").put("id", id).put("on", new JSONObject().put("on", on)).put("dimming", new JSONObject().put("brightness", b)); }
    private static JSONObject with(JSONObject o, String g) throws Exception { return o.put("services", new JSONArray().put(new JSONObject().put("rid", g).put("rtype", "grouped_light"))); }
    private static JSONObject scene(String id, String name, String room) throws Exception { return named("scene", id, name).put("group", new JSONObject().put("rid", room).put("rtype", "room")); }

    static JSONArray data() throws Exception {
        return new JSONArray().put(scene("s1", "Relax", "r1")).put(scene("s2", "Relax", "r2")).put(scene("s3", "Movie Night", "r1"))
                .put(with(named("room", "r1", "Living room"), "g1")).put(with(named("room", "r2", "Kitchen"), "g2")).put(with(named("room", "r3", "Matt's Office"), "g3"))
                .put(with(named("zone", "z1", "Downstairs"), "g4")).put(with(new JSONObject().put("type", "bridge_home").put("id", "h"), "g0"))
                .put(named("room", "r9", "Empty closet"))
                .put(named("light", "l1", "Desk lamp").put("on", new JSONObject().put("on", true)).put("dimming", new JSONObject().put("brightness", 40.4)))
                .put(group("g0", true, 50)).put(group("g1", true, 79.6)).put(group("g2", false, 0)).put(group("g3", false, 0)).put(group("g4", true, 10));
    }

    private static String say(String words) throws Exception { return say(words, null); }
    private static String say(String words, Hue.Place last) throws Exception {
        Hue.Heard h = Hue.hear(Hue.Home.load(Hue.Home.read(data()).save()), words, last);
        return h == null ? "claude" : h.ask != null ? "ask" : h.command == null ? "none" : h.command.path + " " + h.command.say;
    }

    @Test public void plainWords() throws Exception {
        String[] t = {
                "Turn off the living room.", "grouped_light/g1 Living room off.",
                "turn the living room lights off please", "grouped_light/g1 Living room off.",
                "Hey, can you turn on the kitchen light?", "grouped_light/g2 Kitchen on.",
                "kitchen lights on", "grouped_light/g2 Kitchen on.",
                "shut off everything", "grouped_light/g0 All lights off.",
                "turn off all the lights", "grouped_light/g0 All lights off.",
                "turn all the lights off", "grouped_light/g0 All lights off.",
                "Set the kitchen to 30%", "grouped_light/g2 Kitchen at 30%.",
                "dim the living room to thirty five percent", "grouped_light/g1 Living room at 35%.",
                "turn the kitchen down to 20 percent", "grouped_light/g2 Kitchen at 20%.",
                "set the kitchen to half", "grouped_light/g2 Kitchen at 50%.",
                "kitchen 80 percent", "grouped_light/g2 Kitchen at 80%.",
                "set the kitchen to one hundred percent", "grouped_light/g2 Kitchen at 100%.",
                "set the kitchen to zero percent", "claude",
                "turn the kitchen to full brightness", "grouped_light/g2 Kitchen at 100%.",
                "make the living room blue", "grouped_light/g1 Living room blue.",
                "turn the kitchen lights warm white", "grouped_light/g2 Kitchen warm white.",
                "make the kitchen light blue", "grouped_light/g2 Kitchen light blue.",
                "dim the living room", "grouped_light/g1 Living room dimmer.",
                "make the kitchen brighter", "grouped_light/g2 Kitchen brighter.",
                "make the kitchen a little brighter", "grouped_light/g2 Kitchen brighter.",
                "turn off the desk lamp", "light/l1 Desk lamp off.",
                "turn on matts office", "grouped_light/g3 Matt's Office on.",
                "turn off the office", "grouped_light/g3 Matt's Office off.",
                "turn off down stairs", "grouped_light/g4 Downstairs off.",
                "movie night", "claude",
                "start movie night", "scene/s3 Movie Night in Living room.",
                "set the kitchen to relax", "scene/s2 Relax in Kitchen.",
                "turn on relax in the living room", "scene/s1 Relax in Living room.",
                "turn off the lights", "ask", "turn on the light", "ask",
        };
        List<String> bad = new ArrayList<>();
        for (int i = 0; i < t.length; i += 2) if (!t[i + 1].equals(say(t[i]))) bad.add(t[i] + " -> " + say(t[i]));
        assertEquals("[]", bad.toString());
    }

    @Test public void notForTheLights() throws Exception {
        List<String> bad = new ArrayList<>();
        for (String s : new String[] {"turn off navigation", "turn it up", "hold on", "come on", "add kitchen paint to my list", "set a timer for 10 minutes", "turn off the office alarm", "turn off the living room tv",
                "turn off the kitchen in ten minutes", "turn off everything except the kitchen", "turn off the kitchen and the living room lights", "turn off the kitchen and garage lights", "don't turn off the kitchen", "is the kitchen on",
                "why is the living room off", "take me to the kitchen store", "set the thermostat to 70", "turn on relax", "text Sam that the kitchen is on", "call the office", "end", "yes", "put milk on", "raise the price", "what color is the kitchen", "when I get home turn on the kitchen", "", "red", "office"})
            if (!"claude".equals(say(s))) bad.add(s + " -> " + say(s));
        assertEquals("[]", bad.toString());
    }

    @Test public void theSameRoomAgain() throws Exception {
        Hue.Place kitchen = Hue.Home.read(data()).find("kitchen", true);
        assertEquals("grouped_light/g2 Kitchen off.", say("turn it off", kitchen));
        assertEquals("grouped_light/g2 Kitchen dimmer.", say("turn the lights down", kitchen));
        assertEquals("grouped_light/g2 Kitchen red.", say("make it red", kitchen));
    }

    @Test public void whatTheBridgeGets() throws Exception {
        Hue.Home h = Hue.Home.read(data());
        JSONObject b = Hue.hear(h, "set the kitchen to 30 percent", null).command.body;
        assertTrue(b.getJSONObject("on").getBoolean("on"));
        assertEquals(30, b.getJSONObject("dimming").getInt("brightness"));
        b = Hue.hear(h, "make the kitchen red", null).command.body;
        assertEquals(0.64, b.getJSONObject("color").getJSONObject("xy").getDouble("x"), 0.01);
        assertEquals(0.33, b.getJSONObject("color").getJSONObject("xy").getDouble("y"), 0.01);
        b = Hue.hear(h, "dim the kitchen", null).command.body;
        assertFalse(b.has("on"));
        assertEquals("down", b.getJSONObject("dimming_delta").getString("action"));
        assertEquals(25, b.getJSONObject("dimming_delta").getInt("brightness_delta"));
        assertEquals("active", Hue.hear(h, "start movie night", null).command.body.getJSONObject("recall").getString("action"));
        assertTrue(Hue.hear(h, "make the kitchen warm white", null).command.body.getJSONObject("color_temperature").getInt("mirek") > 300);
        assertNull(Hue.make(h, h.find("kitchen", true), new JSONObject().put("color", "sparkly")));
        assertNull(Hue.make(h, h.find("kitchen", true), new JSONObject()));
        assertEquals("Living room (on, 80%); scenes: Relax, Movie Night", h.describe().split("\n")[0].substring(2));
        assertFalse(h.describe().contains("closet"));
    }

    @Test public void onlyHomeAddresses() {
        for (String ip : new String[] {"192.168.1.20", "10.0.0.4", "172.16.3.4"}) assertTrue(ip, HueWire.homely(ip));
        for (String ip : new String[] {"8.8.8.8", "172.32.0.1", "example.com", "192.168.1.20.evil.com", "", "192.168.1.1/x"}) assertFalse(ip, HueWire.homely(ip));
    }

    private static Claude.Api says(JSONObject... blocks) {
        return new Claude.Api() {
            public boolean ready() { return true; }
            public Claude.Answer send(JSONObject r) throws Exception {
                JSONArray c = new JSONArray();
                for (JSONObject b : blocks) c.put(b);
                assertEquals(blocks[0].optString("id").equals("lit"), r.getJSONArray("tools").toString().contains("set_lights"));
                return new Claude.Answer(200, new JSONObject().put("stop_reason", "tool_use").put("content", c));
            }
        };
    }
    private static JSONObject call(String name, JSONObject in) throws Exception { return new JSONObject().put("type", "tool_use").put("id", "lit").put("name", name).put("input", in); }

    @Test public void claudeCanSwitchSeveralAndStillOffer() throws Exception {
        JSONObject q = new JSONObject().put("question", "x").put("lights", Hue.Home.read(data()).describe());
        JSONObject a = call("set_lights", new JSONObject().put("place", "Kitchen").put("power", "off")), b = call("set_lights", new JSONObject().put("place", "Living room").put("brightness", 20));
        JSONObject out = Claude.ask(says(a, b), q, new ArrayList<>());
        assertEquals(2, out.getJSONArray("lights").length());
        assertFalse(out.has("action"));
        out = Claude.ask(says(a, call("add_task", new JSONObject().put("title", "Buy bulbs"))), q, new ArrayList<>());
        assertEquals(1, out.getJSONArray("lights").length());
        assertEquals("add", out.getJSONObject("action").getString("kind"));
    }
}
