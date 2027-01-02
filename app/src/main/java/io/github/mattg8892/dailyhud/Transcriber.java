package io.github.mattg8892.dailyhud;

import android.Manifest;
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
import java.util.TreeMap;

/**
 * Turns a recording made on the glasses into text, using the speech recognizer built into the phone.
 *
 * The glasses app records the raw microphone stream (which arrives nearly whole, unlike the
 * glasses' own speech service, which gives up at every tiny break) and hands it over in pieces.
 * Here the pieces are joined and played into Android's recognizer as if they were a microphone.
 * The recording is held in memory only, and dropped as soon as it has been transcribed.
 */
final class Transcriber {

    private static final int RATE = 16000;
    private static final long TIMEOUT_MS = 12000;             // per attempt
    private static final int MAX_BYTES = RATE * 2 * 320;      // a little over five minutes

    private static String id = "";
    private static final TreeMap<Integer, byte[]> parts = new TreeMap<>();
    private static int size;
    private static String state = "idle";                     // idle, receiving, working, done, error
    private static String text = "";
    private static String detail = "";
    private static String lastSummary = "No recording transcribed yet.";
    private static int run;

    private Transcriber() {}

    static boolean allowed(Context c) { return PhoneInfo.has(c, Manifest.permission.RECORD_AUDIO); }

    static synchronized String summary() { return lastSummary; }

    /** One piece of the recording. A new id starts a new recording. */
    static synchronized String add(String recording, int seq, String base64) {
        if (recording.isEmpty()) return "No recording id";
        if (!recording.equals(id)) {
            id = recording;
            parts.clear();
            size = 0;
            state = "receiving";
            text = "";
            detail = "";
            run++;
        }
        byte[] data;
        try {
            data = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return "Bad audio data";
        }
        if (size + data.length > MAX_BYTES) return "Recording too long";
        if (parts.put(seq, data) == null) size += data.length;
        return null;
    }

    static synchronized JSONObject snapshot(String recording) throws Exception {
        boolean mine = recording.equals(id);
        return new JSONObject().put("ok", true)
                .put("state", mine ? state : "idle")
                .put("answer", mine ? text : "")
                .put("detail", mine ? detail : "");
    }

    /** Starts transcribing the recording. The result is read with snapshot(). */
    static synchronized String start(Context context, String recording, int expectedParts, boolean local, String expect) {
        jobLocal = local;
        jobExpect = expect.length() > 60 ? "" : expect.trim();
        if (!recording.equals(id)) return "The phone app does not have that recording.";
        if (parts.size() < expectedParts) return "Only " + parts.size() + " of " + expectedParts + " pieces arrived.";
        final Context app = context.getApplicationContext();
        if (!allowed(app)) {
            return fail("Open DailyHUD on the phone and tap \"Allow microphone\". Android needs it to transcribe a recording.");
        }
        if (!SpeechRecognizer.isRecognitionAvailable(app)) return fail("This phone has no speech recognizer turned on.");
        if (Build.VERSION.SDK_INT < 33) return fail("This needs Android 13 or newer.");
        ByteArrayOutputStream all = new ByteArrayOutputStream(size);
        for (byte[] p : parts.values()) all.write(p, 0, p.length);
        final byte[] whole = all.toByteArray();
        parts.clear();
        size = 0;
        if (whole.length < RATE / 2) return fail("The recording was too short.");
        // The recording is cut at every pause and each stretch of speech is transcribed by itself (see split).
        final java.util.List<byte[]> pieces = jobLocal ? java.util.Collections.singletonList(whole) : split(whole);
        long kept = 0;
        for (byte[] p : pieces) kept += p.length;
        state = "working";
        text = "";
        detail = "";
        final int my = ++run;
        jobApp = app;
        jobParts = pieces;
        jobAt = 0;
        jobText = new StringBuilder();
        jobNote = new StringBuilder(String.format(java.util.Locale.US, "%.1f s recorded, %.1f s of speech in %d part(s)",
                whole.length / (RATE * 2.0), kept / (RATE * 2.0), pieces.size()));
        new Handler(Looper.getMainLooper()).post(() -> recognize(app, my, pieces.get(0), 0, ""));
        return null;
    }

