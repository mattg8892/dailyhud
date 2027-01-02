package io.github.mattg8892.dailyhud;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.text.format.DateUtils;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/** The Setup tab: one card per step, each saying whether it is done and what to tap when it is not. */
final class Setup {

    private final Activity a;
    private final Runnable redraw;
    private LinearLayout into;
    private String updateLine = "";

    Setup(Activity a, Runnable redraw) { this.a = a; this.redraw = redraw; }

    String signature() {
        return MainActivity.hasAccess(a) + "," + ReplyListenerService.connected + "," + linkLine() + "," + ClaudeKey.isSet(a) + ","
                + Transcriber.allowed(a) + People.canRead(a) + People.canText(a) + People.canCall(a)
                + PhoneInfo.canReadCalendar(a) + CalendarAdd.allowed(a) + AlertApps.picked(a) + MapsWatch.on(a) + Nav.raw() + PhoneInfo.canReadBluetooth(a) + Transcriber.summary() + updateLine + TomTomKey.isSet(a) + Trip.to() + CalendarAdd.last(a) + Ask.fast(a) + Ask.speed() + Speak.on(a) + Speak.headphones(a) + Speak.last() + SpeakService.running;
    }

    void draw(LinearLayout list) {
        into = list;
        boolean access = MainActivity.hasAccess(a);
        LinearLayout c = card("1. Your texts and calls", access, access ? (ReplyListenerService.connected ? "On." : "On. Waiting for Android to connect.")
                : "Turn on notification access for DailyHUD. This is how it sees new texts and calls and sends your replies.");
        if (!access) {
            add(c, "Turn on notification access", true, () -> open(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
            note(c, "Is the switch greyed out, or does Android say \"Restricted setting\"? Android does that to apps from outside the Play Store. To allow it:\n"
                    + "1. Tap the switch once, so the message shows up, then close it.\n"
                    + "2. Tap \"Open App info\" below.\n"
                    + "3. Tap the three dots at the top right, then \"Allow restricted settings\".\n"
                    + "4. Come back and turn on notification access.");
            add(c, "Open App info", false, this::appInfo);
        }

        boolean linked = Bridge.lastContact != 0;
        c = card("2. Link the glasses app", linked, linkLine());
        if (Bridge.problem != null) {
            add(c, "Try again", true, () -> { Bridge.start(a); redraw.run(); });
        }
        note(c, "Copy the link key, then open DailyHUD in the RayNeo app and tap \"Paste link key\". It only works on this phone.");
        add(c, "Copy link key", !linked, () -> {
            ClipboardManager board = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
            board.setPrimaryClip(ClipData.newPlainText("DailyHUD link key", Bridge.key(a)));
            say("Link key copied");
        });

        boolean mic = Transcriber.allowed(a);
        c = card("3. Your voice", mic, mic ? "On. What you say into the glasses is turned into words by this phone."
                : "Android asks for microphone permission before an app may turn speech into words. DailyHUD uses the glasses' mic, not the phone's.");
        note(c, "Voice control (off until you turn it on, on the DailyHUD page in the RayNeo app) keeps the glasses' mic open and listens for its wake words (\"Hey Claude\", unless you change them there). What it hears is turned into words on this phone only and then dropped. Only what is said after the wake words goes to Anthropic, until that conversation ends.");
        if (!mic) add(c, "Allow microphone", true, () -> ask(Manifest.permission.RECORD_AUDIO));

        boolean key = ClaudeKey.isSet(a);
        c = card("4. Claude", key, key ? "Your key is saved, encrypted on this phone."
                : "Bring your own Anthropic key to ask questions, search the web, and add tasks or send texts by voice. Everything else works without it, but dictated words are not tidied up.");
        note(c, "What is sent: a question goes from this phone straight to Anthropic, along with your open tasks, calendar through tomorrow, quick contact names and waiting texts, so it can answer about them. "
                + "Dictation goes there to be tidied, with quick contact names for spelling. Phone numbers from your contacts are never sent. If a question depends on where you are and you did not name a place, Claude can ask for your rough location (within about 7 miles). Anthropic bills your account for what you use.");
        if (key) {
            boolean fast = Ask.fast(a);
            note(c, (fast ? "Answering with: Fast (Claude Haiku 5.5). Quicker and cheaper, a little less careful." : "Answering with: Smart (Claude Sonnet 5.6). More careful, a little slower.")
                    + (Ask.speed().isEmpty() ? "" : "\n" + Ask.speed()));
            add(c, fast ? "Switch to Smart" : "Switch to Fast", false, () -> { Ask.fast(a, !fast); redraw.run(); });
            add(c, "Change key", false, this::enterKey);
            add(c, "Remove key", false, () -> Ui.sure(a, "Remove your Claude key?", "Claude stops working on the glasses until you add a key again.", "Remove", () -> { ClaudeKey.remove(a); redraw.run(); }));
        } else {
            add(c, "Add your key", true, this::enterKey);
            add(c, "Get a key from Anthropic", false, () -> MainActivity.browse(a, "https://console.anthropic.com/settings/keys"));
        }

        boolean people = People.canRead(a) && People.canText(a) && People.canCall(a);
        c = card("5. Quick contacts", people, !People.canRead(a) ? "People you star in your Contacts app show up on the glasses, to text or call."
                : People.list(a).size() + " starred " + (People.list(a).size() == 1 ? "person" : "people") + " with a phone number. Star people in your Contacts app to add them.");
        if (!People.canRead(a)) add(c, "Allow contacts", false, () -> ask(Manifest.permission.READ_CONTACTS));
        if (!People.canText(a)) add(c, "Allow sending texts", false, () -> ask(Manifest.permission.SEND_SMS));
        if (!People.canCall(a)) add(c, "Allow phone calls", false, () -> ask(Manifest.permission.CALL_PHONE));
        if (!people) note(c, "Nothing is sent or called until you press Send or Call on the glasses. Your carrier's usual text rates apply.");

        boolean calendar = PhoneInfo.canReadCalendar(a);
        boolean adding = CalendarAdd.allowed(a);
        c = card("6. Calendar", calendar && adding, !calendar ? "Shows your events under Today and Tomorrow on the glasses, and lets you add one by asking Claude."
                : adding ? "On. Today and Tomorrow show your events, and Claude can add new ones when you confirm." : "Today and Tomorrow show your events. To add events by voice, allow that too.");
        if (!calendar) add(c, "Allow calendar", false, () -> ask(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR));
        else if (!adding) add(c, "Allow adding events", true, () -> ask(Manifest.permission.WRITE_CALENDAR));
        else {
            CalendarAdd.Cal cal = CalendarAdd.chosen(a);
            note(c, cal == null ? "No calendar on this phone can take new events." : "New events go to: " + cal.name + (cal.account.isEmpty() || cal.account.equals(cal.name) ? "" : " (" + cal.account + ")") + ". Each gets a reminder an hour before.");
            if (!CalendarAdd.last(a).isEmpty()) note(c, "Last event asked for:\n" + CalendarAdd.last(a));
            if (CalendarAdd.calendars(a).size() > 1) add(c, "Choose a calendar", !CalendarAdd.picked(a), this::pickCalendar);
        }

        java.util.List<String> apps = AlertApps.names(a);
        c = card("7. Notifications from other apps", !apps.isEmpty(), apps.isEmpty() ? "Pick apps whose notifications should pop up big on the glasses. All are off until you pick them." : "On for: " + String.join(", ", apps) + ".");
        note(c, "Only what is in the notification can be shown, and some apps only put the first line or two there. Closing one on the glasses leaves it on your phone. "
                + "These stay between this phone and your glasses and are not sent to Anthropic. To not see each one twice, turn that app off in the RayNeo app's notification settings.");
        if (access) add(c, "Choose apps", false, () -> AlertApps.choose(a, redraw));
        else note(c, "Do step 1 first.");

        boolean way = TomTomKey.isSet(a);
        c = card("8. Directions", way, way ? "Ready. Press Claude on the glasses and say \"take me to\" and a place, or use the Go tab here." : "Turn-by-turn directions on the glasses. Needs your own free TomTom key, and Claude (step 4) to start them by voice.");
        if (!Trip.to().isEmpty()) {
            note(c, "Navigating to " + Trip.to() + ".");
            add(c, "End directions", true, () -> { if (Trip.stop()) Bridge.changed(); redraw.run(); });
        }
        note(c, "What is sent: where you are and where you are going, to TomTom, for the route. The map on the Go tab comes from OpenFreeMap, which can tell roughly what area you are looking at. There, location is optional and only used while that screen is open. "
                + "The glasses app also needs location allowed in the RayNeo app. Follow the road, the signs and your car first.");
        if (way) {
            add(c, "Change key", false, this::enterTomTom);
            add(c, "Remove key", false, () -> Ui.sure(a, "Remove your TomTom key?", "DailyHUD's own directions stop working until you add a key again.", "Remove", () -> { Trip.stop(); TomTomKey.remove(a); Bridge.changed(); redraw.run(); }));
        } else {
            add(c, "Add your key", true, this::enterTomTom);
            add(c, "Get a free key from TomTom", false, () -> MainActivity.browse(a, "https://my.tomtom.com/"));
        }

        boolean maps = MapsWatch.on(a);
        c = card("9. Google Maps directions (backup)", maps, maps ? "On. Start directions in Google Maps and the next turn shows on the glasses. While DailyHUD's own directions run, these stay off the glasses." : "Shows the next turn and the distance to it on the glasses while Google Maps is navigating.");
        note(c, "It can run a moment behind and depends on how Google Maps words things. Follow the road, the signs and your car first.");
        if (access) add(c, maps ? "Turn off" : "Turn on", !maps, () -> { MapsWatch.set(a, !maps); redraw.run(); });
        else note(c, "Do step 1 first.");
        if (maps && !Nav.raw().isEmpty()) {
            note(c, "What Google Maps last sent:\n" + Nav.raw()).setTextIsSelectable(true);
            add(c, "Copy this", false, () -> {
                ClipboardManager board = (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE);
                board.setPrimaryClip(ClipData.newPlainText("Directions", Nav.raw()));
                say("Copied");
            });
        }

        boolean near = PhoneInfo.canReadBluetooth(a);
        int glasses = PhoneInfo.glassesBattery(a);
        c = card("10. Glasses battery", near, !near ? "Lets DailyHUD look for the glasses' battery level."
                : glasses >= 0 ? "Glasses " + glasses + "%." : "Android is not reporting the glasses' battery, so the glasses show the phone's.");
        if (!near && Build.VERSION.SDK_INT >= 31) add(c, "Allow nearby devices", false, () -> ask(Manifest.permission.BLUETOOTH_CONNECT));

        boolean talks = Speak.on(a);
        String phones = Speak.headphones(a);
        c = card("11. Talking back (test)", talks, talks ? "On. Claude's answers are read to you in your Bluetooth headphones." : "Reads Claude's answers aloud in your Bluetooth headphones, with this phone's own voice.");
        note(c, phones == null ? "No Bluetooth headphones are playing this phone's sound right now, so it stays silent." : "Your headphones: " + phones + ".");
        note(c, "It never speaks from the phone itself, and stays silent during calls. What Claude shows is said out loud, which can include a message you are about to send." + (Speak.needsService() ? " On this Android version it needs a small notification that stays up while this is on." : ""));
        add(c, talks ? "Turn off" : "Turn on", !talks, () -> {
            Speak.set(a, !talks);
            if (!talks && Speak.needsService()) ask(Manifest.permission.POST_NOTIFICATIONS);
            redraw.run();
        });
        if (talks) {
            add(c, "Test in 10 seconds", true, () -> {
                say(Speak.headphones(a) == null ? "Connect your headphones first" : "Lock your phone now and listen");
                Context app = a.getApplicationContext();
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    Thread t = new Thread(() -> Speak.say(app, Speak.TEST), "dailyhud-say");
                    t.setDaemon(true);
                    t.start();
                }, 10_000);
            });
            if (!Speak.last().isEmpty()) note(c, "Last time:\n" + Speak.last());
        }

        boolean lit = Lights.isSet(a);
        c = card("12. Hue lights", lit, lit ? "Connected. Say \"turn off the kitchen\" or \"set the bedroom to 30 percent\"." : "Control your Philips Hue lights by voice. Needs a square Hue Bridge on your home network.");
        if (lit) {
            note(c, "Rooms: " + Lights.summary(a));
            add(c, "Try a room", true, this::tryRoom);
            add(c, "Refresh", false, () -> away(() -> { Lights.read(a); return "Rooms and scenes are up to date"; }));
            add(c, "Disconnect", false, () -> Ui.sure(a, "Disconnect your Hue Bridge?", "DailyHUD stops controlling your lights until you connect it again. To also remove DailyHUD from the bridge, use the Hue app.", "Disconnect", () -> { Lights.forget(a); redraw.run(); }));
        } else add(c, "Connect", true, this::findBridge);
        note(c, "Lights change right away, without a press to confirm. It works while this phone is on your home Wi-Fi: commands go straight to the bridge. Simple ones never leave your home. "
                + "With Claude, the names of your rooms, lights and scenes, and what is on, go to Anthropic with each question.");

        LinearLayout about = Ui.card(a);
        about.addView(Ui.heading(a, "About"));
        note(about, "DailyHUD " + Updates.installed(a) + (updateLine.isEmpty() ? "" : "\n" + updateLine));
        add(about, "Check for a new version", false, () -> Updates.check(a, true, line -> { updateLine = line; redraw.run(); }));
        note(about, "Your tasks and key stay on this phone. The developer has no server and gets nothing. "
                + "DailyHUD talks to Anthropic when you use Claude or dictate with a key saved, to TomTom while its own directions are in use, to OpenFreeMap while the Go map is open, to your own Hue Bridge for your lights, and to GitHub once a day to see if there is a new version. "
                + "The glasses app gets the temperature from Open-Meteo, using your rough location. Your phone's speech recognizer may use its maker's service.");
        note(about, "Map: OpenFreeMap © OpenMapTiles. Data from OpenStreetMap. Directions: © TomTom.");
        note(about, "Deleting this app deletes its tasks.");
        note(about, "An independent project. Not made or endorsed by RayNeo or Anthropic.");
        list.addView(about, Ui.wide(a, 12));

        LinearLayout trouble = Ui.card(a);
        trouble.addView(Ui.heading(a, "Last dictation"));
        TextView log = note(trouble, Transcriber.summary());
        log.setTextIsSelectable(true);
        list.addView(trouble, Ui.wide(a, 12));
    }

