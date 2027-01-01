package io.github.mattg8892.dailyhud;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * The connection to Anthropic, with the user's own key. Requests go straight from this phone to
 * api.anthropic.com; there is no server in between. The key is never logged or put in an error.
 */
final class Anthropic implements Claude.Api {

    private static final String BASE = "https://api.anthropic.com/v1/";
    private final String key;
    private final int readTimeoutMs;

    Anthropic(String key, int readTimeoutMs) {
        this.key = key == null ? "" : key;
        this.readTimeoutMs = readTimeoutMs;
    }

    @Override public boolean ready() { return !key.isEmpty(); }

    @Override public Claude.Answer send(JSONObject request) throws Exception {
        return exchange("messages", request.toString(), null);
    }

    /** The same, with the words passed on while they are still being written. */
    @Override public Claude.Answer send(JSONObject request, Claude.Partial partial) throws Exception {
        return exchange("messages", new JSONObject(request.toString()).put("stream", true).toString(), partial);
    }

    /** Asks whether the key is accepted, without using any tokens. Returns the status code. */
    int check() throws Exception {
        return exchange("models?limit=1", null, null).status;
    }

    private static volatile long usedAt;

    /**
     * Someone is about to ask something: the connection is opened now, while they are still talking, so the
     * question does not have to wait for it. This uses no tokens, and does nothing when one was just used.
     */
    static void warm(String key) {
        long now = System.currentTimeMillis();
        if (key.isEmpty() || now - usedAt < 40_000) return;
        usedAt = now;
        Thread t = new Thread(() -> {
            try { new Anthropic(key, 8000).check(); } catch (Exception ignored) { /* the question itself will say what is wrong */ }
        }, "dailyhud-warm");
        t.setDaemon(true);
        t.start();
    }

    private Claude.Answer exchange(String path, String body, Claude.Partial partial) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
        boolean clean = false;
        try {
            c.setConnectTimeout(8000);
            c.setReadTimeout(readTimeoutMs);
            c.setInstanceFollowRedirects(false);          // the key goes to this one address and nowhere else
            c.setRequestProperty("x-api-key", key);
            c.setRequestProperty("anthropic-version", "2023-06-01");
            if (body != null) {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
            }
            int code = c.getResponseCode();
            try (InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream()) {
                Claude.Answer out;
                if (partial != null && code == 200) {
                    out = Stream.read(new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8)), partial);
                } else {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] chunk = new byte[4096];
                        int n;
                        while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
                    }
                    JSONObject o;
                    try { o = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8)); }
                    catch (Exception e) { o = new JSONObject(); }
                    out = new Claude.Answer(code, o);
                }
                clean = code < 400;
                usedAt = System.currentTimeMillis();
                return out;
            }
        } finally {
            // Left open after a good answer: setting up a new one costs a few tenths of a second each time.
            if (!clean) c.disconnect();
        }
    }
}
