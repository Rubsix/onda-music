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
        Throwable cause = error;
        while (cause != null) {
            if (cause instanceof AudioFailure) return (AudioFailure) cause;
            if (cause instanceof SocketTimeoutException) return new AudioFailure(stage, "AUDIO_TIMEOUT", "La fuente de audio tardó demasiado. Prueba otra red y reintenta.");
            if (cause instanceof UnknownHostException) return new AudioFailure(stage, "AUDIO_DNS", "No se pudo localizar la fuente de audio. Comprueba internet y el DNS.");
            String type = cause.getClass().getSimpleName();
            if (type.contains("ReCaptcha") || type.contains("Bot")) return new AudioFailure(stage, "AUDIO_PROVIDER_BLOCKED", "YouTube rechazó las peticiones de esta red. Prueba otra red; cambiar Spotify no lo resuelve.");
            if (type.contains("AgeRestricted") || type.contains("PaidContent") || type.contains("ContentNotAvailable")) return new AudioFailure(stage, "AUDIO_UNAVAILABLE", "Esta fuente no ofrece un audio público reproducible para la canción.");
            cause = cause.getCause();
        }
        return stage.equals("download") ? new AudioFailure(stage, "AUDIO_DOWNLOAD", "La descarga se interrumpió. Revisa la red y el almacenamiento.") : new AudioFailure(stage, "AUDIO_EXTRACTION", "No se pudo obtener audio de esta fuente. Reintenta o prueba otra canción.");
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