    /** Android's answer to a permission question. When it will not ask again, the way in is App info. */
    void answered(String[] permissions, int[] results) {
        for (int i = 0; i < permissions.length && i < results.length; i++) {
            if (results[i] == 0 || a.shouldShowRequestPermissionRationale(permissions[i])) continue;
            boolean texts = Manifest.permission.SEND_SMS.equals(permissions[i]);
            new AlertDialog.Builder(a).setTitle("Android did not allow it")
                    .setMessage((texts ? "Android may block texting for apps from outside the Play Store. In App info, tap the three dots at the top right, then \"Allow restricted settings\". After that, "
                            : "In App info, ") + "tap Permissions and allow it there.")
                    .setNegativeButton("Not now", null)
                    .setPositiveButton("Open App info", (d, w) -> appInfo()).show();
            return;
        }
    }

    /** Looks at a key that was typed in: null when it is good, else what is wrong with it. */
    private interface Check { String problem(String key); }
    private interface Keep { boolean save(String key); }
    private static final String UNCHECKED = "";       // could not be checked just now: it is saved anyway

    private void enterKey() {
        enter("Your Claude key", "sk-ant-…", "Paste the key from your Anthropic account. It is checked with Anthropic, then saved encrypted on this phone.",
                "sk-ant-[A-Za-z0-9_\\-]{20,}", "That does not look like an Anthropic key. It starts with sk-ant-.", key -> {
                    int status;
                    try { status = new Anthropic(key, 10000).check(); } catch (Exception e) { status = -1; }
                    return status == 401 || status == 403 ? "Anthropic did not accept that key. Copy it again, or make a new one." : status >= 200 && status < 300 ? null : UNCHECKED;
                }, key -> ClaudeKey.save(a, key));
    }

