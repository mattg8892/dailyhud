package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The link the glasses app talks to. It listens on 127.0.0.1 only, so nothing off this
 * phone can reach it, and every request must carry the link key.
 *
 * Protocol: the client sends one line of JSON and gets one line of JSON back.
 *   {"t": key, "op": "ping"}
 *   {"t": key, "op": "list"}
 *   {"t": key, "op": "reply", "key": messageKey, "text": "..."}
 *   {"t": key, "op": "ignore", "key": messageKey}
 *   {"t": key, "op": "hub"}                      texts, calls, battery, tasks, calendar
 *   {"t": key, "op": "alertDone", "id": alertId}   shown or closed on the glasses
 *   {"t": key, "op": "taskDone", "id": taskId}
 *   {"t": key, "op": "taskAdd", "title": "...", "due": "" | "2027-01-02" | "2027-01-02T08:00", "urgent": false}
 *   {"t": key, "op": "taskChange", "id": taskId, "due": "...", "urgent": true | false}
 *   {"t": key, "op": "eventAdd", "title": "...", "start": "2027-01-02T08:00", "minutes": 60, "both": false}
 *   {"t": key, "op": "call", "action": "answer" | "decline"}
 *   {"t": key, "op": "ask", "q": "..."}          starts a question for Claude
 *                                                 with "lat", "lon", "placeAt": the rough spot, given to Claude only if it asks
 *   {"t": key, "op": "text", "id": personId, "text": "..."}   a new text to a quick contact
 *   {"t": key, "op": "dial", "id": personId}                  a phone call to a quick contact
 *   {"t": key, "op": "audio", "id": recId, "seq": n, "d": base64}   a piece of a recording from the glasses
 *   {"t": key, "op": "transcribe", "id": recId, "parts": n}          turn the recording into text
 *                                        with "local": true it is done on this phone or not at all (voice control)
 *   {"t": key, "op": "live", "id": id, "d": base64, "end": false}    words so far, while still speaking (voice control)
 *   {"t": key, "op": "say", "text": "..."}   read aloud in Bluetooth headphones; answers when it is over. "hush" stops it
 *   {"t": key, "op": "heard", "id": recId}                           working, done (with the text) or error
 *   {"t": key, "op": "askState"}                 working, done (with the answer) or error
 *   {"t": key, "op": "askWait", "n": letters}    the same, as soon as there is more than that to show
 *   {"t": key, "op": "warm"}                     a question is coming: have the connection ready
 *   {"t": key, "op": "tidy", "text": "..."}      dictated words, made neat
 *   {"t": key, "op": "navFind", "q": "...", "lat": n, "lon": n}      places that match, nearest first
 *   {"t": key, "op": "navStart", "name": "...", "lat": n, "lon": n}  and "navStop"
 *   {"t": key, "op": "navRoute", "id": tripId, "lat": n, "lon": n, "heading": n}
 *   {"t": key, "op": "wait", "v": n}             answers as soon as something changes (a new text, a call), or after 25 s
 */
final class Bridge {

    static final int PORT = 38927;
    private static final int MAX_LINE = 160 * 1024;        // room for a piece of a recording
    private static final String PREFS = "bridge";
    private static final String ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

    static volatile long lastContact;
    static volatile String problem;

    private static Thread acceptor;
    private static ServerSocket server;
    private static final ExecutorService workers = Executors.newFixedThreadPool(12);

    // A counter that goes up whenever something the glasses show has changed. The glasses app leaves
    // one "wait" request open; it is answered the moment this moves, so a new text reaches the lens
    // at once instead of at the next timed check.
    private static final Object changeLock = new Object();
    private static long changes = 1;
    private static volatile long fullAt;
    private static final java.util.Set<String> ACTS = new java.util.HashSet<>(java.util.Arrays.asList(
            "reply", "ignore", "alertDone", "navStart", "navStop", "eventAdd", "taskAdd", "taskChange", "taskDone", "call", "text", "dial"));

    static void changed() {
        synchronized (changeLock) {
            changes++;
            changeLock.notifyAll();
        }
    }

