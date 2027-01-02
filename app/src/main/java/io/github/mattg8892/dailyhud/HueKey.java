package io.github.mattg8892.dailyhud;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The key the user's own Hue Bridge gave this app, when its button was pressed. It is stored encrypted; the key that unlocks it lives in Android's
 * Keystore and cannot be taken off this phone. It is never logged and never sent to the glasses app.
 */
final class HueKey {

    private static final String ALIAS = "dailyhud-hue-key";
    private static final String PREFS = "hue-key";
    private static String cached;

    private HueKey() {}

    static boolean isSet(Context context) { return !get(context).isEmpty(); }

    /** The key, or "" when none is saved or it can no longer be unlocked. */
    static synchronized String get(Context context) {
        if (cached != null) return cached;
        SharedPreferences prefs = prefs(context);
        String iv = prefs.getString("iv", null);
        String data = prefs.getString("data", null);
        if (iv == null || data == null) return cached = "";
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            return cached = new String(cipher.doFinal(Base64.decode(data, Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";                                  // not remembered: the Keystore may only be busy
        }
    }

    static synchronized boolean save(Context context, String key) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secret());
            byte[] data = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
            boolean ok = prefs(context).edit()
                    .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                    .putString("data", Base64.encodeToString(data, Base64.NO_WRAP)).commit();
            if (ok) cached = key;
            return ok;
        } catch (Exception e) {
            return false;
        }
    }

    static synchronized void remove(Context context) {
        prefs(context).edit().clear().commit();
        cached = "";
        try {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            store.deleteEntry(ALIAS);
        } catch (Exception ignored) {
            // The encrypted copy is gone, so what is left unlocks nothing.
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey secret() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey have = (SecretKey) store.getKey(ALIAS, null);
        if (have != null) return have;
        KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        maker.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return maker.generateKey();
    }
}
