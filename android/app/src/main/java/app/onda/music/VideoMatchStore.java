package app.onda.music;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.util.Iterator;

/** Solo guarda id + fecha, nunca audio, URL firmada, cookie ni credencial. */
final class VideoMatchStore {
    // Una coincidencia (≈80 bytes) evita repetir la búsqueda, el paso más lento del arranque.
    // Con la búsqueda adelantada de resultados, 300 entradas echaban canciones que sí se
    // escuchan; un video casi nunca cambia, y si falla, «Reintentar» vuelve a buscar.
    static final int CAPACITY = 5000;
    static final long TTL = 180L * 24 * 3600 * 1000;
    private final SharedPreferences preferences;
    private final JSONObject values;
    VideoMatchStore(Context context) {
        preferences = context.getApplicationContext().getSharedPreferences("onda-video-matches", Context.MODE_PRIVATE);
        JSONObject parsed;
        try { parsed = new JSONObject(preferences.getString("matches", "{}")); } catch (Exception corrupt) { parsed = new JSONObject(); }
        values = parsed;
    }
    synchronized String get(String fingerprint) {
        JSONObject entry = values.optJSONObject(fingerprint);
        if (entry == null || System.currentTimeMillis() - entry.optLong("at") > TTL) return "";
        String id = entry.optString("id"); return id.matches("[A-Za-z0-9_-]{11}") ? id : "";
    }
    synchronized void put(String fingerprint, String id) {
        if (!id.matches("[A-Za-z0-9_-]{11}")) return;
        try {
            values.put(fingerprint, new JSONObject().put("id", id).put("at", System.currentTimeMillis()));
            while (values.length() > CAPACITY) {
                String oldest = null; long time = Long.MAX_VALUE;
                Iterator<String> keys = values.keys();
                while (keys.hasNext()) { String key = keys.next(); JSONObject item = values.optJSONObject(key); long at = item == null ? 0 : item.optLong("at"); if (at < time) { oldest = key; time = at; } }
                if (oldest == null) break; values.remove(oldest);
            }
            preferences.edit().putString("matches", values.toString()).apply();
        } catch (Exception unavailable) { /* optimización opcional, no impedir escuchar */ }
    }
    synchronized void forget(String fingerprint) { values.remove(fingerprint); preferences.edit().putString("matches", values.toString()).apply(); }
}
