package io.github.mattg8892.dailyhud;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Person;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.provider.Telephony;
import android.service.notification.StatusBarNotification;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Holds the messages that can be replied to. Kept in memory only: nothing is
 * written to disk and nothing leaves the phone.
 */
final class MsgStore {

    static final class Entry {
        String key;
        String pkg;
        String appLabel;
        String who;
        String text;
        long when;
        long stamp;
        boolean gone;
        Notification.Action action;
        Notification.Action markRead;
    }

    interface Listener {
        void onChanged();
    }

    private static final int MAX = 30;
    private static final List<Entry> entries = new ArrayList<>();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Listener listener;

    // After a reply, the texting app re-posts its notification with your reply added. For a few
    // seconds that re-post is ignored, then the message is marked read and its notification cleared.
    private static final long SETTLE_MS = 6000;
    private static final long CLEAR_AFTER_MS = 1500;
    private static final Map<String, Long> repliedAt = new HashMap<>();
    private static final Map<String, Notification.Action> latestMarkRead = new HashMap<>();
    // Messages the user chose to ignore on the glasses. They stay unread on the phone, and stay
    // off the list until that conversation gets a new message.
    private static final Map<String, String> ignored = new HashMap<>();

    private static String signature(Entry e) {
        return e.stamp + "|" + e.text;
    }

    /** Takes a message off the list and leaves its notification and unread state alone. */
    static boolean ignore(String key) {
        synchronized (MsgStore.class) {
            Entry e = get(key);
            if (e == null) return false;
            ignored.put(key, signature(e));
            entries.remove(e);
        }
        notifyChanged();
        return true;
    }

    private MsgStore() {}

    static void setListener(Listener l) {
        listener = l;
    }

    private static void notifyChanged() {
        Bridge.changed();
        main.post(() -> {
            Listener l = listener;
            if (l != null) l.onChanged();
        });
    }

    /** Newest first. */
    static synchronized List<Entry> snapshot() {
        return new ArrayList<>(entries);
    }

    static synchronized Entry get(String key) {
        for (Entry e : entries) {
            if (e.key.equals(key)) return e;
        }
        return null;
    }

    /** Adds or updates a message. Ignores notifications that cannot be replied to. */
    static void put(Context context, StatusBarNotification sbn) {
        Entry fresh = read(context, sbn);
        if (fresh == null) return;
        synchronized (MsgStore.class) {
            Long replied = repliedAt.get(fresh.key);
            if (replied != null) {
                if (System.currentTimeMillis() - replied < SETTLE_MS) {
                    if (fresh.markRead != null) latestMarkRead.put(fresh.key, fresh.markRead);
                    return;
                }
                repliedAt.remove(fresh.key);
                latestMarkRead.remove(fresh.key);
            }
            String skipped = ignored.get(fresh.key);
            if (skipped != null) {
                if (skipped.equals(signature(fresh))) return;   // the same message, posted again
                ignored.remove(fresh.key);                      // a new message from them
            }
            for (int i = 0; i < entries.size(); i++) {
                if (entries.get(i).key.equals(fresh.key)) {
                    entries.remove(i);
                    break;
                }
            }
            entries.add(0, fresh);
            while (entries.size() > MAX) entries.remove(entries.size() - 1);
        }
        notifyChanged();
    }

    /** The message was dealt with on the phone: take it off the glasses. */
    static void forget(String key) {
        synchronized (MsgStore.class) {
            Entry e = get(key);
            if (e == null) return;
            entries.remove(e);
            ignored.remove(key);
        }
        notifyChanged();
    }

    /** The notification was cleared. Keep the message; its reply usually still works. */
    static void markGone(String key) {
        synchronized (MsgStore.class) {
            Entry e = get(key);
            if (e == null) return;
            e.gone = true;
        }
        notifyChanged();
    }

    /** Sends the reply. Returns null on success, or a short reason on failure. */
    static String send(Context context, String key, CharSequence text) {
        Entry e = get(key);
        if (e == null || e.action == null || e.action.actionIntent == null) {
            return "That message is no longer available.";
        }
        RemoteInput[] inputs = e.action.getRemoteInputs();
        if (inputs == null || inputs.length == 0) {
            return "That app does not accept replies here.";
        }
        Intent fill = new Intent();
        Bundle results = new Bundle();
        for (RemoteInput input : inputs) {
            results.putCharSequence(input.getResultKey(), text);
        }
        RemoteInput.addResultsToIntent(inputs, fill, results);
        try {
            e.action.actionIntent.send(context, 0, fill);
            afterReply(context.getApplicationContext(), e);
            return null;
        } catch (PendingIntent.CanceledException ex) {
            return "The app cancelled that reply. Wait for a new message from them and try again.";
        } catch (RuntimeException ex) {
            return "Could not send: " + ex.getMessage();
        }
    }

    /** The message is answered: take it off the list, mark it read, and clear its notification. */
    private static void afterReply(Context app, Entry e) {
        final String key = e.key;
        synchronized (MsgStore.class) {
            repliedAt.put(key, System.currentTimeMillis());
            if (e.markRead != null) latestMarkRead.put(key, e.markRead);
            entries.remove(e);
        }
        notifyChanged();
        main.postDelayed(() -> {
            Notification.Action markRead;
            synchronized (MsgStore.class) {
                markRead = latestMarkRead.remove(key);
            }
            if (markRead != null && markRead.actionIntent != null) {
                try {
                    markRead.actionIntent.send(app, 0, new Intent());
                } catch (PendingIntent.CanceledException | RuntimeException ignored) {
                    // Clearing the notification below still stops the repeat alert.
                }
            }
            ReplyListenerService.dismiss(key);
        }, CLEAR_AFTER_MS);
    }

