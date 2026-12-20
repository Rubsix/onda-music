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
        // Solo un fallo NUEVO se engancha al error original. Si el AudioFailure ya venía dentro de
        // la cadena (p. ej. Media3 lo envuelve), engancharle el envoltorio como causa cerraba un
        // círculo A → B → A, y quien recorría las causas (onPlayerError) giraba para siempre en el
        // hilo principal: la app se congelaba («no responde») con cada canción bloqueada.
        if (error != null && mapped.getCause() == null && !inChain(error, mapped)) {
            try { mapped.initCause(error); } catch (IllegalStateException | IllegalArgumentException ignored) { }
        }
        return mapped;
    }
    /** Máximo de eslabones que se recorren: protege de cadenas circulares o absurdamente largas. */
    static final int MAX_CHAIN = 32;
    /** La cadena de causas, sin repetir eslabones y con tope: recorrerla siempre termina. */
    static java.util.List<Throwable> chain(Throwable error) {
        java.util.List<Throwable> out = new java.util.ArrayList<>();
        java.util.Set<Throwable> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        for (Throwable cause = error; cause != null && out.size() < MAX_CHAIN && seen.add(cause); cause = cause.getCause()) out.add(cause);
        return out;
    }
    private static boolean inChain(Throwable error, Throwable target) {
        for (Throwable cause : chain(error)) if (cause == target) return true;
        return false;
    }
    private static AudioFailure map(Throwable error, String stage) {
        for (Throwable cause : chain(error)) {
            if (cause instanceof AudioFailure) return (AudioFailure) cause;
            if (cause instanceof SocketTimeoutException) return new AudioFailure(stage, "AUDIO_TIMEOUT", "La fuente de audio tardó demasiado. Prueba otra red y reintenta.");
            if (cause instanceof UnknownHostException) return new AudioFailure(stage, "AUDIO_DNS", "No se pudo localizar la fuente de audio. Comprueba internet y el DNS.");
            String type = cause.getClass().getSimpleName();
            // NewPipe solo reconoce estos avisos en inglés y la app los pide en español: se lee el texto.
            String notice = cause.getMessage() != null && cause.getMessage().contains("LOGIN_REQUIRED") ? cause.getMessage() : "";
            if (type.contains("AgeRestricted") || isAgeCheck(notice)) return ageRestricted(stage);
            if (type.contains("ReCaptcha") || type.contains("Bot") || isBotCheck(notice)) return providerBlocked(stage);
            if (type.contains("PaidContent") || type.contains("ContentNotAvailable")) return new AudioFailure(stage, "AUDIO_UNAVAILABLE", "Esta fuente no ofrece un audio público reproducible para la canción.");
        }
        return stage.equals("download") ? new AudioFailure(stage, "AUDIO_DOWNLOAD", "La descarga se interrumpió. Revisa la red y el almacenamiento.") : new AudioFailure(stage, "AUDIO_EXTRACTION", "No se pudo obtener audio de esta fuente. Reintenta o prueba otra canción.");
    }
    static AudioFailure providerBlocked(String stage) {
        return new AudioFailure(stage, "AUDIO_PROVIDER_BLOCKED", "YouTube está bloqueando esta red por un rato. Lo guardado en el teléfono sí suena.");
    }
    private static final java.util.regex.Pattern BOT_CHECK = java.util.regex.Pattern.compile("\\bbot\\b", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern AGE_CHECK = java.util.regex.Pattern.compile("\\b(edad|age|inadecuado|inappropriate)\\b", java.util.regex.Pattern.CASE_INSENSITIVE);
    /**
     * YouTube responde LOGIN_REQUIRED por dos motivos distintos: «confirma que no eres un bot» (rechaza
     * la red) y «confirma tu edad» (solo ese video). Confundirlos hacía que una canción con restricción
     * de edad se anunciara como bloqueo de toda la red y frenara las precargas 15 min.
     */
    static boolean isBotCheck(String reason) { return reason != null && BOT_CHECK.matcher(reason).find(); }
    static boolean isAgeCheck(String reason) { return reason != null && AGE_CHECK.matcher(reason).find(); }
    static AudioFailure ageRestricted(String stage) {
        return new AudioFailure(stage, "AUDIO_AGE_RESTRICTED", "YouTube pide confirmar la edad para esta canción y no se puede reproducir aquí.");
    }
    /** Límite de ese video, no de la red: otra ruta o un reintento reciben la misma respuesta. */
    static boolean isAgeRestricted(Throwable error) {
        for (Throwable cause : chain(error))
            if (cause instanceof AudioFailure && "AUDIO_AGE_RESTRICTED".equals(((AudioFailure) cause).code)) return true;
        return false;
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
            case "AUDIO_NOT_FOUND": case "AUDIO_AGE_RESTRICTED": return 4;
            case "AUDIO_RATE_LIMIT": return 3;
            case "AUDIO_TIMEOUT": case "AUDIO_DNS": return 2;
            case "AUDIO_UNAVAILABLE": return 1;
            default: return 0;
        }
    }
    /** ¿La canción no está en YouTube? (búsqueda sin coincidencias, aunque Media3 lo envuelva). */
    static boolean isNotFound(Throwable error) {
        for (Throwable cause : chain(error))
            if (cause instanceof AudioFailure && "AUDIO_NOT_FOUND".equals(((AudioFailure) cause).code)) return true;
        return false;
    }
    static AudioFailure http(int status, String stage) {
        if (status == 403 || status == 410) return new AudioFailure(stage, "AUDIO_HTTP_" + status, "La fuente rechazó el enlace de audio. Se necesita un enlace nuevo generado desde el teléfono.", status);
        if (status == 429) return new AudioFailure(stage, "AUDIO_RATE_LIMIT", "La fuente está limitando las peticiones. Espera antes de reintentar.", status);
        return new AudioFailure(stage, "AUDIO_HTTP_" + status, "La fuente no respondió con audio (" + status + ").", status);
    }
}
