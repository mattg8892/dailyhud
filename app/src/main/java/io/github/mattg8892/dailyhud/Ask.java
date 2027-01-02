package io.github.mattg8892.dailyhud;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * A spoken question from the glasses, answered by Claude with the user's own key.
 *
 * The question goes out on its own thread and the glasses check back for the answer, so nothing
 * waits on a slow connection. The last few questions and answers are kept in memory only, so a
 * follow-up makes sense; they are dropped after ten quiet minutes.
 */
final class Ask {

    private static final long FORGET_MS = 10 * 60_000;
    private static final int KEEP_TURNS = 10;         // question and answer pairs

    private static String state = "idle";             // idle, working, done, error
    private static String answer = "";
    private static JSONObject draft;                   // a text Claude drafted, waiting for a press on the glasses
    private static int run;
    private static long lastAt;
    private static final List<String[]> turns = new ArrayList<>();   // {question, answer}

    private Ask() {}

    static synchronized JSONObject snapshot() throws Exception {
        JSONObject out = new JSONObject().put("ok", true).put("state", state).put("answer", "working".equals(state) ? soFar : answer);
        if (draft != null) out.put("draft", draft);
        return out;
    }

    /** The same, but it waits until there is more to tell than this many letters, or the answer is done. */
    static synchronized JSONObject wait(int seen) throws Exception {
        long until = System.currentTimeMillis() + 15_000;
        while ("working".equals(state) && soFar.length() <= seen) {
            long left = until - System.currentTimeMillis();
            if (left <= 0) break;
            Ask.class.wait(left);
        }
        return snapshot();
    }

    private static String soFar = "";                  // the answer while it is being written
    private static long beganAt;
    private static long firstAt;
    private static String speed = "";

    /** How long the last answer took, for Setup. */
    static synchronized String speed() { return speed; }

    static boolean fast(Context c) { return prefs(c).getBoolean("fast", false); }
    static void fast(Context c, boolean on) { prefs(c).edit().putBoolean("fast", on).apply(); }
    private static android.content.SharedPreferences prefs(Context c) { return c.getApplicationContext().getSharedPreferences("ask", Context.MODE_PRIVATE); }

    private static synchronized void more(int my, String text) {
        if (my != run || !"working".equals(state)) return;
        if (firstAt == 0) firstAt = System.currentTimeMillis();
        soFar = text;
        Ask.class.notifyAll();
    }

