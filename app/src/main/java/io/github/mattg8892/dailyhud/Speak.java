package io.github.mattg8892.dailyhud;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Talking back: reads Claude's answers aloud with the phone's own voice, through Bluetooth headphones only.
 * Off until it is turned on in Setup. With no headphones connected it says nothing, so it never speaks up
 * from the phone itself.
 */
final class Speak {

    private static final int LONGEST = 700;
    private static final long MOST_MS = 90_000;
    static final String TEST = "This is DailyHUD. If you can hear this with the phone locked, talking back works.";

    /** Made on first use, so that the plain text rules below can be tested off the phone. */
    private static final class Sound {
        static final AudioAttributes HOW = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    private static TextToSpeech voice;
    private static boolean ready;
    private static String waitingText;               // said as soon as the voice has started up
    private static int run;                          // the newest thing to say; older ones are over
    private static boolean busy;
    private static AudioFocusRequest focus;
    private static String last = "";

    private Speak() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("speak", Context.MODE_PRIVATE); }

    static boolean on(Context c) { return prefs(c).getBoolean("on", false); }

    static void set(Context c, boolean on) {
        prefs(c).edit().putBoolean("on", on).apply();
        if (on) { warm(c); keepAllowed(c); } else { hush(); SpeakService.stop(c); }
    }

    /** From Android 17 on, sound from an app that is not open is silenced unless it shows a notification meanwhile. */
    static boolean needsService() { return Build.VERSION.SDK_INT >= 37; }

    /** Call while the app is on screen: that is when Android lets the notification start. */
    static void keepAllowed(Context c) { if (on(c) && needsService()) SpeakService.start(c); }

    static synchronized String last() { return last; }

    private static synchronized void note(String line) {
        last = LocalTime.now().format(DateTimeFormatter.ofPattern("h:mm a", Locale.US)) + "  " + line;
    }

    // ---- Where the sound would come out ----------------------------------------------------------

    /** The name of the Bluetooth headphones the sound goes to right now, or null when it would go anywhere else. */
    static String headphones(Context c) {
        AudioManager m = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
        String found = null;
        for (AudioDeviceInfo d : m.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (!bluetooth(d.getType()) || speaker(c, d)) continue;
            found = d.getProductName() == null || d.getProductName().length() == 0 ? "Bluetooth headphones" : d.getProductName().toString();
            // Connected is not enough: the sound may have been switched to the phone or the car.
            if (Build.VERSION.SDK_INT < 33) return found;
            for (AudioDeviceInfo to : m.getAudioDevicesForAttributes(Sound.HOW)) if (to.getId() == d.getId()) return found;
        }
        return null;
    }

    static boolean bluetooth(int type) {
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_HEARING_AID;
    }

    /** A car or a loudspeaker: everyone would hear it, the glasses' mic included. Only known with "nearby devices" allowed. */
    private static boolean speaker(Context c, AudioDeviceInfo d) {
        if (!PhoneInfo.canReadBluetooth(c)) return false;
        try {
            BluetoothAdapter a = ((BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE)).getAdapter();
            if (a == null || !BluetoothAdapter.checkBluetoothAddress(d.getAddress())) return false;
            BluetoothClass k = a.getRemoteDevice(d.getAddress()).getBluetoothClass();
            return k != null && loud(k.getDeviceClass());
        } catch (RuntimeException e) {
            return false;
        }
    }

    static boolean loud(int kind) {
        return kind == BluetoothClass.Device.AUDIO_VIDEO_CAR_AUDIO || kind == BluetoothClass.Device.AUDIO_VIDEO_LOUDSPEAKER
                || kind == BluetoothClass.Device.AUDIO_VIDEO_HIFI_AUDIO || kind == BluetoothClass.Device.AUDIO_VIDEO_PORTABLE_AUDIO
                || kind == BluetoothClass.Device.AUDIO_VIDEO_VIDEO_DISPLAY_AND_LOUDSPEAKER;
    }

    // ---- Saying it --------------------------------------------------------------------------------

    /** Starts the voice up ahead of time, so the first answer is not late. */
    static void warm(Context c) {
        if (!on(c)) return;
        final Context app = c.getApplicationContext();
        new Handler(Looper.getMainLooper()).post(() -> {
            synchronized (Speak.class) {
                if (voice != null) return;
                ready = false;
                voice = new TextToSpeech(app, status -> started(status == TextToSpeech.SUCCESS));
            }
        });
    }

