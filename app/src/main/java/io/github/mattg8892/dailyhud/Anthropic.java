package io.github.mattg8892.dailyhud;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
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
        return exchange("messages", request.toString());
    }

    /** Asks whether the key is accepted, without using any tokens. Returns the status code. */
    int check() throws Exception {
        return exchange("models?limit=1", null).status;
    }

    private Claude.Answer exchange(String path, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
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
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (in != null) {
                byte[] chunk = new byte[4096];
                int n;
                while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
            }
            JSONObject out;
            try { out = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8)); }
            catch (Exception e) { out = new JSONObject(); }
            return new Claude.Answer(code, out);
        } finally {
            c.disconnect();
        }
    }
}