    private static long waitForChange(long seen) {
        long until = System.currentTimeMillis() + 25000;
        synchronized (changeLock) {
            while (changes == seen) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) break;
                try { changeLock.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
            }
            return changes;
        }
    }

    private Bridge() {}

    /** The link key, created once and kept. */
    static synchronized String key(Context context) {
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String key = prefs.getString("key", null);
        if (key == null) {
            SecureRandom random = new SecureRandom();
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 24; i++) sb.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
            key = sb.toString();
            prefs.edit().putString("key", key).apply();
        }
        return key;
    }

    static synchronized boolean running() {
        return acceptor != null && acceptor.isAlive();
    }

    static synchronized void start(Context context) {
        if (running()) return;
        final Context app = context.getApplicationContext();
        final String key = key(app);
        Local.open(app);
        Trip.open(app);
        acceptor = new Thread(() -> {
            try (ServerSocket s = new ServerSocket(PORT, 8, InetAddress.getByName("127.0.0.1"))) {
                server = s;
                problem = null;
                while (!Thread.currentThread().isInterrupted()) {
                    Socket client = s.accept();
                    workers.execute(() -> serve(app, key, client));
                }
            } catch (Exception e) {
                problem = e.getMessage();
            }
        }, "dailyhud-bridge");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    private static void serve(Context app, String key, Socket client) {
        try (Socket c = client) {
            c.setSoTimeout(15000);
            c.setTcpNoDelay(true);
            String line = readLine(c.getInputStream());
            JSONObject out;
            try {
                JSONObject in = new JSONObject(line);
                out = handle(app, key, in);
                if (ACTS.contains(in.optString("op"))) fullAt = 0;      // it may have changed what the glasses show
            } catch (Exception e) {
                out = new JSONObject().put("ok", false).put("error", "Phone app error: " + e.getClass().getSimpleName());
            }
            OutputStream os = c.getOutputStream();
            os.write((out.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            os.flush();
        } catch (Exception ignored) {
            // A dropped connection only affects that one request.
        }
    }

    private static JSONObject handle(Context app, String key, JSONObject in) throws Exception {
        String given = in.optString("t", "");
        if (!MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), key.getBytes(StandardCharsets.UTF_8))) {
            return new JSONObject().put("ok", false).put("error", "Wrong link key");
        }
        lastContact = System.currentTimeMillis();
        String op = in.optString("op", "");
        JSONObject out = new JSONObject();
        switch (op) {
            case "wait":
                out.put("ok", true);
                out.put("v", waitForChange(in.optLong("v", -1)));
                return out;
            case "ping":
                out.put("ok", true);
                out.put("access", MainActivity.hasAccess(app));
                out.put("connected", ReplyListenerService.connected);
                return out;
            case "list": {
                JSONArray arr = new JSONArray();
                List<MsgStore.Entry> all = MsgStore.snapshot();
                for (int i = 0; i < all.size() && i < 10; i++) {
                    MsgStore.Entry e = all.get(i);
                    String text = e.text == null ? "" : e.text;
                    if (text.length() > 500) text = text.substring(0, 500) + "…";
                    arr.put(new JSONObject()
                            .put("key", e.key)
                            .put("who", e.who)
                            .put("app", e.appLabel)
                            .put("text", text)
                            .put("when", e.when)
                            .put("gone", e.gone));
                }
                out.put("ok", true);
                out.put("access", MainActivity.hasAccess(app));
                out.put("messages", arr);
                return out;
            }
            case "reply": {
                String text = in.optString("text", "").trim();
                if (text.isEmpty()) return out.put("ok", false).put("error", "Empty reply");
                String failed = MsgStore.send(app, in.optString("key", ""), text);
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "hub": {
                // Everything the glasses show, in one answer. When nothing has changed since the one they
                // have, just that: working it all out again every few seconds is a waste. Things that change
                // by themselves (the battery, an event that is over) go along at least twice a minute.
                long version;
                synchronized (changeLock) { version = changes; }
                long asked = System.currentTimeMillis();
                if (in.optLong("v", -1) == version && asked - fullAt < 25_000) { Trip.seen(); return out.put("ok", true).put("same", true); }
                fullAt = asked;
                out.put("v", version);
                JSONArray arr = new JSONArray();
                List<MsgStore.Entry> all = MsgStore.snapshot();
                for (int i = 0; i < all.size() && i < 10; i++) {
                    MsgStore.Entry e = all.get(i);
                    String text = e.text == null ? "" : e.text;
                    if (text.length() > 500) text = text.substring(0, 500) + "…";
                    arr.put(new JSONObject().put("key", e.key).put("who", e.who).put("app", e.appLabel)
                            .put("text", text).put("when", e.when).put("gone", e.gone));
                }
                out.put("ok", true);
                out.put("access", MainActivity.hasAccess(app));
                out.put("messages", arr);
                out.put("call", new JSONObject()
                        .put("ringing", CallWatch.ringing())
                        .put("who", CallWatch.who())
                        .put("since", CallWatch.since())
                        .put("canAnswer", CallWatch.canAnswer())
                        .put("canDecline", CallWatch.canDecline()));
                out.put("missed", new JSONArray(CallWatch.missedWho()));
                out.put("battery", new JSONObject()
                        .put("phone", PhoneInfo.phoneBattery(app))
                        .put("glasses", PhoneInfo.glassesBattery(app)));
                JSONArray tasks = new JSONArray();
                int due = 0;
                for (Tasks.Row t : Tasks.open()) {
                    if (t.today) due++;
                    if (tasks.length() < 30) {
                        tasks.put(new JSONObject().put("id", t.id).put("title", t.title)
                                .put("label", t.label).put("today", t.today).put("urgent", t.urgent));
                    }
                }
                out.put("today", new JSONObject().put("state", "ok")
                        .put("problem", "").put("open", Tasks.open().size()).put("due", due).put("tasks", tasks));
                JSONArray people = new JSONArray();
                for (People.Person p : People.list(app)) people.put(new JSONObject().put("id", p.id).put("name", p.name));
                out.put("people", new JSONObject().put("allowed", People.canRead(app))
                        .put("canText", People.canText(app)).put("canCall", People.canCall(app)).put("list", people));
                out.put("calendar", new JSONObject().put("allowed", PhoneInfo.canReadCalendar(app))
                        .put("today", new JSONArray(PhoneInfo.events(app, 0))).put("tomorrow", new JSONArray(PhoneInfo.events(app, 1))));
                JSONArray alerts = new JSONArray();
                for (Alerts.Alert a : Alerts.list(System.currentTimeMillis())) alerts.put(new JSONObject().put("id", a.id).put("app", a.app).put("text", a.text));
                out.put("alerts", alerts);
                // One set of directions at a time: DailyHUD's own, else Google Maps'.
                JSONObject trip = Trip.json();
                if (trip != null) out.put("trip", trip);
                Nav.Step step = trip != null ? null : Nav.now();
                if (step != null) out.put("nav", new JSONObject().put("distance", step.distance).put("turn", step.turn).put("arrive", step.arrive).put("arrow", step.arrow).put("road", step.road));
                return out;
            }
            case "navFind": case "navStart": case "navStop": case "navRoute":
                return Trip.handle(app, op, in);
            case "alertDone":
                Alerts.done(in.optString("id", ""));
                return out.put("ok", true);
            case "text": {
                String failed = People.text(app, in.optString("id", ""), in.optString("text", ""));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "dial": {
                String failed = People.call(app, in.optString("id", ""));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "taskAdd": {
                String failed = Tasks.add(in.optString("title", ""), in.optString("due", ""), in.optBoolean("urgent", false));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "taskChange": {
                String failed = Tasks.change(in.optString("id", ""), in.optString("due", ""), in.optBoolean("urgent", false));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "eventAdd": {
                String title = in.optString("title", "");
                String start = in.optString("start", "");
                String failed = CalendarAdd.add(app, title, start, in.optInt("minutes", 60));
                if (failed == null && in.optBoolean("both", false)) {
                    failed = Tasks.add(title, start, in.optBoolean("urgent", false));
                    if (failed != null) failed = "It is on your calendar, but not on your tasks: " + failed;
                }
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "taskDone": {
                String failed = Tasks.setDone(in.optString("id", ""), true);
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "call": {
                String failed = CallWatch.act(app, in.optString("action", ""));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "audio": {
                String failed = Transcriber.add(in.optString("id", ""), in.optInt("seq", 0), in.optString("d", ""));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "transcribe": {
                String failed = Transcriber.start(app, in.optString("id", ""), in.optInt("parts", 0), in.optBoolean("local", false), in.optString("expect", ""));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "live":
                return Live.take(app, in.optString("id", ""), in.optString("d", ""), in.optBoolean("end", false), in.optBoolean("drop", false), in.optString("expect", ""));
            case "heard":
                return Transcriber.snapshot(in.optString("id", ""));
            case "ask": {
                Speak.warm(app);
                String failed = Ask.start(app, in.optString("q", ""), in.optBoolean("fresh", false),
                        Geo.rough(in.optDouble("lat", 99), in.optDouble("lon", 999), in.optLong("placeAt", 0), System.currentTimeMillis()));
                if (failed == null) return out.put("ok", true);
                return out.put("ok", false).put("error", failed);
            }
            case "say":
                return out.put("ok", true).put("spoken", Speak.say(app, in.optString("text", "")));
            case "hush":
                Speak.hush();
                return out.put("ok", true);
            case "askState":
                return Ask.snapshot();
            case "askWait":
                return Ask.wait(in.optInt("n", 0));
            case "warm":
                Anthropic.warm(ClaudeKey.get(app));
                Lights.warm(app);
                return out.put("ok", true);
            case "tidy": {
                // Words already on the glasses, made neat: capitals, numbers, obvious mis-hearings.
                JSONArray names = new JSONArray();
                try { for (People.Person p : People.list(app)) names.put(p.name); } catch (RuntimeException ignored) { /* contacts not allowed */ }
                JSONObject neat = Claude.tidy(new Anthropic(ClaudeKey.get(app), 6000), in.optString("text", ""), names);
                return out.put("ok", true).put("answer", neat.optString("text", in.optString("text", "")));
            }
            case "ignore":
                if (MsgStore.ignore(in.optString("key", ""))) return out.put("ok", true);
                return out.put("ok", false).put("error", "That message is no longer on the list.");
            default:
                return out.put("ok", false).put("error", "Unknown request");
        }
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            buf.write(b);
            if (buf.size() > MAX_LINE) throw new IllegalStateException("too long");
        }
        return new String(buf.toByteArray(), StandardCharsets.UTF_8);
    }
}
