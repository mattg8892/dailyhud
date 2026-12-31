package io.github.mattg8892.dailyhud;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.zip.GZIPInputStream;

/** Plain downloads for the map and the directions. Addresses can hold a key, so they never go in an error. */
final class Web {

    static final class Answer {
        final int status;
        final byte[] body;
        Answer(int status, byte[] body) { this.status = status; this.body = body; }
    }

    interface Get { Answer get(String address) throws IOException; }

    private static final int MOST = 12 * 1024 * 1024;

    private Web() {}

    static Answer get(String address) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(address).openConnection();
        try {
            c.setConnectTimeout(6000);
            c.setReadTimeout(9000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "DailyHUD (github.com/mattg8892/dailyhud)");
            int code = c.getResponseCode();
            try (InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream()) {
                return new Answer(code, plain(all(in)));
            }
        } catch (IOException e) {
            throw new IOException("no connection");
        } finally {
            c.disconnect();
        }
    }

    /** Map tiles are stored zipped, and arrive that way even when nobody asked for it. */
    private static byte[] plain(byte[] b) throws IOException {
        if (b.length < 2 || (b[0] & 255) != 0x1f || (b[1] & 255) != 0x8b) return b;
        return all(new GZIPInputStream(new ByteArrayInputStream(b)));
    }

    private static byte[] all(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in == null) return new byte[0];
        byte[] chunk = new byte[16384];
        int n;
        while ((n = in.read(chunk)) > 0) {
            out.write(chunk, 0, n);
            if (out.size() > MOST) throw new IOException("too big");
        }
        return out.toByteArray();
    }
}
