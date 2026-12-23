package app.onda.music;

/**
 * Reglas de sincronización del invitado de un Jam (sin dependencias de Android).
 * Igual que src/lib/jam-playback-sync.ts: reloj ajustado al del servidor, posición
 * proyectada y corrección sin saltos para las diferencias pequeñas.
 */
final class JamSync {
    static final long DRIFT_MS = 1_000L, SEEK_COOLDOWN_MS = 6_000L;
    static final long NUDGE_DEADBAND_MS = 60L;
    static final double NUDGE_MAX = 0.04;
    private static final double NUDGE_FULL_MS = 3_000 * NUDGE_MAX;
    static final int LATENCY_MIN_MS = -500, LATENCY_MAX_MS = 500;
    /** Resultado de plan(): saltar en lugar de cambiar la velocidad. */
    static final double SEEK = -1;

    private JamSync() {}

    /**
     * Igual que shouldHardSyncJamPosition (web): solo con el audio listo (mientras
     * carga la posición no avanza y corregir causaba un bucle de recargas), con
     * deriva real y una pausa entre saltos.
     */
    static boolean shouldCorrectPosition(long localMs, long hostMs, boolean ready, long lastSeekAt, long now) {
        if (!ready) return false;
        if (Math.abs(hostMs - localMs) <= DRIFT_MS) return false;
        return lastSeekAt <= 0 || now - lastSeekAt >= SEEK_COOLDOWN_MS;
    }

    /** Velocidad con la que alcanzar al anfitrión (1 = nada que hacer), o SEEK. */
    static double plan(long localMs, long targetMs, boolean ready, boolean paused, long lastSeekAt, long now) {
        if (!ready || paused) return 1;
        long drift = targetMs - localMs;
        if (Math.abs(drift) > DRIFT_MS) {
            if (shouldCorrectPosition(localMs, targetMs, true, lastSeekAt, now)) return SEEK;
            return 1 + Math.signum(drift) * NUDGE_MAX;
        }
        if (Math.abs(drift) <= NUDGE_DEADBAND_MS) return 1;
        double delta = Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, (drift / NUDGE_FULL_MS) * NUDGE_MAX));
        return Math.round((1 + delta) * 1000) / 1000.0;
    }

    /** Dónde debe sonar ahora la canción del anfitrión. */
    static long targetPosition(long positionMs, long positionAt, boolean paused, long serverNow, int latencyMs, long durationMs) {
        long base = Math.max(0, positionMs);
        if (paused) return base;
        long at = positionAt > 0 ? positionAt : serverNow;
        long target = Math.max(0, base + Math.max(0, serverNow - at) + latencyMs);
        return durationMs > 0 ? Math.min(target, Math.max(0, durationMs - 250)) : target;
    }

    static int clampLatency(int ms) { return Math.max(LATENCY_MIN_MS, Math.min(LATENCY_MAX_MS, ms)); }

    /** Diferencia entre el reloj del teléfono y el del servidor (la muestra con el viaje más corto). */
    static final class Clock {
        private static final int SAMPLES = 8;
        private final long[] offsets = new long[SAMPLES], rtts = new long[SAMPLES];
        private int count, next;

        synchronized void add(long sentAt, long receivedAt, long serverTime) {
            long rtt = receivedAt - sentAt;
            if (serverTime <= 0 || rtt < 0 || rtt > 10_000) return;
            offsets[next] = serverTime - (sentAt + rtt / 2);
            rtts[next] = rtt;
            next = (next + 1) % SAMPLES;
            count = Math.min(SAMPLES, count + 1);
        }
        synchronized boolean ready() { return count > 0; }
        synchronized long offset() {
            int best = -1;
            for (int i = 0; i < count; i++) if (best < 0 || rtts[i] < rtts[best]) best = i;
            return best < 0 ? 0 : offsets[best];
        }
        synchronized void reset() { count = 0; next = 0; }
    }
}
