package io.github.mattg8892.dailyhud;

import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/** Watches notifications and remembers the ones that have a Reply action. */
public class ReplyListenerService extends NotificationListenerService {

    static volatile boolean connected;
    private static volatile ReplyListenerService instance;

    /** Clears a notification from the phone, which also stops the glasses repeating it. */
    static void dismiss(String key) {
        ReplyListenerService service = instance;
        if (service == null || key == null) return;
        try {
            service.cancelNotification(key);
        } catch (RuntimeException ignored) {
            // Access was turned off, or the notification is already gone.
        }
    }

    /** Directions were just switched on: see whether Maps is already navigating. */
    static void lookAgain() {
        ReplyListenerService service = instance;
        try {
            StatusBarNotification[] active = service == null ? null : service.getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) if (MapsWatch.take(service, sbn)) Bridge.changed();
        } catch (RuntimeException ignored) {
            // Access was turned off meanwhile.
        }
    }

    /** Apps that have a notification up right now. */
    static java.util.Set<String> showing() {
        java.util.Set<String> out = new java.util.HashSet<>();
        ReplyListenerService service = instance;
        try {
            StatusBarNotification[] active = service == null ? null : service.getActiveNotifications();
            if (active != null) for (StatusBarNotification sbn : active) out.add(sbn.getPackageName());
        } catch (RuntimeException ignored) {
            // Access was turned off meanwhile.
        }
        return out;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        Bridge.start(this);
    }

    @Override
    public void onListenerConnected() {
        connected = true;
        instance = this;
        Bridge.start(this);
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) {
                // Oldest first, so the newest ends up on top.
                java.util.Arrays.sort(active, (a, b) -> Long.compare(a.getPostTime(), b.getPostTime()));
                for (StatusBarNotification sbn : active) {
                    MsgStore.put(this, sbn);
                    CallWatch.onPosted(sbn);
                    MapsWatch.take(this, sbn);
                }
            }
        } catch (RuntimeException ignored) {
            // The system can refuse this right after access is granted. New messages still arrive.
        }
    }

    @Override
    public void onListenerDisconnected() {
        connected = false;
        instance = null;
        if (Nav.clear()) Bridge.changed();             // old directions are worse than none
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        MsgStore.put(this, sbn);
        CallWatch.onPosted(sbn);
        if (AlertApps.take(this, sbn)) Bridge.changed();
        if (MapsWatch.take(this, sbn)) Bridge.changed();
        if (isCall(sbn)) Bridge.changed();   // texts signal for themselves; this covers a ringing call
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        removed(sbn, REASON_LISTENER_CANCEL);          // reason unknown: keep the message, as before
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn, RankingMap rankingMap, int reason) {
        removed(sbn, reason);
    }

    private static void removed(StatusBarNotification sbn, int reason) {
        if (sbn != null) {
            // When this app cleared the notification itself, the message is still waiting for an
            // answer on the glasses. Any other way it went away (it was read or answered on the
            // phone, opened, or swiped off) means it has been dealt with, so the glasses drop it too.
            boolean mine = reason == REASON_LISTENER_CANCEL || reason == REASON_LISTENER_CANCEL_ALL;
            if (mine) MsgStore.markGone(sbn.getKey());
            else MsgStore.forget(sbn.getKey());
            if (Alerts.removed(sbn.getKey())) Bridge.changed();
            if (Nav.removed(sbn.getKey())) Bridge.changed();
        }
        CallWatch.onRemoved(sbn);
        if (isCall(sbn)) Bridge.changed();
    }

    private static boolean isCall(StatusBarNotification sbn) {
        return sbn != null && sbn.getNotification() != null
                && android.app.Notification.CATEGORY_CALL.equals(sbn.getNotification().category);
    }
}
