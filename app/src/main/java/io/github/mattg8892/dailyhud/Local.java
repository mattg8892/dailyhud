package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

/** Opens the task list and the notes, which live only in this app's private storage. */
final class Local {

    private static boolean opened;
    private static volatile Runnable listener;
    private static final Handler main = new Handler(Looper.getMainLooper());

    private Local() {}

    static synchronized void open(Context context) {
        if (opened) return;
        opened = true;
        Runnable changed = () -> {
            Bridge.changed();                          // the glasses pick it up at once
            main.post(() -> { Runnable l = listener; if (l != null) l.run(); });
        };
        Tasks.open(context.getApplicationContext().getFilesDir(), changed);
        Notes.open(context.getApplicationContext().getFilesDir(), changed);
    }

    /** The screen that is up, so a task added from the glasses shows without a reload. */
    static void setListener(Runnable l) { listener = l; }
}
