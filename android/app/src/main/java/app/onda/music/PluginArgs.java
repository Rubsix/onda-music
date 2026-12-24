package app.onda.music;

/** Lectura tolerante de los números que llegan de JavaScript al plugin. */
final class PluginArgs {
    private PluginArgs() {}

    /** Acepta Integer, Long, Double o texto numérico; si no, devuelve fallback. */
    static long toLong(Object value, long fallback) {
        if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            return Double.isFinite(number) ? Math.round(number) : fallback;
        }
        if (value instanceof String) {
            try { return Math.round(Double.parseDouble(((String) value).trim())); }
            catch (NumberFormatException ignored) { return fallback; }
        }
        return fallback;
    }
}