    private static Entry read(Context context, StatusBarNotification sbn) {
        if (sbn == null || !isTextApp(context, sbn.getPackageName())) return null;
        Notification n = sbn.getNotification();
        if (n == null) return null;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return null;
        Notification.Action reply = findReply(n);
        if (reply == null) return null;

        Bundle x = n.extras;
        CharSequence title = null;
        CharSequence text = null;
        CharSequence sender = null;
        long stamp = 0;
        if (x != null) {
            title = x.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE);
            if (title == null) title = x.getCharSequence(Notification.EXTRA_TITLE);
            text = x.getCharSequence(Notification.EXTRA_TEXT);
            Parcelable[] messages = x.getParcelableArray(Notification.EXTRA_MESSAGES);
            if (messages != null && messages.length > 0 && messages[messages.length - 1] instanceof Bundle) {
                Bundle last = (Bundle) messages[messages.length - 1];
                CharSequence t = last.getCharSequence("text");
                if (t != null) text = t;
                stamp = last.getLong("time", 0);
                sender = last.getCharSequence("sender");
                try {
                    Parcelable p = last.getParcelable("sender_person");
                    if (p instanceof Person && ((Person) p).getName() != null) {
                        sender = ((Person) p).getName();
                    }
                } catch (RuntimeException ignored) {
                    // Some apps put something else here. The plain sender name is enough.
                }
            }
        }

        Entry e = new Entry();
        e.key = sbn.getKey();
        e.pkg = sbn.getPackageName();
        e.appLabel = appLabel(context, e.pkg);
        String t = title == null ? "" : title.toString().trim();
        String s = sender == null ? "" : sender.toString().trim();
        if (t.isEmpty()) e.who = s.isEmpty() ? "Unknown" : s;
        else if (s.isEmpty() || s.equals(t)) e.who = t;
        else e.who = t + " (" + s + ")";
        e.text = text == null ? "" : text.toString();
        e.when = n.when > 0 ? n.when : sbn.getPostTime();
        e.stamp = stamp > 0 ? stamp : n.when;
        e.action = reply;
        e.markRead = findMarkRead(n);
        return e;
    }

    /** Text messages only: the phone's default texting app. Email and other apps are ignored. */
    private static boolean isTextApp(Context context, String pkg) {
        if (pkg == null) return false;
        String smsApp = null;
        try {
            smsApp = Telephony.Sms.getDefaultSmsPackage(context);
        } catch (RuntimeException ignored) {
            // Fall through to the known texting apps.
        }
        if (smsApp != null) return smsApp.equals(pkg);
        return "com.google.android.apps.messaging".equals(pkg) || "com.samsung.android.messaging".equals(pkg);
    }

    /** Finds the action that takes typed text, the same one the notification shade's Reply uses. */
    private static Notification.Action findReply(Notification n) {
        Notification.Action found = pick(n.actions);
        if (found != null) return found;
        try {
            List<Notification.Action> wear = new Notification.WearableExtender(n).getActions();
            return pick(wear.toArray(new Notification.Action[0]));
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /** The texting app's own "Mark as read" button, when its notification has one. */
    private static Notification.Action findMarkRead(Notification n) {
        Notification.Action found = pickMarkRead(n.actions);
        if (found != null) return found;
        try {
            List<Notification.Action> wear = new Notification.WearableExtender(n).getActions();
            return pickMarkRead(wear.toArray(new Notification.Action[0]));
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static Notification.Action pickMarkRead(Notification.Action[] actions) {
        if (actions == null) return null;
        for (Notification.Action a : actions) {
            if (a == null || a.actionIntent == null) continue;
            RemoteInput[] inputs = a.getRemoteInputs();
            if (inputs != null && inputs.length > 0) continue;
            if (a.getSemanticAction() == Notification.Action.SEMANTIC_ACTION_MARK_AS_READ) return a;
            String title = a.title == null ? "" : a.title.toString().toLowerCase();
            if (title.contains("mark as read") || title.contains("mark read")) return a;
        }
        return null;
    }

    private static Notification.Action pick(Notification.Action[] actions) {
        if (actions == null) return null;
        Notification.Action fallback = null;
        for (Notification.Action a : actions) {
            if (a == null || a.actionIntent == null) continue;
            RemoteInput[] inputs = a.getRemoteInputs();
            if (inputs == null) continue;
            boolean freeForm = false;
            for (RemoteInput input : inputs) {
                if (input.getAllowFreeFormInput()) {
                    freeForm = true;
                    break;
                }
            }
            if (!freeForm) continue;
            if (a.getSemanticAction() == Notification.Action.SEMANTIC_ACTION_REPLY) return a;
            if (fallback == null) fallback = a;
        }
        return fallback;
    }

    private static String appLabel(Context context, String pkg) {
        try {
            PackageManager pm = context.getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (PackageManager.NameNotFoundException | RuntimeException ex) {
            return pkg;
        }
    }
}