    private interface Job { String run() throws Exception; }
    /** Something that waits for the bridge, off the screen's own thread. Says how it went. */
    private void away(Job job) {
        say("One moment…");
        Thread t = new Thread(() -> {
            String line;
            try { line = job.run(); } catch (Exception e) { line = "Could not reach your Hue Bridge. Is the phone on your home Wi-Fi?"; }
            final String said = line;
            new Handler(Looper.getMainLooper()).post(() -> { if (!a.isFinishing() && !a.isDestroyed()) { say(said); redraw.run(); } });
        }, "dailyhud-hue");
        t.setDaemon(true);
        t.start();
    }

    private void tryRoom() {
        java.util.List<Hue.Place> rooms = Lights.rooms(a);
        CharSequence[] names = new CharSequence[rooms.size()];
        for (int i = 0; i < names.length; i++) names[i] = rooms.get(i).name;
        if (names.length == 0) { say("No rooms yet. Press Refresh."); return; }
        new AlertDialog.Builder(a).setTitle("Turn on or off").setItems(names, (d, i) -> away(() -> Lights.flip(a, rooms.get(i).name).text)).setNegativeButton("Cancel", null).show();
    }

    private void findBridge() {
        say("Looking for your bridge…");
        Thread t = new Thread(() -> {
            java.util.List<Lights.Found> found = Lights.nearby(a, 6000);
            new Handler(Looper.getMainLooper()).post(() -> {
                if (a.isFinishing() || a.isDestroyed()) return;
                if (found.size() == 1) { pairBridge(found.get(0).ip); return; }
                if (found.isEmpty()) { typeBridge(); return; }
                CharSequence[] names = new CharSequence[found.size()];
                for (int i = 0; i < names.length; i++) names[i] = found.get(i).ip + "  " + found.get(i).id;
                new AlertDialog.Builder(a).setTitle("Which bridge?").setItems(names, (d, i) -> pairBridge(found.get(i).ip)).setNegativeButton("Cancel", null).show();
            });
        }, "dailyhud-hue");
        t.setDaemon(true);
        t.start();
    }