    /** Starts a question. Returns null, or a short reason it could not start. */
    static synchronized String start(Context context, String question, boolean fresh, String place) {
        final String q = question == null ? "" : question.trim();
        if (q.isEmpty()) return "Empty question";
        final Context app = context.getApplicationContext();
        long now = System.currentTimeMillis();
        // A request started from the dashboard is a new conversation: what was said before (the text
        // just sent, say) must not leak into it. Only a follow-up carries the earlier turns along.
        if (fresh || now - lastAt > FORGET_MS) turns.clear();
        lastAt = now;
        final int my = ++run;                          // a newer question replaces one still out
        state = "working";
        answer = "";
        soFar = "";
        beganAt = now;
        firstAt = 0;
        draft = null;
        Ask.class.notifyAll();
        final JSONArray history = new JSONArray();
        try {
            for (String[] t : turns) {
                history.put(new JSONObject().put("role", "user").put("content", t[0]));
                history.put(new JSONObject().put("role", "assistant").put("content", t[1]));
            }
        } catch (Exception ignored) {
            // No history is fine.
        }
        Thread t = new Thread(() -> {
            String text;
            boolean ok = false;
            JSONObject drafted = null;
            try {
                // "Turn off the kitchen" needs no Claude: the phone tells the bridge itself.
                Lights.Result lit = Lights.hear(app, q, fresh);
                if (lit != null) {
                    finish(my, q, lit.ok, lit.text, null, true);
                    return;
                }
                // What Claude gets to work with: names of quick contacts (never numbers) and the
                // texts that are waiting, so "what did Sam say" and "tell him yes" can work.
                JSONArray names = new JSONArray();
                if (People.canRead(app)) for (People.Person p : People.list(app)) names.put(p.name);
                JSONArray texts = new JSONArray();
                List<MsgStore.Entry> waiting = MsgStore.snapshot();
                for (int i = 0; i < waiting.size() && i < 6; i++) {
                    MsgStore.Entry e = waiting.get(i);
                    if (e.gone) continue;
                    texts.put(new JSONObject().put("who", e.who).put("text", e.text == null ? "" : e.text));
                }
                JSONObject body = new JSONObject()
                        .put("question", q)
                        .put("history", history)
                        .put("calendar", new JSONArray(PhoneInfo.events(app)))
                        .put("people", names)
                        .put("canText", People.canText(app))
                        .put("canCall", People.canCall(app))
                        .put("texts", texts)
                        .put("canEvent", CalendarAdd.allowed(app) && CalendarAdd.chosen(app) != null)
                        .put("localNow", LocalDateTime.now().withNano(0).toString())
                        .put("now", ZonedDateTime.now().format(
                                DateTimeFormatter.ofPattern("EEEE MMM d yyyy, h:mm a zzz", Locale.US)));
                body.put("place", place).put("fast", fast(app));
                String lights = Lights.describe(app, q);
                if (lights != null) body.put("lights", lights);
                if (TomTomKey.isSet(app)) body.put("trip", Trip.to());
                JSONObject out = Claude.ask(new Anthropic(ClaudeKey.get(app), 45000), body, Tasks.open(), words -> more(my, words));
                ok = out.optBoolean("ok");
                text = ok ? out.optString("answer", "") : out.optString("error", "No answer");
                // A newer question came in between: then nothing is switched any more.
                JSONArray switches = ok && current(my) ? out.optJSONArray("lights") : null;
                if (switches != null) {
                    Lights.Result done = Lights.run(app, switches);
                    if (out.optJSONObject("action") == null) {
                        finish(my, q, done.ok, done.text, null, true);
                        timed(my, done.ok, fast(app));
                        return;
                    }
                }
                JSONObject act = ok ? out.optJSONObject("action") : null;
                JSONArray noted = ok ? out.optJSONArray("actions") : null;
                for (int i = 0; noted != null && i < noted.length(); i++) if ("event".equals(noted.getJSONObject(i).optString("kind"))) CalendarAdd.note(app, noted.getJSONObject(i).optString("say").replace('\n', ' ') + ": shown on the glasses, waiting for a yes.");
                if (act != null) {
                    // Claude only names a person or a task. The match to the real thing happens
                    // here, and nothing is sent, called or changed until a press on the glasses.
                    JSONArray acts = out.optJSONArray("actions");
                    List<String> said = new ArrayList<>();
                    StringBuilder notes = new StringBuilder(out.optString("note", ""));
                    for (int i = 0; acts != null && i < acts.length(); i++) {
                        JSONObject one = acts.getJSONObject(i);
                        JSONObject made = match(app, one, one.optString("answer"), waiting);
                        JSONObject d = made.optJSONObject("draft");
                        if (d == null) { notes.append(notes.length() > 0 ? " " : "").append(made.optString("text")); continue; }
                        said.add(made.optString("text"));
                        if (drafted == null) { drafted = d; continue; }
                        // The first one carries the others, so that an older glasses app still shows that one.
                        if (!drafted.has("more")) drafted.put("more", new JSONArray());
                        drafted.getJSONArray("more").put(d);
                    }
                    if (drafted == null) text = notes.toString();
                    else {
                        text = String.join("; ", said);
                        if (notes.length() > 0) drafted.put("note", notes.toString());
                    }
                }
            } catch (Exception e) {
                ok = false;
                drafted = null;
                text = "Could not reach Claude. Check the phone's connection.";
            }
            finish(my, q, ok, text, drafted, false);
            timed(my, ok, fast(app));
        }, "dailyhud-ask");
        t.setDaemon(true);
        t.start();
        return null;
    }

