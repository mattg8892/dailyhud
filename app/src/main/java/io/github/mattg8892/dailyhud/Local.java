package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

/** Opens the task list, which lives only in this app's private storage. */
final class Local {

    private static boolean opened;
    private static volatile Runnable listener;
    private static Runnable all;
    private static final Handler main = new Handler(Looper.getMainLooper());

    private Local() {}

    static synchronized void open(Context context) {
        if (opened) return;
        opened = true;
        Runnable changed = () -> {
            Bridge.changed();                          // the glasses pick it up at once
            main.post(() -> { Runnable l = listener; if (l != null) l.run(); });
        };
        all = changed;
        Tasks.open(context.getApplicationContext().getFilesDir(), changed);
    }

    /** Something other than a task changed: the glasses and the screen that is up should look again. */
    static void touch() { Runnable r = all; if (r != null) r.run(); }

    /** The screen that is up, so a task added from the glasses shows without a reload. */
    static void setListener(Runnable l) { listener = l; }
}
