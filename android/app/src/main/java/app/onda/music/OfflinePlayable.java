package app.onda.music;

import java.util.function.IntPredicate;
import java.util.function.IntUnaryOperator;

/** Busca en la cola la siguiente canción que suena sin pedirle nada a YouTube (descargada o entera en caché). */
final class OfflinePlayable {
    /** Cuántas canciones hacia adelante se revisan como mucho. */
    static final int SCAN_LIMIT = 400;

    private OfflinePlayable() {}

    /**
     * Primera posición después de {@code start}, siguiendo {@code next} (orden aleatorio y repetición
     * incluidos), cuya canción cumple {@code playable}; -1 si no hay o si la cola da la vuelta.
     */
    static int next(int start, IntUnaryOperator next, IntPredicate playable, int limit) {
        int index = start;
        for (int step = 0; step < limit; step++) {
            index = next.applyAsInt(index);
            if (index < 0 || index == start) return -1;
            if (playable.test(index)) return index;
        }
        return -1;
    }
}