    /** The real person, text or task for what Claude named: {text, draft}, without a draft when there is none. */
    private static JSONObject match(Context app, JSONObject act, String text, List<MsgStore.Entry> waiting) throws Exception {
        JSONObject drafted = null;
        String kind = act.optString("kind", "");
        String to = act.optString("to", "").trim();
        String message = act.optString("message", "").trim();
        if ("text".equals(kind) || "call".equals(kind)) {
            People.Person p = People.byName(app, to);
            if (p == null) text = "I could not match \"" + to + "\" to one of your quick contacts.";
            else if ("text".equals(kind) && message.isEmpty()) text = "I did not catch what to say to " + p.name + ".";
            else if ("text".equals(kind)) {
                drafted = new JSONObject().put("kind", "text").put("id", p.id).put("name", p.name).put("text", message);
                text = "Draft to " + p.name + ": " + message;
            } else {
                drafted = new JSONObject().put("kind", "call").put("id", p.id).put("name", p.name).put("text", "");
                text = "Call " + p.name + "?";
            }
        } else if ("reply".equals(kind)) {
            MsgStore.Entry match = null;
            int matches = 0;
            String want = to.toLowerCase(Locale.US);
            for (MsgStore.Entry e : waiting) {
                if (e.gone || e.who == null) continue;
                String who = e.who.toLowerCase(Locale.US);
                if (who.equals(want)) { match = e; matches = 1; break; }
                if (!want.isEmpty() && (who.contains(want) || want.contains(who))) { match = e; matches++; }
            }
            if (matches != 1) text = "I could not match \"" + to + "\" to a text that is waiting.";
            else if (message.isEmpty()) text = "I did not catch what to say to " + match.who + ".";
            else {
                drafted = new JSONObject().put("kind", "reply").put("id", match.key).put("name", match.who).put("text", message);
                text = "Reply to " + match.who + ": " + message;
            }
        } else if ("add".equals(kind) && !to.isEmpty()) {
            drafted = new JSONObject().put("kind", "add").put("id", "").put("name", to).put("text", act.optString("say", to))
                    .put("due", act.optString("due", "")).put("urgent", act.optBoolean("urgent"));
        } else if ("go".equals(kind)) {
            drafted = new JSONObject().put("kind", "go").put("id", "").put("name", to).put("text", to);
        } else if ("stop".equals(kind)) {
            drafted = new JSONObject().put("kind", "stop").put("id", "").put("name", Trip.to()).put("text", "");
        } else if ("done".equals(kind) && !act.optString("id", "").isEmpty()) {
            drafted = new JSONObject().put("kind", "done").put("id", act.optString("id")).put("name", to).put("text", to);
        } else if ("change".equals(kind)) {
            drafted = new JSONObject().put("kind", "change").put("id", act.optString("id")).put("name", to).put("text", act.optString("say", to))
                    .put("due", act.optString("due", "")).put("urgent", act.optBoolean("urgent"));
        } else if ("event".equals(kind)) {
            CalendarAdd.Cal cal = CalendarAdd.chosen(app);
            drafted = new JSONObject().put("kind", "event").put("id", "").put("name", to).put("text", act.optString("say", to))
                    .put("start", act.optString("start")).put("minutes", act.optInt("minutes", 60))
                    .put("both", act.optBoolean("both")).put("urgent", act.optBoolean("urgent")).put("calendar", cal == null ? "" : cal.name);
        }
        return new JSONObject().put("text", text).put("draft", drafted);
    }

    private static synchronized void timed(int my, boolean ok, boolean fast) {
        if (my != run || !ok) return;
        long done = System.currentTimeMillis() - beganAt;
        speed = String.format(Locale.US, "Last answer: %sdone in %.1f s (%s).", firstAt == 0 ? "" : String.format(Locale.US, "first words in %.1f s, ", (firstAt - beganAt) / 1000.0), done / 1000.0, fast ? "Fast" : "Smart");
    }

    private static synchronized boolean current(int my) { return my == run; }

    private static synchronized void finish(int my, String q, boolean ok, String text, JSONObject drafted, boolean acted) {
        if (my != run) return;                         // a newer question took over
        if (ok && drafted == null && text.toLowerCase(Locale.US).contains(Claude.NOT_ME)) { state = "done"; answer = "[" + Claude.NOT_ME + "]"; draft = null; Ask.class.notifyAll(); return; }
        state = ok ? "done" : "error";
        answer = text;
        draft = drafted;
        lastAt = System.currentTimeMillis();
        Ask.class.notifyAll();
        if (ok) {
            // What was only offered is noted as such, so Claude does not take it for something it can just say.
            turns.add(new String[] {q, acted && !text.endsWith(".") ? text : acted ? "[Lights, done by the app: " + text + "]" : drafted == null ? text : "[Shown to them to confirm, using a tool: " + text + "]"});
            while (turns.size() > KEEP_TURNS) turns.remove(0);
        }
    }
}
