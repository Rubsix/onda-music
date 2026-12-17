package app.onda.music;

import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

/** Diagnósticos sin URLs firmadas, cookies ni textos internos de proveedores. */
final class AudioFailure extends IOException {
    final String stage, code;
    final int httpStatus;
    AudioFailure(String stage, String code, String message) { this(stage, code, message, 0); }
    AudioFailure(String stage, String code, String message, int status) {
        super(message + " [" + code + "]"); this.stage = stage; this.code = code; this.httpStatus = status;
    }
    static AudioFailure from(Throwable error, String stage) {
        AudioFailure mapped = map(error, stage);
        if (mapped != error && mapped.getCause() == null && error != null) {
            try { mapped.initCause(error); } catch (IllegalStateException ignored) { }
        }
        return mapped;
    }
    private static AudioFailure map(Throwable error, String stage) {
        Throwable cause = error;
        while (cause != null) {
            if (cause instanceof AudioFailure) return (AudioFailure) cause;
            if (cause instanceof SocketTimeoutException) return new AudioFailure(stage, "AUDIO_TIMEOUT", "La fuente de audio tardó demasiado. Prueba otra red y reintenta.");
            if (cause instanceof UnknownHostException) return new AudioFailure(stage, "AUDIO_DNS", "No se pudo localizar la fuente de audio. Comprueba internet y el DNS.");
            String type = cause.getClass().getSimpleName();
            if (type.contains("ReCaptcha") || type.contains("Bot")) return providerBlocked(stage);
            if (type.contains("AgeRestricted") || type.contains("PaidContent") || type.contains("ContentNotAvailable")) return new AudioFailure(stage, "AUDIO_UNAVAILABLE", "Esta fuente no ofrece un audio público reproducible para la canción.");
            cause = cause.getCause();
        }
        return stage.equals("download") ? new AudioFailure(stage, "AUDIO_DOWNLOAD", "La descarga se interrumpió. Revisa la red y el almacenamiento.") : new AudioFailure(stage, "AUDIO_EXTRACTION", "No se pudo obtener audio de esta fuente. Reintenta o prueba otra canción.");
    }
    static AudioFailure providerBlocked(String stage) {
        return new AudioFailure(stage, "AUDIO_PROVIDER_BLOCKED", "YouTube está pidiendo verificar esta red y rechaza las peticiones por un rato. Prueba con datos móviles u otra Wi-Fi, o espera unos minutos; las canciones descargadas sí suenan.");
    }
    /**
     * Resumen de la cadena de causas para el registro del teléfono: tipos y mensajes, sin URLs
     * (los enlaces firmados y las direcciones no salen de la app).
     */
    static String describe(Throwable error) {
        StringBuilder out = new StringBuilder();
        java.util.Set<Throwable> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        describe(error, out, seen);
        return out.length() > 600 ? out.substring(0, 600) + "…" : out.toString();
    }
    private static void describe(Throwable error, StringBuilder out, java.util.Set<Throwable> seen) {
        for (Throwable cause = error; cause != null && seen.add(cause) && out.length() < 600; cause = cause.getCause()) {
            if (out.length() > 0) out.append(" <- ");
            out.append(cause.getClass().getSimpleName());
            String message = cause.getMessage();
            if (message != null && !message.isEmpty()) {
                message = message.replaceAll("https?://\\S+", "<url>").replaceAll("\\s+", " ");
                out.append(": ").append(message.length() > 140 ? message.substring(0, 140) + "…" : message);
            }
            for (Throwable other : cause.getSuppressed()) { out.append(" [también: "); describe(other, out, seen); out.append(']'); }
        }
    }
    /** Rutas que fallaron y con qué código (solo diagnóstico: sin URLs ni textos del proveedor). */
    String detail = "";
    AudioFailure withDetail(String value) { detail = value == null ? "" : value; return this; }
    /**
     * Cuál de varios fallos contar: el que explica la causa. Si YouTube bloqueó la red, ese es el
     * mensaje útil aunque el último respaldo haya fallado por otra razón.
     */
    static int rank(AudioFailure failure) {
        if (failure == null) return -1;
        switch (failure.code) {
            case "AUDIO_PROVIDER_BLOCKED": return 5;
            case "AUDIO_NOT_FOUND": return 4;
            case "AUDIO_RATE_LIMIT": return 3;
            case "AUDIO_TIMEOUT": case "AUDIO_DNS": return 2;
            case "AUDIO_UNAVAILABLE": return 1;
            default: return 0;
        }
    }
    /** ¿La canción no está en YouTube? (búsqueda sin coincidencias, aunque Media3 lo envuelva). */
    static boolean isNotFound(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause())
            if (cause instanceof AudioFailure && "AUDIO_NOT_FOUND".equals(((AudioFailure) cause).code)) return true;
        return false;
    }
    static AudioFailure http(int status, String stage) {
        if (status == 403 || status == 410) return new AudioFailure(stage, "AUDIO_HTTP_" + status, "La fuente rechazó el enlace de audio. Se necesita un enlace nuevo generado desde el teléfono.", status);
        if (status == 429) return new AudioFailure(stage, "AUDIO_RATE_LIMIT", "La fuente está limitando las peticiones. Espera antes de reintentar.", status);
        return new AudioFailure(stage, "AUDIO_HTTP_" + status, "La fuente no respondió con audio (" + status + ").", status);
    }
}