    private static synchronized void started(boolean ok) {
        if (!ok || voice == null) {
            voice = null;
            note("This phone's voice did not start. Look for \"Text-to-speech\" in Android's settings.");
            over();
            return;
        }
        voice.setAudioAttributes(Sound.HOW);
        pickVoice();
        voice.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            private void end(String id, String problem) {
                synchronized (Speak.class) {
                    if (!("s" + run).equals(id)) return;
                    if (problem != null) note(problem);
                    over();
                }
            }
            @Override public void onStart(String id) { }
            @Override public void onDone(String id) { end(id, null); }
            @Override public void onStop(String id, boolean interrupted) { end(id, null); }
            @Override public void onError(String id) { end(id, "The phone's voice had a problem."); }
            @Override public void onError(String id, int code) { end(id, "The phone's voice had a problem (" + code + ")."); }
        });
        ready = true;
        if (waitingText != null) talk();
    }

    /** A voice that lives on the phone: the words of an answer have no business going to one online. */
    private static void pickVoice() {
        try {
            Voice now = voice.getVoice();
            if (now != null && !now.isNetworkConnectionRequired()) return;
            Voice best = null;
            for (Voice v : voice.getVoices()) {
                if (v.isNetworkConnectionRequired() || !v.getLocale().getLanguage().equals("en") || v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                if (best == null || v.getLocale().getCountry().equals("US") && !best.getLocale().getCountry().equals("US")) best = v;
            }
            if (best != null) voice.setVoice(best);
        } catch (RuntimeException ignored) {
            // It keeps the voice it has.
        }
    }

    /** Says this and waits until it is over, or something newer or a hush cut it off. False when nothing was said. */
    static boolean say(Context c, String text) {
        final Context app = c.getApplicationContext();
        String words = plain(text);
        if (words.isEmpty() || !on(app)) return false;
        AudioManager m = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
        String to = headphones(app);
        if (to == null) { note("Nothing said: the sound is not going to Bluetooth headphones."); return false; }
        if (m.getMode() != AudioManager.MODE_NORMAL) { note("Nothing said: a call is on."); return false; }
        if (needsService() && !SpeakService.running) { note("Not heard: Android 17 needs DailyHUD's notification. Open DailyHUD on the phone once."); return false; }
        warm(app);
        synchronized (Speak.class) {
            int mine = ++run;
            busy = true;
            waitingText = words;
            focus(m);
            note("Said through " + to + ".");
            Speak.class.notifyAll();
            if (ready) talk();
            long until = System.currentTimeMillis() + MOST_MS;
            while (busy && run == mine) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) { hush(); break; }
                try { Speak.class.wait(left); } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
            }
            if (run == mine && !busy) quiet(m);
            return true;
        }
    }

    private static void talk() {
        String id = "s" + run;
        String words = waitingText;
        waitingText = null;
        // Bluetooth headphones doze off between sounds and swallow the first moment.
        voice.playSilentUtterance(300, TextToSpeech.QUEUE_FLUSH, "quiet");
        if (voice.speak(words, TextToSpeech.QUEUE_ADD, new Bundle(), id) != TextToSpeech.SUCCESS) {
            note("The phone's voice did not take it.");
            try { voice.shutdown(); } catch (RuntimeException ignored) { /* gone already */ }
            voice = null;                              // started afresh next time
            ready = false;
            over();
        }
    }

    private static void over() {
        busy = false;
        waitingText = null;
        Speak.class.notifyAll();
    }

    /** Stops talking at once. */
    static synchronized void hush() {
        if (!busy) return;
        if (voice != null && ready) voice.stop();
        over();
    }

    /** Turns music down while talking. When Android refuses, it talks over it. */
    private static void focus(AudioManager m) {
        if (focus != null) return;
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(Sound.HOW).build();
        m.requestAudioFocus(focus);
    }

    private static void quiet(AudioManager m) {
        if (focus != null) m.abandonAudioFocusRequest(focus);
        focus = null;
    }

    /** Text as it should be spoken: no links, marks or emoji, and not endless. */
    static String plain(String text) {
        if (text == null) return "";
        String t = text.replaceAll("https?://\\S+", "").replaceAll("[*_#`>|\\[\\]]", "").replace("·", ",").replace("°F", " degrees").replace("°C", " degrees")
                .replaceAll("[\\p{So}\\p{Cs}\\p{Cn}\\x{FE0F}\\x{200D}]", "").replaceAll("\\s+", " ").trim();
        if (t.length() <= LONGEST) return t;
        int end = Math.max(t.lastIndexOf(". ", LONGEST), Math.max(t.lastIndexOf("? ", LONGEST), t.lastIndexOf("! ", LONGEST)));
        return end > LONGEST / 2 ? t.substring(0, end + 1) : t.substring(0, t.lastIndexOf(' ', LONGEST)) + ".";
    }
}
