package io.github.mattg8892.dailyhud;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;

/** The small notification Android 17 and later want before an app may make a sound while it is not open. */
public class SpeakService extends Service {

    static volatile boolean running;

    static void start(Context c) {
        try { c.startForegroundService(new Intent(c, SpeakService.class)); } catch (RuntimeException ignored) { /* not from the background: next time the app is opened */ }
    }

    static void stop(Context c) { c.stopService(new Intent(c, SpeakService.class)); }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        NotificationManager m = getSystemService(NotificationManager.class);
        m.createNotificationChannel(new NotificationChannel("speak", "Talking back", NotificationManager.IMPORTANCE_MIN));
        Notification n = new Notification.Builder(this, "speak").setSmallIcon(android.R.drawable.ic_btn_speak_now).setOngoing(true)
                .setContentTitle("DailyHUD can talk back").setContentText("Turn it off in DailyHUD, Setup, card 11.")
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).build();
        try {
            startForeground(11, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            running = true;
        } catch (RuntimeException e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!Speak.on(this)) { stopSelf(); return START_NOT_STICKY; }
        Bridge.start(this);
        return START_STICKY;
    }

    @Override public void onDestroy() { running = false; super.onDestroy(); }
}
