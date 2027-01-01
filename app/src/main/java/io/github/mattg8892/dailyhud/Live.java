package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.concurrent.LinkedBlockingQueue;

/**
 * Voice control's quick ear: turns speech into words while it is still being said.
 *
 * The glasses app passes the sound on as it arrives, and each answer carries the words so far, so the wake
 * words are caught a moment after they are spoken. This only ever uses the recognizer that runs on the phone
 * itself. The sound is held in memory until the sentence is over, then dropped; nothing is written down.
 */
final class Live {

    private static final int RATE = 16000;
    private static final int MOST = RATE * 2 * 130;
    private static final int TRIES = 4;
    private static final byte[] OVER = new byte[0];
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static Live now;
    // Sentences that are over but may still be asked about: one that began later must not be pushed out by them.
    private static final java.util.LinkedHashMap<String, Live> past = new java.util.LinkedHashMap<String, Live>() {
        @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, Live> e) { return size() > 6; }
    };

    private final Context app;
    private final String id;
    private final ByteArrayOutputStream all = new ByteArrayOutputStream();
    private String settled = "";               // stretches the recognizer has finished with
    private String guess = "";                 // what it makes of the one it is on
    private ArrayList<String> others = new ArrayList<>();      // what else it may have been
    private String problem = "";
    private String kept = "";                  // words from before the recognizer was started again
    private int from;                         // where in the sound this try starts
    private boolean ended;
    private boolean broken;                    // it stopped at a pause and was started again: a word may have slipped between
    private final ArrayList<String> lean;      // words it may expect
    private boolean finished;
    private int tries;
    // The try that is running. Only the newest one counts.
    private LinkedBlockingQueue<byte[]> feed;
    private SpeechRecognizer recognizer;
    private ParcelFileDescriptor ear;

    /** What the glasses app asks for when it is a dictation: nobody is expected to say commands there. */
    static final String DICTATION = "*";

    private Live(Context app, String id, String expect) {
        this.app = app;
        this.id = id;
        if (DICTATION.equals(expect)) {
            lean = new ArrayList<>();
            try { for (People.Person p : People.list(app)) lean.add(p.name); } catch (RuntimeException ignored) { /* contacts not allowed */ }
        } else lean = Transcriber.expecting(expect);
    }

    /** One piece of sound. Answers {text, final}. With `end` it waits a moment for the last word on it. */
    static JSONObject take(Context app, String id, String base64, boolean end, boolean drop, String expect) throws Exception {
        Live l;
        synchronized (Live.class) {
            Live old = past.get(id);
            if (old != null) return old.answer(0);
            if (now == null || !now.id.equals(id)) {
                if (drop || id.isEmpty()) return new JSONObject().put("ok", true).put("text", "").put("final", true);
                if (now != null) { past.put(now.id, now); now.close(); }
                now = new Live(app, id, expect);
                now.begin();
            }
            l = now;
        }
        if (drop) {
            l.close();
            return new JSONObject().put("ok", true).put("text", "").put("final", true);
        }
        l.add(base64.isEmpty() ? OVER : Base64.decode(base64, Base64.DEFAULT), end);
        return l.answer(end ? 2500 : 0);
    }

    private synchronized void begin() {
        if (!Transcriber.allowed(app)) fail("Open DailyHUD on the phone and tap \"Allow microphone\".");
        else if (Build.VERSION.SDK_INT < 33) fail("This needs Android 13 or newer.");
        else if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(app)) fail("on-device recognizer: not on this phone");
        else main.post(this::listen);
    }

    private synchronized void add(byte[] piece, boolean end) {
        if (finished || ended) return;
        if (piece.length > 0 && all.size() + piece.length <= MOST) {
            all.write(piece, 0, piece.length);
            if (feed != null) feed.add(piece);
        }
        if (end) {
            ended = true;
            if (feed != null) feed.add(OVER);
        }
    }

    private synchronized JSONObject answer(long waitMs) throws Exception {
        long until = System.currentTimeMillis() + waitMs;
        while (!finished) {
            long left = until - System.currentTimeMillis();
            if (left <= 0) break;
            wait(left);
        }
        JSONObject out = new JSONObject().put("ok", problem.isEmpty()).put("text", words()).put("final", finished).put("whole", !broken).put("others", new org.json.JSONArray(others));
        if (!problem.isEmpty()) out.put("error", problem);
        if (waitMs > 0 && !finished) close();              // it took too long: the words so far will have to do
        return out;
    }

    private String words() { return join(settled, guess); }

    static String join(String a, String b) { return a.isEmpty() ? b : b.isEmpty() ? a : a + " " + b; }

    private synchronized void fail(String why) { problem = why; finish(); }

    private synchronized void finish() {
        finished = true;
        notifyAll();
        shut();
    }

    private synchronized void close() { finish(); }

    /** Lets go of the recognizer. Android wants that done on its main thread. */
    private synchronized void shut() {
        final SpeechRecognizer r = recognizer;
        final ParcelFileDescriptor p = ear;
        recognizer = null;
        ear = null;
        if (feed != null) feed.add(OVER);
        feed = null;
        if (r == null) return;
        main.post(() -> {
            try { r.cancel(); } catch (RuntimeException ignored) { /* already stopped */ }
            try { r.destroy(); } catch (RuntimeException ignored) { /* already gone */ }
            try { p.close(); } catch (Exception ignored) { /* already closed */ }
        });
    }

    /** Starts the recognizer on everything heard so far and whatever comes next. Runs on the main thread. */
    private synchronized void listen() {
        if (finished) return;
        tries++;
        final long began = System.currentTimeMillis();
        final LinkedBlockingQueue<byte[]> mine = new LinkedBlockingQueue<>();
        final ParcelFileDescriptor[] pipe;
        final SpeechRecognizer r;
        try {
            pipe = ParcelFileDescriptor.createPipe();
            r = SpeechRecognizer.createOnDeviceSpeechRecognizer(app);
        } catch (Exception e) {
            fail("could not start the recognizer (" + e.getClass().getSimpleName() + ")");
            return;
        }
        settled = kept;
        guess = "";
        mine.add(new byte[RATE * 2 * 4 / 10]);             // a little quiet first, or it can miss a short word
        if (all.size() > from) mine.add(java.util.Arrays.copyOfRange(all.toByteArray(), from, all.size()));
        if (ended) mine.add(OVER);
        feed = mine;
        recognizer = r;
        ear = pipe[0];

        r.setRecognitionListener(new RecognitionListener() {
            private boolean current() { return recognizer == r && !finished; }
            private String first(Bundle b) {
                ArrayList<String> list = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (list != null && list.size() > 1 && settled.isEmpty()) others = new ArrayList<>(list.subList(1, Math.min(5, list.size())));
                return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0).trim();
            }
            @Override public void onPartialResults(Bundle b) {
                synchronized (Live.this) { String t = first(b); if (current() && !t.isEmpty()) guess = t; }
            }
            private void settle(Bundle b) { String t = first(b); settled = join(settled, t.isEmpty() ? guess : t); guess = ""; }
            @Override public void onSegmentResults(Bundle b) { synchronized (Live.this) { if (current()) settle(b); } }
            @Override public void onEndOfSegmentedSession() { synchronized (Live.this) { if (current()) over(); } }
            @Override public void onResults(Bundle b) { synchronized (Live.this) { if (current()) { settle(b); over(); } } }
            /** It thinks it is done, usually at a pause. When the speaker is not, the rest is listened to as well. */
            private void over() {
                if (ended) { finish(); return; }
                broken = true;
                if (!words().equals(kept)) {
                    kept = words();
                    from = all.size();
                    tries = 0;
                }
                again(0);
            }
            @Override public void onError(int error) {
                synchronized (Live.this) {
                    if (!current()) return;
                    if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE || error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED) {
                        try { r.triggerModelDownload(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")); } catch (RuntimeException ignored) { /* not on this phone */ }
                        fail("offline English speech pack not installed (error " + error + ")");
                        return;
                    }
                    // Some phones turn a request away at once when the one before it is still closing.
                    boolean early = System.currentTimeMillis() - began < 900;
                    if (!words().equals(kept)) { if (ended) finish(); else over(); }
                    else if (!ended || early && kept.isEmpty()) again(120);
                    else finish();
                }
            }
            private void again(long inMs) {
                if (tries >= TRIES) { finish(); return; }
                shut();
                main.postDelayed(Live.this::listen, inMs);
            }
            @Override public void onReadyForSpeech(Bundle params) { }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rmsdB) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int eventType, Bundle params) { }
        });

        Thread writer = new Thread(() -> {
            try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                for (;;) {
                    byte[] b = mine.take();
                    if (b == OVER) break;
                    out.write(b);
                }
                out.write(new byte[RATE * 2 / 2]);         // half a second of quiet to finish the last word
            } catch (Exception ignored) {
                // The recognizer closed its end.
            }
        }, "dailyhud-live");
        writer.setDaemon(true);
        try {
            r.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                    .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE)
                    .putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
                    .putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, lean));
            writer.start();
        } catch (RuntimeException e) {
            fail("could not start the recognizer (" + e.getClass().getSimpleName() + ")");
        }
    }
}
