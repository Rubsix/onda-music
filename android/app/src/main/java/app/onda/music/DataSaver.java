package app.onda.music;

import android.content.Context;
import android.net.ConnectivityManager;

/**
 * Ahorro de datos: «off», «cellular» (solo con datos móviles / red medida) o
 * «always». Con el ahorro activo el resolvedor pide primero el stream de menor
 * bitrate; si no existe, sigue con la ruta normal.
 */
final class DataSaver {
    static final String OFF = "off";
    static final String CELLULAR = "cellular";
    static final String ALWAYS = "always";
    private static final String PREFS = "onda_data_saver";
    private static volatile String mode = null;
    private static volatile Context appContext = null;

    private DataSaver() {}

    static String normalize(String raw) {
        return CELLULAR.equals(raw) || ALWAYS.equals(raw) ? raw : OFF;
    }

    /** Pura: decide con el modo y si la red actual se cobra por uso. */
    static boolean shouldSave(String mode, boolean metered) {
        String normalized = normalize(mode);
        return ALWAYS.equals(normalized) || (CELLULAR.equals(normalized) && metered);
    }

    static void init(Context context) {
        if (context != null) appContext = context.getApplicationContext();
    }

    static void setMode(Context context, String raw) {
        init(context);
        mode = normalize(raw);
        if (appContext != null) appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("mode", mode).apply();
    }

    static boolean active() {
        Context context = appContext;
        String current = mode;
        if (current == null && context != null) {
            current = normalize(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("mode", OFF));
            mode = current;
        }
        if (current == null || OFF.equals(current)) return false;
        boolean metered = false;
        if (context != null) {
            try {
                ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                metered = manager != null && manager.isActiveNetworkMetered();
            } catch (RuntimeException ignored) { /* sin permiso o sin red: no medida */ }
        }
        return shouldSave(current, metered);
    }
}
