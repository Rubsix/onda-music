package app.onda.music;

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

/** AES-GCM, clave no exportable en Android Keystore. No logs, backups ni texto plano. */
// Confirmar durabilidad antes de declarar login/logout; el plugin llama siempre desde su executor IO.
@android.annotation.SuppressLint("ApplySharedPref")
final class SecureSessionStore {
    private static final String ALIAS = "onda.spotify.session";
    private final SharedPreferences prefs;
    SecureSessionStore(Context context) { prefs = context.getSharedPreferences("onda-secure", Context.MODE_PRIVATE); }
    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private void clearKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null); store.deleteEntry(ALIAS);
    }
    synchronized String get(String backend) {
        String encoded = prefs.getString("value", null);
        if (encoded == null) return null;
        try {
            String[] parts = encoded.split(":", 2);
            if (parts.length != 2) throw new IllegalStateException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            cipher.updateAAD(SongResolver.validateBackend(backend).getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            // Keystore invalidado/datos restaurados: pedir login, nunca devolver credenciales corruptas.
            try { clearKey(); } catch (Exception unavailable) { /* AAD sigue impidiendo otro origen */ }
            prefs.edit().remove("value").commit();
            return null;
        }
    }
    synchronized void set(String value, String backend) throws Exception {
        if (value == null) {
            // Invalidar primero la clave: aunque falle el disco, no recuperar el ciphertext viejo.
            clearKey();
            if (!prefs.edit().remove("value").commit()) throw new IllegalStateException("Secure storage unavailable");
            return;
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(SongResolver.validateBackend(backend).getBytes(StandardCharsets.UTF_8));
        String encoded = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" +
                Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        if (!prefs.edit().putString("value", encoded).commit()) throw new IllegalStateException("Secure storage unavailable");
    }
}