    private void typeBridge() {
        EditText field = Ui.field(a, "192.168.1.20");
        field.setInputType(InputType.TYPE_CLASS_PHONE);
        LinearLayout box = Ui.column(a);
        int p = Ui.dp(a, 20);
        box.setPadding(p, p / 2, p, 0);
        box.addView(Ui.text(a, "No bridge was found on this Wi-Fi. Check that the phone is on the same network, or type the bridge's IP address. It is in the Hue app's settings, in the details of your bridge.", 15, Ui.SOFT), Ui.wide());
        box.addView(field, Ui.wide(a, 10));
        new AlertDialog.Builder(a).setTitle("Find your bridge").setView(box).setNegativeButton("Cancel", null)
                .setNeutralButton("Look again", (d, w) -> findBridge())
                .setPositiveButton("Connect", (d, w) -> {
                    String ip = field.getText().toString().trim();
                    if (HueWire.homely(ip)) pairBridge(ip); else say("That is not an address on a home network.");
                }).show();
    }

    private void pairBridge(String ip) {
        TextView line = Ui.text(a, "Press the round button on top of the bridge. You have a minute and a half.", 17, Ui.SOFT);
        int p = Ui.dp(a, 20);
        line.setPadding(p, p / 2, p, 0);
        AlertDialog d = new AlertDialog.Builder(a).setTitle("Press the button").setView(line).setNegativeButton("Cancel", null).create();
        final boolean[] going = {true};
        d.setOnDismissListener(x -> going[0] = false);
        d.show();
        Handler main = new Handler(Looper.getMainLooper());
        Thread t = new Thread(() -> {
            final String problem = Lights.pair(a, ip, new Lights.Progress() {
                @Override public boolean going() { return going[0]; }
                @Override public void say(String s) { main.post(() -> line.setText(s)); }
            });
            main.post(() -> {
                if (a.isFinishing() || a.isDestroyed()) return;
                redraw.run();
                if (!d.isShowing()) return;
                if (problem == null) { d.dismiss(); say("Connected to your lights"); }
                else { line.setText(problem); line.setTextColor(Ui.AMBER); }
            });
        }, "dailyhud-hue");
        t.setDaemon(true);
        t.start();
    }

