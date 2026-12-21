package app.onda.music;

import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;

/**
 * Media3 reintenta por su cuenta cada fallo de carga (3 veces más, esperando 1, 2 y 3 s) y después
 * el servicio prueba otra vez desde cero. Para fallos que no cambian en segundos —YouTube rechazando
 * la red, una canción que no está en YouTube o una con restricción de edad— eso eran ~40 s de silencio y ~56 peticiones a
 * YouTube antes del aviso. Esos fallos se informan al primer intento; el resto sigue igual.
 */
@UnstableApi
final class DefinitiveFailurePolicy extends DefaultLoadErrorHandlingPolicy {
    @Override public long getRetryDelayMsFor(LoadErrorInfo info) {
        if (isDefinitive(info.exception)) return C.TIME_UNSET;
        return super.getRetryDelayMsFor(info);
    }

    static boolean isDefinitive(Throwable error) {
        return SongResolver.isProviderBlocked(error) || AudioFailure.isNotFound(error) || AudioFailure.isAgeRestricted(error);
    }
}
