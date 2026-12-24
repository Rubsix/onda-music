package app.onda.music;

/**
 * Reglas de los gestos (sin Android, para poder probarlas):
 *  - ShakeBurst cuenta los golpes de una sacudida: 2 = siguiente, 3 o más = anterior.
 *  - WaveDetector reconoce pasar la mano dos veces sobre el sensor de proximidad.
 */
final class GestureRules {
    private GestureRules() {}

    static final class ShakeBurst {
        static final long SAME_HIT_MS = 120;
        static final long GAP_MS = 650;
        private long last;
        private int count;

        /** Un pico de aceleración. Devuelve false si es el mismo golpe que el anterior. */
        boolean spike(long now) {
            if (count > 0 && now - last < SAME_HIT_MS) return false;
            if (count > 0 && now - last > GAP_MS) count = 0;
            count++;
            last = now;
            return true;
        }

        /** Cuando la sacudida terminó, devuelve cuántos golpes tuvo (y empieza de cero); si no, 0. */
        int settle(long now) {
            if (count == 0 || now - last <= GAP_MS) return 0;
            int done = count;
            count = 0;
            return done;
        }
    }

    static final class WaveDetector {
        /** Una pasada de la mano tapa el sensor menos de esto (en el bolsillo queda tapado). */
        static final long PASS_MAX_MS = 900;
        static final long PAIR_MS = 2_000;
        private long nearSince = -1, lastPass = -1;

        /** Cambio del sensor. Devuelve true al completar dos pasadas seguidas. */
        boolean proximity(boolean near, long now) {
            if (near) {
                if (nearSince < 0) nearSince = now;
                return false;
            }
            if (nearSince < 0) return false;
            long covered = now - nearSince;
            nearSince = -1;
            if (covered > PASS_MAX_MS) { lastPass = -1; return false; }
            if (lastPass >= 0 && now - lastPass <= PAIR_MS) { lastPass = -1; return true; }
            lastPass = now;
            return false;
        }
    }
}
