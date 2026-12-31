package io.github.mattg8892.dailyhud;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.text.format.DateUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/** The phone app: Tasks, Notes, Texts and Setup. Back from any other tab goes to Tasks. */
public class MainActivity extends Activity {

    private static final String[] TABS = {"Tasks", "Notes", "Texts", "Setup"};
    private int tab;
    private boolean showDone;
    private LinearLayout page;          // the tab that is up
    private LinearLayout list;          // the part of it that is redrawn when something changes
    private LinearLayout banner;
    private final TextView[] tabs = new TextView[TABS.length];
    private ScrollView scroll;
    private Setup setup;
    private String drawn = "";
    private String taskDraft = "";
    private String noteDraft = "";
    private boolean up;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Local.open(this);
        setup = new Setup(this, this::redraw);
        if (saved != null) {
            tab = saved.getInt("tab", 0);
            showDone = saved.getBoolean("showDone", false);
            taskDraft = saved.getString("taskDraft", "");
            noteDraft = saved.getString("noteDraft", "");
        } else if (!hasAccess(this) && Bridge.lastContact == 0 && Tasks.open().isEmpty() && Notes.all().isEmpty()) {
            tab = 3;                                   // first time: start with the setup steps
        }

        LinearLayout root = Ui.column(this);
        root.setBackgroundColor(Ui.BG);
        root.setFitsSystemWindows(true);

        banner = Ui.column(this);
        root.addView(banner, Ui.wide());

        scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        FrameLayout holder = new FrameLayout(this);
        page = Ui.column(this);
        int pad = Ui.dp(this, 18);
        page.setPadding(pad, pad, pad, pad);
        // On an unfolded phone the page stays a comfortable width, in the middle.
        int screen = getResources().getDisplayMetrics().widthPixels;
        int width = Math.min(screen, Ui.dp(this, 640));
        holder.addView(page, new FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL));
        scroll.addView(holder);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        LinearLayout bar = Ui.row(this);
        bar.setBackgroundColor(Ui.CARD);
        for (int i = 0; i < TABS.length; i++) {
            final int n = i;
            TextView t = Ui.text(this, TABS[i], 15, Ui.SOFT);
            t.setGravity(Gravity.CENTER);
            t.setMinHeight(Ui.dp(this, 58));
            Ui.clickable(t, TABS[i], () -> open(n));
            tabs[i] = t;
            bar.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        }
        root.addView(bar, Ui.wide());
        setContentView(root);
        open(tab);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putInt("tab", tab);
        out.putBoolean("showDone", showDone);
        out.putString("taskDraft", taskDraft);
        out.putString("noteDraft", noteDraft);
    }

    @Override
    protected void onResume() {
        super.onResume();
        up = true;
        Bridge.start(this);
        MsgStore.setListener(this::refresh);
        Local.setListener(this::refresh);
        redraw();
        Updates.check(this, false, line -> { if (up) showBanner(); });
        page.postDelayed(ticker, 3000);
    }

    // Setup shows whether the glasses are talking to this app, so it is looked at again now and then.
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (!up) return;
            if (tab == 3) refresh();
            page.postDelayed(this, 3000);
        }
    };

    @Override
    protected void onPause() {
        up = false;
        page.removeCallbacks(ticker);
        MsgStore.setListener(null);
        Local.setListener(null);
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (tab != 0) open(0);
        else super.onBackPressed();
    }

    private void open(int n) {
        tab = n;
        for (int i = 0; i < tabs.length; i++) {
            tabs[i].setTextColor(i == n ? Ui.GREEN : Ui.SOFT);
            tabs[i].setSelected(i == n);
        }
        page.removeAllViews();
        page.addView(Ui.text(this, n == 3 ? "Set up DailyHUD" : TABS[n], 28, Ui.TEXT), Ui.wide());
        if (n == 0) addTaskField();
        if (n == 1) addNoteField();
        list = Ui.column(this);
        page.addView(list, Ui.wide(this, 14));
        scroll.scrollTo(0, 0);
        redraw();
    }

    private void redraw() {
        drawn = "";
        refresh();
        showBanner();
    }

    /** Draws the list part again, but only when what it shows has changed. */
    private void refresh() {
        if (list == null) return;
        String now = tab + "|" + showDone + "|" + signature();
        if (now.equals(drawn)) return;
        drawn = now;
        list.removeAllViews();
        if (tab == 0) drawTasks();
        else if (tab == 1) drawNotes();
        else if (tab == 2) drawTexts();
        else setup.draw(list);
    }

    private String signature() {
        StringBuilder sb = new StringBuilder();
        if (tab == 0) {
            for (Tasks.Row t : Tasks.open()) sb.append(t.id).append(t.title).append(t.label).append('\n');
            for (Tasks.Task t : Tasks.done()) sb.append(t.id).append('\n');
        } else if (tab == 1) sb.append(Notes.version());
        else if (tab == 2) {
            sb.append(hasAccess(this)).append(System.currentTimeMillis() / 60_000);
            for (MsgStore.Entry e : MsgStore.snapshot()) sb.append(e.key).append(e.text).append(e.gone).append('\n');
        } else sb.append(setup.signature());
        return sb.toString();
    }

    private void showBanner() {
        banner.removeAllViews();
        String version = Updates.available(this);
        if (version.isEmpty()) return;
        LinearLayout row = Ui.row(this);
        int p = Ui.dp(this, 12);
        row.setPadding(Ui.dp(this, 18), p, p, p);
        row.setBackgroundColor(0xFF12301C);
        row.addView(Ui.text(this, "New version available: " + version, 15, Ui.TEXT), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        row.addView(Ui.button(this, "Get it", true, () -> browse(this, Updates.PAGE)));
        banner.addView(row, Ui.wide());
    }

    static void browse(Activity a, String address) {
        try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(address))); }
        catch (RuntimeException e) { Toast.makeText(a, "Open " + address + " in your browser.", Toast.LENGTH_LONG).show(); }
    }

    // ---- Tasks ---------------------------------------------------------------------------

    private void addTaskField() {
        LinearLayout row = Ui.row(this);
        EditText field = Ui.field(this, "Add a task");
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_AUTO_CORRECT);
        field.setImeOptions(EditorInfo.IME_ACTION_DONE);
        field.setText(taskDraft);
        field.addTextChangedListener(new Watch(s -> taskDraft = s));
        Runnable add = () -> {
            if (Ui.ok(this, Tasks.add(field.getText().toString(), "", false))) field.setText("");
        };
        field.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_DONE) return false;
            add.run();
            return true;
        });
        row.addView(field, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        LinearLayout.LayoutParams b = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        b.leftMargin = Ui.dp(this, 10);
        row.addView(Ui.button(this, "Add", true, add), b);
        page.addView(row, Ui.wide(this, 14));
    }

    private void drawTasks() {
        List<Tasks.Row> open = Tasks.open();
        if (open.isEmpty()) {
            list.addView(Ui.text(this, "Nothing open. Add a task here, or press Claude on the glasses and say \"add milk to my list\".", 16, Ui.SOFT), Ui.wide(this, 6));
        }
        for (Tasks.Row t : open) list.addView(taskRow(t.id, t.title, t.label, false, t), Ui.wide(this, 8));

        List<Tasks.Task> done = Tasks.done();
        if (done.isEmpty()) return;
        list.addView(Ui.button(this, (showDone ? "Hide done (" : "Show done (") + done.size() + ")", false, () -> {
            showDone = !showDone;
            refresh();
        }), Ui.wide(this, 20));
        if (!showDone) return;
        for (Tasks.Task t : done) list.addView(taskRow(t.id, t.title, "done " + DateUtils.formatDateTime(this, t.doneAt, DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_ABBREV_MONTH), true, null), Ui.wide(this, 8));
        list.addView(Ui.button(this, "Clear done tasks", false, () -> Ui.sure(this, "Are you sure?",
                "This deletes " + done.size() + " done " + (done.size() == 1 ? "task" : "tasks") + " for good.", "Delete", () -> Ui.ok(this, Tasks.clearDone()))), Ui.wide(this, 12));
    }

    private View taskRow(String id, String title, String label, boolean done, Tasks.Row row) {
        LinearLayout card = Ui.row(this);
        card.setBackground(Ui.shape(this, Ui.CARD, Ui.LINE));
        card.setPadding(Ui.dp(this, 8), Ui.dp(this, 8), Ui.dp(this, 14), Ui.dp(this, 8));
        CheckBox box = new CheckBox(this);
        box.setChecked(done);
        box.setButtonTintList(android.content.res.ColorStateList.valueOf(Ui.GREEN));
        box.setMinWidth(Ui.dp(this, 48));
        box.setMinHeight(Ui.dp(this, 48));
        box.setContentDescription((done ? "Put back: " : "Mark done: ") + title);
        box.setOnClickListener(v -> {
            if (!Ui.ok(this, Tasks.setDone(id, !done))) redraw();
        });
        card.addView(box);
        LinearLayout words = Ui.column(this);
        words.setPadding(Ui.dp(this, 4), 0, 0, 0);
        words.addView(Ui.text(this, title, 17, done ? Ui.SOFT : Ui.TEXT));
        if (!label.isEmpty()) words.addView(Ui.text(this, label, 14, row != null && row.today ? Ui.AMBER : Ui.SOFT));
        card.addView(words, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        if (row != null) Ui.clickable(card, "Edit: " + title, () -> new TaskEditor(this, row).show());
        return card;
    }

    // ---- Notes ---------------------------------------------------------------------------

    private void addNoteField() {
        EditText field = Ui.field(this, "Type a note (numbers, names, anything)");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_AUTO_CORRECT);
        field.setMaxLines(5);
        field.setFilters(new android.text.InputFilter[] {new android.text.InputFilter.LengthFilter(Notes.MAX_TEXT)});
        field.setText(noteDraft);
        field.addTextChangedListener(new Watch(s -> noteDraft = s));
        page.addView(field, Ui.wide(this, 14));
        page.addView(Ui.button(this, "Add note", true, () -> {
            if (Ui.ok(this, Notes.add(field.getText().toString()))) field.setText("");
        }), Ui.wide(this, 10));
    }

    private void drawNotes() {
        List<Notes.Note> notes = Notes.all();
        if (notes.isEmpty()) {
            list.addView(Ui.text(this, "No notes yet. Notes show up on the glasses under Notes. Pin one to keep it on the dashboard.", 16, Ui.SOFT), Ui.wide(this, 6));
        }
        for (Notes.Note n : notes) {
            LinearLayout card = Ui.card(this);
            if (n.pinned) card.addView(Ui.text(this, "Pinned to the dashboard", 14, Ui.GREEN));
            TextView words = Ui.text(this, n.text, 17, Ui.TEXT);
            words.setTextIsSelectable(true);
            card.addView(words);
            LinearLayout row = Ui.row(this);
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            p.rightMargin = Ui.dp(this, 8);
            row.addView(Ui.button(this, n.pinned ? "Unpin" : "Pin", false, () -> Ui.ok(this, Notes.pin(n.id, !n.pinned))), p);
            row.addView(Ui.button(this, "Edit", false, () -> editNote(n)), p);
            row.addView(Ui.button(this, "Delete", false, () -> Ui.sure(this, "Delete this note?", n.text, "Delete", () -> Ui.ok(this, Notes.delete(n.id)))),
                    new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            card.addView(row, Ui.wide(this, 12));
            list.addView(card, Ui.wide(this, 10));
        }
    }

    private void editNote(Notes.Note n) {
        EditText field = Ui.field(this, "Note");
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        field.setFilters(new android.text.InputFilter[] {new android.text.InputFilter.LengthFilter(Notes.MAX_TEXT)});
        field.setText(n.text);
        LinearLayout box = Ui.column(this);
        int p = Ui.dp(this, 20);
        box.setPadding(p, p / 2, p, 0);
        box.addView(field, Ui.wide());
        new android.app.AlertDialog.Builder(this).setTitle("Edit note").setView(box)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (d, w) -> Ui.ok(this, Notes.edit(n.id, field.getText().toString()))).show();
    }

    // ---- Texts ---------------------------------------------------------------------------

    private void drawTexts() {
        if (!hasAccess(this)) {
            list.addView(Ui.text(this, "DailyHUD needs notification access to see your texts.", 16, Ui.TEXT), Ui.wide(this, 6));
            list.addView(Ui.button(this, "Go to Setup", true, () -> open(3)), Ui.wide(this, 14));
            return;
        }
        List<MsgStore.Entry> all = MsgStore.snapshot();
        if (all.isEmpty()) {
            list.addView(Ui.text(this, "No texts waiting.\n\nA text shows up here and on the glasses while its notification is on your phone. Email and other apps are left out.", 16, Ui.SOFT), Ui.wide(this, 6));
        }
        for (MsgStore.Entry e : all) {
            LinearLayout card = Ui.card(this);
            card.addView(Ui.heading(this, e.who));
            card.addView(Ui.text(this, DateUtils.getRelativeTimeSpanString(e.when, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
                    + (e.gone ? "  ·  notification cleared" : ""), 14, Ui.SOFT));
            TextView words = Ui.text(this, e.text, 16, Ui.TEXT);
            words.setMaxLines(3);
            words.setEllipsize(android.text.TextUtils.TruncateAt.END);
            card.addView(words, Ui.wide(this, 6));
            Ui.clickable(card, "Reply to " + e.who, () -> startActivity(new Intent(this, ReplyActivity.class).putExtra(ReplyActivity.EXTRA_KEY, e.key)));
            list.addView(card, Ui.wide(this, 10));
        }
    }

    // ---- Permissions -----------------------------------------------------------------------

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        setup.answered(permissions, results);
        redraw();
    }

    static boolean hasAccess(Context context) {
        String enabled = Settings.Secure.getString(context.getContentResolver(), "enabled_notification_listeners");
        if (enabled == null) return false;
        ComponentName me = new ComponentName(context, ReplyListenerService.class);
        for (String part : enabled.split(":")) {
            if (part.equals(me.flattenToString()) || part.equals(me.flattenToShortString())) return true;
        }
        return false;
    }

    /** Remembers half-typed words, so turning or unfolding the phone does not lose them. */
    static final class Watch implements android.text.TextWatcher {
        private final java.util.function.Consumer<String> then;
        Watch(java.util.function.Consumer<String> then) { this.then = then; }
        @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
        @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
        @Override public void afterTextChanged(android.text.Editable s) { then.accept(s.toString()); }
    }
}
