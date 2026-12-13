package app.onda.music;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;

/** Cola durable y acotada de acciones de Me gusta pulsadas desde la notificación. */
final class NotificationActionStore {
    private static final String PREFS = "onda-notification-actions";
    private static final String PENDING = "pending";
    private static final String NEXT_ID = "nextId";
    private static final int MAX_PENDING = 100;
    private static final Object LOCK = new Object();

    private NotificationActionStore() {}

    static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONArray list(Context context) {
        synchronized (LOCK) { return read(preferences(context)); }
    }

    static long enqueueLike(Context context, JSONObject track, boolean liked) throws JSONException, IOException {
        if (track == null || track.optString("key").isEmpty() || track.toString().length() > 8_000) {
            throw new IllegalArgumentException("Canción inválida para Me gusta.");
        }
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray pending = read(preferences);
            JSONArray retained = new JSONArray();
            String trackKey = track.optString("key");
            // Para la misma canción basta aplicar el último estado deseado.
            for (int i = 0; i < pending.length(); i++) {
                JSONObject previous = pending.optJSONObject(i);
                JSONObject previousTrack = previous == null ? null : previous.optJSONObject("track");
                if (previousTrack == null || !trackKey.equals(previousTrack.optString("key"))) retained.put(previous);
            }
            JSONArray next = new JSONArray();
            int start = Math.max(0, retained.length() - MAX_PENDING + 1);
            for (int i = start; i < retained.length(); i++) next.put(retained.get(i));
            long id = preferences.getLong(NEXT_ID, 0L) + 1L;
            next.put(new JSONObject().put("id", id).put("action", "like")
                    .put("track", new JSONObject(track.toString())).put("liked", liked));
            if (!preferences.edit().putLong(NEXT_ID, id).putString(PENDING, next.toString()).commit()) {
                throw new IOException("No se pudo guardar la acción de Me gusta.");
            }
            return id;
        }
    }

    static void acknowledge(Context context, long id) throws IOException {
        if (id <= 0) return;
        synchronized (LOCK) {
            SharedPreferences preferences = preferences(context);
            JSONArray pending = read(preferences);
            JSONArray next = new JSONArray();
            for (int i = 0; i < pending.length(); i++) {
                JSONObject action = pending.optJSONObject(i);
                if (action != null && action.optLong("id") != id) next.put(action);
            }
            if (next.length() != pending.length() && !preferences.edit().putString(PENDING, next.toString()).commit()) {
                throw new IOException("No se pudo confirmar la acción de Me gusta.");
            }
        }
    }

    private static JSONArray read(SharedPreferences preferences) {
        try { return new JSONArray(preferences.getString(PENDING, "[]")); }
        catch (JSONException ignored) { return new JSONArray(); }
    }
}
