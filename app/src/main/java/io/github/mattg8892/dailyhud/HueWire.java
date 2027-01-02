package io.github.mattg8892.dailyhud;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Talks to one Hue Bridge on the home network, and to nothing else.
 *
 * A bridge signs its own certificate, so there is no authority to ask about it. Instead the certificate seen when
 * the user pressed the bridge's button is remembered, and from then on only that very one is accepted: a different
 * device at the same address gets nothing, not even the key.
 */
final class HueWire {

    final String ip;
    private final String key;
    private final String pin;         // "" while pairing
    private volatile String seen = "";

    HueWire(String ip, String key, String pin) { this.ip = ip; this.key = key; this.pin = pin; }

    /** The fingerprint of the bridge that answered. */
    String seen() { return seen; }

    static final class Stranger extends IOException { Stranger() { super("another device answered"); } }

    /** Home networks only: the key never goes out to the internet. */
    static boolean homely(String ip) {
        return ip.matches("(10\\.\\d{1,3}|192\\.168|172\\.(1[6-9]|2\\d|3[01])|169\\.254)\\.\\d{1,3}\\.\\d{1,3}") || ip.equals("127.0.0.1");
    }

    private SSLSocketFactory sockets;
    /** One for all requests, so the connection is kept open between them. */
    private synchronized SSLSocketFactory sockets() throws Exception {
        if (sockets == null) {
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null, new TrustManager[] {new OnlyThisOne()}, null);
            sockets = tls.getSocketFactory();
        }
        return sockets;
    }

    /** One request. The answer is an object or a list, whichever the bridge sends. */
    Object send(String method, String path, JSONObject body, int port) throws Exception {
        if (!homely(ip)) throw new IOException("not a home address");
        HttpsURLConnection c = (HttpsURLConnection) new URL("https://" + ip + (port == 443 ? "" : ":" + port) + path).openConnection(Proxy.NO_PROXY);
        boolean clean = false;
        try {
            c.setSSLSocketFactory(sockets());
            c.setHostnameVerifier((h, s) -> true);                // the certificate itself was checked, by its fingerprint
            c.setConnectTimeout(1800);
            c.setReadTimeout(5000);
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod(method);
            if (!key.isEmpty()) c.setRequestProperty("hue-application-key", key);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream os = c.getOutputStream()) { os.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            }
            int code = c.getResponseCode();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            try (InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream()) {
                byte[] chunk = new byte[8192];
                int n;
                while (in != null && (n = in.read(chunk)) > 0) { buf.write(chunk, 0, n); if (buf.size() > 6_000_000) throw new IOException("too much"); }
            }
            if (code == 401 || code == 403) throw new SecurityException("not allowed");
            Object out = new JSONTokener(new String(buf.toByteArray(), StandardCharsets.UTF_8)).nextValue();
            clean = code < 300;
            if (code >= 400) throw new IllegalStateException(problem(out));
            return out;
        } catch (IOException e) {
            for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof CertificateException) throw new Stranger();
            throw e;
        } finally {
            if (!clean) c.disconnect();
        }
    }

    private static String problem(Object out) {
        JSONArray errors = out instanceof JSONObject ? ((JSONObject) out).optJSONArray("errors") : null;
        JSONObject first = errors == null ? null : errors.optJSONObject(0);
        return first == null ? "the bridge said no" : first.optString("description", "the bridge said no");
    }

    private final class OnlyThisOne implements X509TrustManager {
        @Override public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException { throw new CertificateException("no clients here"); }
        @Override public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
            StringBuilder sb = new StringBuilder();
            try { for (byte b : MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())) sb.append(String.format("%02x", b)); }
            catch (java.security.NoSuchAlgorithmException e) { throw new CertificateException(e); }
            if (!pin.isEmpty() && !pin.contentEquals(sb)) throw new CertificateException("another device");
            seen = sb.toString();
        }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