    // Voice control listens all the time, so what it hears is only ever turned into words on this phone:
    // no other recognizer is tried, nothing goes to Claude for tidying, and no record is kept.
    private static boolean jobLocal;
    private static String jobExpect = "";                      // the wake words, so the recognizer leans towards them
    private static synchronized ArrayList<String> expected() { return expecting(jobExpect); }
    static ArrayList<String> expecting(String wake) {
        ArrayList<String> all = new ArrayList<>(EXPECTED);
        if (!wake.isEmpty() && wake.length() <= 60) { all.remove("Hey Claude"); all.add(0, wake); }
        return all;
    }
    private static final int LOCAL_WAYS = 2;
    private static final ArrayList<String> EXPECTED = new ArrayList<>(java.util.Arrays.asList("Hey Claude", "Claude", "texts", "tasks", "today", "tomorrow", "people",
            "reply", "ignore", "send it", "confirm", "cancel", "next", "go back", "close", "read on", "dashboard"));
    private static synchronized boolean local() { return jobLocal; }

    // The recording being transcribed, one stretch of speech at a time.
    private static Context jobApp;
    private static java.util.List<byte[]> jobParts = new ArrayList<>();
    private static int jobAt;
    private static StringBuilder jobText = new StringBuilder();
    private static StringBuilder jobNote = new StringBuilder();

    /**
     * Cuts a recording into its stretches of speech.
     *
     * The phone's recognizer handles one unbroken run of speech well, but once the speaker pauses it
     * stops and whatever comes after is lost. So the recording is cut at each pause (about a third
     * of a second or longer) and every stretch is given to the recognizer as a recording of its own;
     * the words are joined afterwards. A stretch shorter than a second and a half is joined to its
     * neighbour with the pause between them closed up, because very short clips are recognized
     * poorly. No speech is removed, only silence.
     */
    static java.util.List<byte[]> split(byte[] pcm) {
        final int frame = RATE / 50 * 2;                     // 20 ms of 16-bit samples
        final int pause = 15;                                // this many quiet frames in a row is a pause
        final int edge = 12;                                 // quiet kept before and after each part
        final int join = 5;                                  // quiet kept each side where two stretches are joined
        final int least = 75;                                // a part should hold at least this much speech
        final int most = 10;                                 // and there should not be more parts than this
        java.util.List<byte[]> out = new ArrayList<>();
        int frames = pcm.length / frame;
        double[] level = new double[Math.max(frames, 0)];
        double floor = Double.MAX_VALUE;
        for (int f = 0; f < frames; f++) {
            double sum = 0;
            for (int i = f * frame; i + 1 < (f + 1) * frame; i += 2) {
                int v = (short) ((pcm[i] & 0xff) | (pcm[i + 1] << 8));
                sum += (double) v * v;
            }
            level[f] = Math.sqrt(sum / (frame / 2));
            if (level[f] > 1 && level[f] < floor) floor = level[f];   // ignore the filled-in breaks (pure zero)
        }
        double loud = floor == Double.MAX_VALUE ? Double.MAX_VALUE : Math.max(floor * 3, 260);
        // The stretches of speech: first and last loud frame of each, pauses between them.
        java.util.List<int[]> spans = new ArrayList<>();
        int start = -1;
        int last = -1;
        for (int f = 0; f < frames; f++) {
            if (level[f] <= loud) continue;
            if (start >= 0 && f - last > pause) { spans.add(new int[] {start, last}); start = -1; }
            if (start < 0) start = f;
            last = f;
        }
        if (start >= 0) spans.add(new int[] {start, last});
        if (spans.isEmpty()) { out.add(pcm); return out; }   // nothing stood out: leave it alone
        // Each part is a list of stretches. Short parts are joined to a neighbour.
        java.util.List<java.util.List<int[]>> groups = new ArrayList<>();
        for (int[] s : spans) { java.util.List<int[]> g = new ArrayList<>(); g.add(s); groups.add(g); }
        while (groups.size() > 1) {
            int pick = -1;
            int shortest = Integer.MAX_VALUE;
            for (int g = 0; g < groups.size(); g++) {
                int n = speech(groups.get(g));
                if (n < shortest) { shortest = n; pick = g; }
            }
            if (shortest >= least && groups.size() <= most) break;
            int to = pick == 0 ? 1 : pick == groups.size() - 1 ? pick - 1
                    : speech(groups.get(pick - 1)) <= speech(groups.get(pick + 1)) ? pick - 1 : pick + 1;
            int a = Math.min(pick, to);
            groups.get(a).addAll(groups.get(a + 1));
            groups.remove(a + 1);
        }
        for (java.util.List<int[]> g : groups) {
            ByteArrayOutputStream part = new ByteArrayOutputStream();
            for (int i = 0; i < g.size(); i++) {
                int from = Math.max(0, g.get(i)[0] - (i == 0 ? edge : join));
                int to = Math.min(frames - 1, g.get(i)[1] + (i == g.size() - 1 ? edge : join));
                part.write(pcm, from * frame, (to - from + 1) * frame);
            }
            out.add(part.toByteArray());
        }
        return out;
    }

