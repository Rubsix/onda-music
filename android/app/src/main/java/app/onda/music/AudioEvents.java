package app.onda.music;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Historial corto de rechazos de YouTube, guardado en el teléfono: el registro del sistema solo
 * dura una hora, y un bloqueo en otra red se revisa días después. Guarda la hora, el tipo de red
 * (wifi o datos) y el motivo que dio YouTube; nunca enlaces, identidades ni nombres de redes.
 */
final class AudioEvents {
    static final int MAX = 40;
    private static final String PREFS = "onda-audio-events", KEY = "events";

    /** Lo fija el servicio al arrancar; sin él (p. ej. en pruebas) no se guarda nada. */
    static volatile Context context;

    private AudioEvents() {}

    /** Anota un suceso: refused (YouTube rechazó), retried (el reintento sirvió) o blocked (red frenada). */
    static void record(String kind, String detail) {
        Context context = AudioEvents.context;
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            synchronized (AudioEvents.class) {
                JSONObject event = event(System.currentTimeMillis(), kind, network(context), detail);
                prefs.edit().putString(KEY, append(read(prefs), event, MAX).toString()).apply();
            }
        } catch (Exception ignored) { /* el historial nunca frena la música */ }
    }

    static JSONArray list(Context context) {
        return read(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE));
    }

    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).apply();
    }

    private static JSONArray read(SharedPreferences prefs) {
        try { return new JSONArray(prefs.getString(KEY, "[]")); } catch (JSONException broken) { return new JSONArray(); }
    }

    private static String network(Context context) {
        try {
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            NetworkCapabilities caps = manager == null ? null : manager.getNetworkCapabilities(manager.getActiveNetwork());
            if (caps == null) return "sin red";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) return "wifi";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) return "datos";
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return "vpn";
            return "otra";
        } catch (RuntimeException unavailable) { return "desconocida"; }
    }

    static JSONObject event(long at, String kind, String network, String detail) throws JSONException {
        return new JSONObject().put("at", at).put("kind", kind).put("network", network).put("detail", clean(detail));
    }

    /** Sin enlaces y corto: el motivo que escribe YouTube es lo único que hace falta. */
    static String clean(String detail) {
        if (detail == null) return "";
        String text = detail.replaceAll("https?://\\S+", "[enlace]").replaceAll("\\s+", " ").trim();
        return text.length() > 160 ? text.substring(0, 160) : text;
    }

    /** Añade al final y deja solo los últimos {@code max}. */
    static JSONArray append(JSONArray existing, JSONObject event, int max) throws JSONException {
        JSONArray out = new JSONArray();
        int from = Math.max(0, existing.length() + 1 - max);
        for (int i = from; i < existing.length(); i++) out.put(existing.get(i));
        out.put(event);
        return out;
    }
}
