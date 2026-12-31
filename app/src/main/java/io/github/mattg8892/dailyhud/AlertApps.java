package io.github.mattg8892.dailyhud;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.service.notification.StatusBarNotification;
import android.view.View;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Which apps' notifications pop up on the glasses (none until picked), and what is read from one. */
final class AlertApps {

    private static final long FRESH_MS = 2 * 60_000L;

    private AlertApps() {}

    static Set<String> picked(Context c) { return new HashSet<>(prefs(c).getStringSet("apps", new HashSet<>())); }

    /** The picked apps' names, for Setup. */
    static List<String> names(Context c) {
        List<String> out = new ArrayList<>();
        for (String pkg : picked(c)) out.add(MsgStore.appLabel(c, pkg));
        out.sort(String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    /** Takes in a notification that was just posted. Returns true when the glasses have something new to show. */
    static boolean take(Context c, StatusBarNotification sbn) {
        if (sbn == null || !picked(c).contains(sbn.getPackageName()) || MsgStore.isTextApp(c, sbn.getPackageName())) return false;
        Notification n = sbn.getNotification();
        if (n == null || n.extras == null) return false;
        // Not news: the header of a group, music players, downloads, and anything that sits there while an app runs.
        int skip = Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT | Notification.FLAG_FOREGROUND_SERVICE;
        if ((n.flags & skip) != 0) return false;
        if (Notification.CATEGORY_TRANSPORT.equals(n.category) || Notification.CATEGORY_PROGRESS.equals(n.category)
                || Notification.CATEGORY_SERVICE.equals(n.category) || Notification.CATEGORY_CALL.equals(n.category)) return false;
        long now = System.currentTimeMillis();
        if (now - sbn.getPostTime() > FRESH_MS) return false;      // old ones repeated after a restart do not flood in
        Bundle x = n.extras;
        return Alerts.put(sbn.getKey(), MsgStore.appLabel(c, sbn.getPackageName()), text(x.getCharSequence(Notification.EXTRA_TITLE)), body(x), now);
    }

    /** The most complete wording the notification carries. */
    private static String body(Bundle x) {
        try {
            Parcelable[] messages = x.getParcelableArray(Notification.EXTRA_MESSAGES);
            if (messages != null && messages.length > 0 && messages[messages.length - 1] instanceof Bundle) {
                String last = text(((Bundle) messages[messages.length - 1]).getCharSequence("text"));
                if (!last.isEmpty()) return last;
            }
        } catch (RuntimeException ignored) {
            // Some apps put something else here. The plain text is enough.
        }
        String best = text(x.getCharSequence(Notification.EXTRA_TEXT));
        String big = text(x.getCharSequence(Notification.EXTRA_BIG_TEXT));
        if (big.length() > best.length()) best = big;
        if (best.isEmpty()) {
            CharSequence[] lines = x.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null && lines.length > 0) best = text(lines[lines.length - 1]);
        }
        return best;
    }

    private static String text(CharSequence s) { return s == null ? "" : s.toString(); }

    // ---- Picking ----------------------------------------------------------------------------

    /** A list to tick, with a search box. Picked apps come first, then those with a notification up right now. */
    static void choose(Activity a, Runnable then) {
        Set<String> on = picked(a);
        LinearLayout box = Ui.column(a);
        int p = Ui.dp(a, 20);
        box.setPadding(p, p / 2, p, 0);
        EditText find = Ui.field(a, "Search apps");
        find.setSingleLine(true);
        box.addView(find, Ui.wide());
        LinearLayout rows = Ui.column(a);
        TextView wait = Ui.text(a, "Loading your apps…", 15, Ui.SOFT);
        rows.addView(wait, Ui.wide(a, 12));
        ScrollView scroll = new ScrollView(a);
        scroll.addView(rows);
        box.addView(scroll, Ui.wide(a, 8));
        AlertDialog d = new AlertDialog.Builder(a).setTitle("Show on the glasses").setView(box)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", (x, w) -> {
                    prefs(a).edit().putStringSet("apps", new HashSet<>(on)).apply();
                    Alerts.clear();
                    then.run();
                }).show();
        Thread t = new Thread(() -> {
            Map<String, String> names = new HashMap<>();
            PackageManager pm = a.getPackageManager();
            for (ResolveInfo r : pm.queryIntentActivities(new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)) {
                String pkg = r.activityInfo.packageName;
                if (!pkg.equals(a.getPackageName()) && !MsgStore.isTextApp(a, pkg)) names.put(pkg, MsgStore.appLabel(a, pkg));
            }
            for (String pkg : on) if (!names.containsKey(pkg)) names.put(pkg, MsgStore.appLabel(a, pkg));
            Set<String> now = ReplyListenerService.showing();
            List<String> order = new ArrayList<>(names.keySet());
            Set<String> first = new HashSet<>(on);
            order.sort((x, y) -> {
                int rx = first.contains(x) ? 0 : now.contains(x) ? 1 : 2;
                int ry = first.contains(y) ? 0 : now.contains(y) ? 1 : 2;
                return rx != ry ? rx - ry : names.get(x).compareToIgnoreCase(names.get(y));
            });
            new Handler(Looper.getMainLooper()).post(() -> {
                if (!d.isShowing() || a.isFinishing() || a.isDestroyed()) return;
                rows.removeAllViews();
                List<CheckBox> all = new ArrayList<>();
                for (String pkg : order) {
                    CheckBox b = new CheckBox(a);
                    b.setText(names.get(pkg));
                    b.setTextSize(17);
                    b.setTextColor(Ui.TEXT);
                    b.setButtonTintList(android.content.res.ColorStateList.valueOf(Ui.GREEN));
                    b.setMinHeight(Ui.dp(a, 48));
                    b.setChecked(on.contains(pkg));
                    b.setOnCheckedChangeListener((v, checked) -> { if (checked) on.add(pkg); else on.remove(pkg); });
                    all.add(b);
                    rows.addView(b, Ui.wide());
                }
                find.addTextChangedListener(new MainActivity.Watch(s -> filter(all, s)));
                filter(all, find.getText().toString());
            });
        }, "dailyhud-apps");
        t.setDaemon(true);
        t.start();
    }

    private static void filter(List<CheckBox> all, String s) {
        String want = s.trim().toLowerCase(Locale.getDefault());
        for (CheckBox b : all) b.setVisibility(b.getText().toString().toLowerCase(Locale.getDefault()).contains(want) ? View.VISIBLE : View.GONE);
    }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("alerts", Context.MODE_PRIVATE); }
}