    private static int speech(java.util.List<int[]> group) {
        int n = 0;
        for (int[] s : group) n += s[1] - s[0] + 1;
        return n;
    }

    private static String fail(String why) {
        state = "error";
        detail = why;
        if (!jobLocal) lastSummary = "Last transcription failed: " + why;
        return null;                                           // the glasses read the reason from snapshot()
    }

    // Phones differ in which recognizer will accept a recording, so each way is tried in turn:
    // the one that runs on the phone, then the phone's default one, each with and without the
    // "keep going through pauses" setting. The first that returns words wins.
    // The first way is tried twice: some phones refuse every other request with an
    // instant "no words", as if it were still closing the session before.
    private static final boolean[][] WAYS = {{true, true}, {true, true}, {true, true}, {false, true}, {true, false}, {false, false}};

    private static void next(Context app, int my, byte[] pcm, int attempt, String trail, String why) {
        String soFar = trail + (trail.isEmpty() ? "" : " | ") + why;
        if (attempt + 1 < (local() ? LOCAL_WAYS : WAYS.length)) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> recognize(app, my, pcm, attempt + 1, soFar), 350);
        } else {
            finish(my, false, "", soFar);
        }
    }

    /** One part has been transcribed (or could not be). The next one starts, or the words are handed back. */
    private static synchronized void finish(int my, boolean ok, String result, String note) {
        if (my != run || !"working".equals(state)) return;
        final byte[] part = jobParts.get(jobAt);
        jobNote.append(String.format(java.util.Locale.US, "\npart %d of %d, %.1f s: ", jobAt + 1, jobParts.size(), part.length / (RATE * 2.0)));
        if (ok) {
            if (jobText.length() > 0) jobText.append(' ');
            jobText.append(result);
            jobNote.append('"').append(result).append("\" (").append(note).append(')');
        } else {
            jobNote.append("NO WORDS (").append(note).append(')');
        }
        jobAt++;
        if (jobAt < jobParts.size()) {
            final byte[] nextPart = jobParts.get(jobAt);
            final Context app = jobApp;
            new Handler(Looper.getMainLooper()).postDelayed(() -> recognize(app, my, nextPart, 0, ""), 350);
            return;
        }
        jobParts = new ArrayList<>();
        final String raw = jobText.toString();
        // A few words ("confirm", "yes send it") are used as they are. Anything longer is tidied by
        // Claude first: numbers as digits, punctuation, obvious mis-hearings. If that cannot be done
        // within a few seconds, the recognizer's own words are used.
        if (jobLocal || raw.trim().split("\\s+").length < 4) { deliver(my, raw, ""); return; }
        final Context app = jobApp;
        Thread t = new Thread(() -> {
            String clean = raw;
            String how;
            long began = System.currentTimeMillis();
            try {
                org.json.JSONArray names = new org.json.JSONArray();
                try { for (People.Person p : People.list(app)) names.put(p.name); } catch (Exception ignored) { /* contacts not allowed */ }
                JSONObject out = Claude.tidy(new Anthropic(ClaudeKey.get(app), 6000), raw, names);
                String got = out.optString("text", "").trim();
                if (!got.isEmpty()) clean = got;
                how = out.optBoolean("tidied", false) ? "tidied by Claude in " + (System.currentTimeMillis() - began) + " ms, from \"" + raw + "\""
                        : "left as heard" + (out.has("why") ? " (" + out.optString("why") + ")" : "");
            } catch (Exception e) {
                how = "not tidied, used as heard (" + e.getClass().getSimpleName() + ")";
            }
            deliver(my, clean, how);
        }, "dailyhud-tidy");
        t.setDaemon(true);
        t.start();
    }

    private static synchronized void deliver(int my, String words, String how) {
        if (my != run || !"working".equals(state)) return;
        boolean any = !words.trim().isEmpty();
        state = any ? "done" : "error";
        text = words;
        detail = jobNote + (how.isEmpty() ? "" : "\n" + how);
        if (jobLocal) { detail = any ? "" : jobNote.toString(); return; }
        lastSummary = (any ? "Last transcription worked: " : "Last transcription failed: ") + detail;
    }

    private static void recognize(Context app, int my, byte[] pcm, int attempt, String trail) {
        final boolean wantOnDevice = WAYS[attempt][0];
        final boolean segmented = WAYS[attempt][1];
        final Handler main = new Handler(Looper.getMainLooper());
        final long began = System.currentTimeMillis();
        final String seconds = String.format(java.util.Locale.US, "%.1f s of audio", pcm.length / (RATE * 2.0));
        final boolean[] over = {false};
        final long[] written = {0};
        final StringBuilder heard = new StringBuilder();
        final int[] pieces = {0};
        final ParcelFileDescriptor[] pipe;
        final SpeechRecognizer recognizer;
        final String which;
        try {
            pipe = ParcelFileDescriptor.createPipe();
            // The recognizer that runs on the phone itself is tried first; it needs no connection.
            if (wantOnDevice && !SpeechRecognizer.isOnDeviceRecognitionAvailable(app)) {
                pipe[0].close();
                pipe[1].close();
                next(app, my, pcm, attempt, trail, "on-device recognizer: not on this phone");
                return;
            }
            recognizer = wantOnDevice ? SpeechRecognizer.createOnDeviceSpeechRecognizer(app)
                    : SpeechRecognizer.createSpeechRecognizer(app);
            which = (wantOnDevice ? "on-device" : "default") + " recognizer" + (segmented ? ", through pauses" : ", single phrase");
        } catch (Exception e) {
            next(app, my, pcm, attempt, trail, "could not start a recognizer (" + e.getClass().getSimpleName() + ")");
            return;
        }

        // The recording is written into a pipe, and the recognizer reads the other end as its "microphone".
        final Thread writer = new Thread(() -> {
            try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                // Most of a second of silence first: a recognizer handed speech from the very first
                // sample tends to miss a short answer like "yes, send it".
                out.write(new byte[RATE * 2 * 8 / 10]);
                int at = 0;
                while (at < pcm.length) {
                    int n = Math.min(3200, pcm.length - at);
                    out.write(pcm, at, n);
                    at += n;
                    written[0] = at;
                }
                // A second of silence lets the recognizer finish the last word.
                out.write(new byte[RATE * 2]);
            } catch (Exception ignored) {
                // The recognizer closed its end: nothing more to send.
            }
        }, "dailyhud-audio");
        writer.setDaemon(true);

        final Runnable[] close = new Runnable[1];
        close[0] = () -> {
            if (over[0]) return;
            over[0] = true;
            try { recognizer.cancel(); } catch (RuntimeException ignored) { /* already stopped */ }
            try { recognizer.destroy(); } catch (RuntimeException ignored) { /* already gone */ }
            try { pipe[0].close(); } catch (Exception ignored) { /* already closed */ }
            writer.interrupt();
        };

        recognizer.setRecognitionListener(new RecognitionListener() {
            private void take(Bundle results) {
                if (results == null) return;
                ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (list == null || list.isEmpty() || list.get(0) == null) return;
                String piece = list.get(0).trim();
                if (piece.isEmpty()) return;
                if (heard.length() > 0) heard.append(' ');
                heard.append(piece);
                pieces[0]++;
            }

            private void end(String how) {
                if (over[0]) return;
                boolean readAll = written[0] >= pcm.length;
                close[0].run();
                long took = System.currentTimeMillis() - began;
                String note = which + ", " + seconds + ", " + took + " ms, " + how + ", " + pieces[0] + " piece(s), read "
                        + Math.min(written[0], pcm.length) + " of " + pcm.length + " bytes";
                if (!readAll && pcm.length > 96 * 1024) {
                    // The recognizer finished without reading the recording: it listened to the phone's
                    // own microphone instead, so whatever it heard is not what was said into the glasses.
                    next(app, my, pcm, attempt, trail, note + ", did not read the recording (" + written[0] + " of " + pcm.length + " bytes)");
                } else if (heard.length() == 0) {
                    next(app, my, pcm, attempt, trail, note + ", no words");
                } else {
                    finish(my, true, heard.toString(), (trail.isEmpty() ? "" : trail + " | ") + "WORKED: " + note);
                }
            }

            @Override public void onResults(Bundle results) { take(results); end("finished"); }
            @Override public void onSegmentResults(Bundle results) { take(results); }
            @Override public void onEndOfSegmentedSession() { end("finished (segments)"); }
            @Override public void onError(int error) {
                if (heard.length() > 0) { end("stopped with error " + error); return; }
                if (over[0]) return;
                long read = written[0];
                if (wantOnDevice && error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE && Build.VERSION.SDK_INT >= 33) {
                    // The offline English pack is missing: ask Android to fetch it, for next time.
                    try { recognizer.triggerModelDownload(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")); } catch (RuntimeException ignored) { /* not on this phone */ }
                }
                close[0].run();
                String why = error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "Android refused it microphone access (error 9)"
                        : error == SpeechRecognizer.ERROR_NO_MATCH ? "no words (error 7)"
                        : error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE || error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ? "offline English speech pack not installed (error " + error + ")"
                        : error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_SERVER || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "could not reach its server (error " + error + ")"
                        : "error " + error;
                next(app, my, pcm, attempt, trail, which + ": " + why + " after " + (System.currentTimeMillis() - began) + " ms, read " + read + " of " + pcm.length + " bytes");
            }
            @Override public void onReadyForSpeech(Bundle params) { }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rmsdB) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onPartialResults(Bundle partialResults) { }
            @Override public void onEvent(int eventType, Bundle params) { }
        });

        final Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0])
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                .putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE);
        if (local() && Build.VERSION.SDK_INT >= 33) intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, expected());
        // Keep going through pauses until the recording itself ends.
        if (segmented) intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE);
        try {
            recognizer.startListening(intent);
            writer.start();
        } catch (RuntimeException e) {
            close[0].run();
            next(app, my, pcm, attempt, trail, which + ": could not start (" + e.getClass().getSimpleName() + ")");
            return;
        }
        main.postDelayed(() -> {
            if (over[0]) return;
            boolean readAll = written[0] >= pcm.length;
            String got = heard.toString();
            close[0].run();
            if (!got.isEmpty() && readAll) finish(my, true, got, (trail.isEmpty() ? "" : trail + " | ") + "WORKED: " + which + ", " + seconds + ", stopped at the time limit");
            else next(app, my, pcm, attempt, trail, which + ": no result in " + (TIMEOUT_MS / 1000) + " s, read " + written[0] + " of " + pcm.length + " bytes");
        }, local() ? 7000 : TIMEOUT_MS);
    }
}
