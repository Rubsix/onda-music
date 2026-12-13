package app.onda.music;

/** Reglas de sincronización del invitado de un Jam (sin dependencias de Android). */
final class JamSync {
    static final long DRIFT_MS = 1_500L, SEEK_COOLDOWN_MS = 6_000L;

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
}
