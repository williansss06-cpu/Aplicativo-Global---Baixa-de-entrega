package br.com.globaldriver.background;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Stores non-secret session metadata separately from the Keystore-encrypted tracking token. */
final class LocationState {
    private static final String PREFS = "global_driver_background_state";
    private static final String CONFIG = "session_config";
    private static final String TOKEN_CIPHERTEXT = "tracking_token_ciphertext";
    private static final String KEY_ALIAS = "global_driver_location_tracking_token_v1";
    private final SharedPreferences preferences;

    LocationState(Context context) {
        preferences = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    synchronized void save(JSONObject config, String token) throws Exception {
        String encryptedToken = encrypt(token);
        preferences.edit().putString(CONFIG, config.toString())
                .putString(TOKEN_CIPHERTEXT, encryptedToken).putBoolean("active", true)
                .putBoolean("stop_requested_by_server", false).apply();
    }

    synchronized JSONObject config() {
        String raw = preferences.getString(CONFIG, null);
        if (raw == null) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (JSONException ignored) {
            return new JSONObject();
        }
    }

    synchronized String token() throws Exception {
        String ciphertext = preferences.getString(TOKEN_CIPHERTEXT, null);
        if (ciphertext == null) return null;
        byte[] combined = Base64.decode(ciphertext, Base64.NO_WRAP);
        if (combined.length < 13) throw new IllegalStateException("Token criptografado inválido");
        ByteBuffer buffer = ByteBuffer.wrap(combined);
        byte[] iv = new byte[12];
        buffer.get(iv);
        byte[] encrypted = new byte[buffer.remaining()];
        buffer.get(encrypted);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    synchronized void updateManifests(JSONArray manifestIds) {
        JSONObject current = config();
        try {
            current.put("manifestIds", manifestIds == null ? new JSONArray() : manifestIds);
            preferences.edit().putString(CONFIG, current.toString()).apply();
        } catch (JSONException ignored) {
            // A malformed config is repaired by a subsequent start().
        }
    }

    synchronized boolean isActive() {
        return preferences.getBoolean("active", false);
    }

    synchronized void setActive(boolean active) {
        preferences.edit().putBoolean("active", active).apply();
    }

    synchronized boolean isStopRequestedByServer() {
        return preferences.getBoolean("stop_requested_by_server", false);
    }

    synchronized void setStopRequestedByServer(boolean requested) {
        preferences.edit().putBoolean("stop_requested_by_server", requested).apply();
    }

    /** Clear sensitive session material only after an explicit stop or server stop acknowledgement. */
    synchronized void clearAfterStop() {
        preferences.edit().remove(CONFIG).remove(TOKEN_CIPHERTEXT).putBoolean("active", false)
                .putBoolean("stop_requested_by_server", false).apply();
    }

    private String encrypt(String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        ByteBuffer combined = ByteBuffer.allocate(iv.length + encrypted.length);
        combined.put(iv).put(encrypted);
        return Base64.encodeToString(combined.array(), Base64.NO_WRAP);
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        android.security.keystore.KeyGenParameterSpec.Builder builder =
                new android.security.keystore.KeyGenParameterSpec.Builder(
                        KEY_ALIAS,
                        android.security.keystore.KeyProperties.PURPOSE_ENCRYPT
                                | android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setRandomizedEncryptionRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) builder.setUnlockedDeviceRequired(false);
        generator.init(builder.build());
        return generator.generateKey();
    }
}