    private void enterTomTom() {
        enter("Your TomTom key", "TomTom API key", "Paste the API key from your TomTom developer account. It is tried once with TomTom, then saved encrypted on this phone.",
                TomTom.KEY_SHAPE, "That is not the whole key. On my.tomtom.com go to Keys, then API & SDK Keys, and tap the key itself to copy it.",
                key -> new TomTom(key, Web::get).check(), key -> TomTomKey.save(a, key));
    }

    private void enter(String title, String hint, String words, String shape, String wrongShape, Check check, Keep keep) {
        EditText field = Ui.field(a, hint);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        TextView line = Ui.text(a, words, 15, Ui.SOFT);
        LinearLayout box = Ui.column(a);
        int p = Ui.dp(a, 20);
        box.setPadding(p, p / 2, p, 0);
        box.addView(line, Ui.wide());
        box.addView(field, Ui.wide(a, 12));
        AlertDialog d = new AlertDialog.Builder(a).setTitle(title).setView(box)
                .setNegativeButton("Cancel", null).setPositiveButton("Save", null).create();
        if (d.getWindow() != null) d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);   // no screenshots of it
        d.show();
        Button save = d.getButton(AlertDialog.BUTTON_POSITIVE);
        save.setOnClickListener(v -> {
            final String key = field.getText().toString().replaceAll("[\\s\\u200b\\u200e\\u200f\\ufeff]+", "");
            if (!key.matches(shape)) {
                line.setText(wrongShape);
                line.setTextColor(Ui.AMBER);
                return;
            }
            save.setEnabled(false);
            line.setText("Checking…");
            line.setTextColor(Ui.SOFT);
            Thread t = new Thread(() -> {
                final String problem = check.problem(key);
                new Handler(Looper.getMainLooper()).post(() -> {
                    if (!d.isShowing() || a.isFinishing() || a.isDestroyed()) return;
                    save.setEnabled(true);
                    if (problem != null && !problem.isEmpty()) {
                        line.setText(problem);
                        line.setTextColor(Ui.AMBER);
                    } else if (!keep.save(key)) {
                        line.setText("This phone could not store the key safely, so it was not saved.");
                        line.setTextColor(Ui.AMBER);
                    } else {
                        d.dismiss();
                        say(problem == null ? "Key accepted and saved" : "Key saved. It could not be checked just now.");
                        Bridge.changed();
                        redraw.run();
                    }
                });
            }, "dailyhud-key");
            t.setDaemon(true);
            t.start();
        });
    }

    private String linkLine() {
        if (Bridge.problem != null) return "The link could not start (" + Bridge.problem + "). Close DailyHUD and open it again.";
        if (Bridge.lastContact == 0) return "The glasses app has not connected since DailyHUD started.";
        long ago = System.currentTimeMillis() - Bridge.lastContact;
        return ago < 90_000 ? "Connected." : "Last heard from the glasses app "
                + DateUtils.getRelativeTimeSpanString(Bridge.lastContact, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS) + ".";
    }

    private LinearLayout card(String title, boolean done, String line) {
        LinearLayout c = Ui.card(a);
        c.addView(Ui.heading(a, (done ? "✓  " : "") + title));
        if (done) ((TextView) c.getChildAt(0)).setTextColor(Ui.GREEN);
        note(c, line);
        into.addView(c, Ui.wide(a, 12));
        return c;
    }

    private TextView note(LinearLayout c, String s) {
        TextView t = Ui.text(a, s, 15, Ui.SOFT);
        c.addView(t, Ui.wide(a, 6));
        return t;
    }

    private void add(LinearLayout c, String label, boolean main, Runnable run) {
        c.addView(Ui.button(a, label, main, run), Ui.wide(a, 10));
    }

    private void ask(String... permissions) { a.requestPermissions(permissions, 1); }

    private void pickCalendar() {
        java.util.List<CalendarAdd.Cal> all = CalendarAdd.calendars(a);
        CharSequence[] names = new CharSequence[all.size()];
        CalendarAdd.Cal now = CalendarAdd.chosen(a);
        int on = -1;
        for (int i = 0; i < names.length; i++) {
            CalendarAdd.Cal k = all.get(i);
            names[i] = k.name.equals(k.account) || k.account.isEmpty() ? k.name : k.name + "  (" + k.account + ")";
            if (now != null && k.id == now.id) on = i;
        }
        new AlertDialog.Builder(a).setTitle("New events go to")
                .setSingleChoiceItems(names, on, (d, i) -> { CalendarAdd.pick(a, all.get(i)); d.dismiss(); redraw.run(); })
                .setNegativeButton("Cancel", null).show();
    }

    private void appInfo() {
        open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", a.getPackageName(), null)));
    }

    private void open(Intent i) {
        try { a.startActivity(i); } catch (RuntimeException e) { say("Android would not open that page. Look for DailyHUD in Settings, Apps."); }
    }

    private void say(String s) { Toast.makeText(a, s, Toast.LENGTH_SHORT).show(); }
}
