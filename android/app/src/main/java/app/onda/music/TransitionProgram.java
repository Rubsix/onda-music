package app.onda.music;

import org.json.JSONObject;

/**
 * Programa de una transición entre dos canciones, al estilo del Mix de Spotify:
 * tres capas automatizadas sobre el progreso p (0→1) de la transición.
 *  - Volumen: suave (potencia constante), cruzado (lineal), superposición, corte al
 *    centro o fundido con hueco.
 *  - EQ: intercambio de graves al centro, corte rápido de graves o fundido de 3 bandas.
 *  - Efectos: filtro pasa-bajos de salida, pasa-altos de entrada, ambos, o eco de salida.
 * La duración se mide en compases del tempo de la canción que sale.
 *
 * Réplica exacta de src/lib/transitions.ts (transitionLanes): el editor dibuja las
 * mismas curvas que suenan aquí.
 */
final class TransitionProgram {
    static final String[] VOLUMES = {"smooth", "crossfade", "overlap", "cut", "gap"};
    static final String[] EQS = {"none", "bassSwap", "quickBassCut", "threeBand"};
    static final String[] FXS = {"none", "lowpassOut", "highpassIn", "filterSwap", "echoOut"};

    final int bars;
    final String volume, eq, fx;
    /** Punto de salida de A y de entrada de B en ms; −1 = automático (rejilla de compases). */
    final long outMs, inMs;
    final long nudgeMs;
    final boolean tempoMatch;

    TransitionProgram(int bars, String volume, String eq, String fx, long outMs, long inMs, long nudgeMs, boolean tempoMatch) {
        this.bars = bars == 2 || bars == 4 || bars == 8 || bars == 16 ? bars : 8;
        this.volume = oneOf(volume, VOLUMES, "smooth");
        this.eq = oneOf(eq, EQS, "none");
        this.fx = oneOf(fx, FXS, "none");
        this.outMs = outMs;
        this.inMs = inMs;
        this.nudgeMs = Math.max(-500, Math.min(500, nudgeMs));
        this.tempoMatch = tempoMatch;
    }

    /** «Auto» de Spotify: 8 compases suaves con intercambio de graves y tempo igualado. */
    static TransitionProgram auto() { return new TransitionProgram(8, "smooth", "bassSwap", "none", -1, -1, 0, true); }

    static TransitionProgram fromJson(JSONObject json) {
        if (json == null) return auto();
        return new TransitionProgram(json.optInt("bars", 8), json.optString("volume", "smooth"),
                json.optString("eq", "none"), json.optString("fx", "none"),
                json.isNull("outMs") ? -1 : json.optLong("outMs", -1),
                json.isNull("inMs") ? -1 : json.optLong("inMs", -1),
                json.optLong("nudgeMs", 0), json.optBoolean("tempoMatch", true));
    }

    private static String oneOf(String value, String[] allowed, String fallback) {
        for (String option : allowed) if (option.equals(value)) return value;
        return fallback;
    }

    /** Duración de {@code bars} compases de 4 pulsos a {@code bpm}. */
    static long durationMs(int bars, double bpm) {
        double safe = bpm >= 40 && bpm <= 240 ? bpm : 120;
        return Math.round(bars * 4 * 60_000.0 / safe);
    }

    /** Velocidad de B para igualar el tempo de A; fuera de ±8 % no se fuerza (sonaría deformado). */
    static double tempoRatio(double bpmA, double bpmB) {
        if (!(bpmA > 0) || !(bpmB > 0)) return 1;
        double ratio = bpmA / bpmB;
        // Mitad/doble tempo (p. ej. 87 ↔ 174) también encaja en la rejilla.
        if (ratio > 1.6) ratio /= 2;
        else if (ratio < 0.625) ratio *= 2;
        return Math.abs(ratio - 1) <= 0.08 ? ratio : 1;
    }

    /* ================================ Capas ================================ */

    /** Valores de las tres capas para un instante; se reutiliza sin asignar memoria. */
    static final class Lanes {
        double gainA, gainB;
        double lowA, midA, highA, lowB, midB, highB;
        /** Corte de filtros en Hz (0 = sin filtro). */
        double lowpassA, highpassB, highpassA, lowpassB;
        /** Eco de A: envío (0..1) y nivel seco interno (0..1). */
        double echoSendA, dryA;
    }

    Lanes at(double progress, Lanes into) {
        double p = clamp01(progress);
        Lanes l = into == null ? new Lanes() : into;
        switch (volume) {
            case "crossfade": l.gainA = 1 - p; l.gainB = p; break;
            case "overlap":
                l.gainA = p < 0.85 ? 1 : Math.cos(clamp01((p - 0.85) / 0.15) * Math.PI / 2);
                l.gainB = p > 0.15 ? 1 : Math.sin(clamp01(p / 0.15) * Math.PI / 2);
                break;
            case "cut": l.gainA = 1 - ramp(p, 0.49, 0.51); l.gainB = ramp(p, 0.49, 0.51); break;
            case "gap":
                l.gainA = Math.cos(clamp01(p / 0.5) * Math.PI / 2);
                l.gainB = Math.sin(clamp01((p - 0.5) / 0.5) * Math.PI / 2);
                break;
            default: l.gainA = Math.cos(p * Math.PI / 2); l.gainB = Math.sin(p * Math.PI / 2);
        }
        l.lowA = l.midA = l.highA = l.lowB = l.midB = l.highB = 1;
        switch (eq) {
            case "bassSwap": l.lowA = 1 - ramp(p, 0.47, 0.53); l.lowB = ramp(p, 0.47, 0.53); break;
            case "quickBassCut": l.lowA = 1 - ramp(p, 0.38, 0.42); l.lowB = ramp(p, 0.58, 0.62); break;
            case "threeBand":
                l.lowA = 1 - smooth(p, 0, 0.5); l.lowB = smooth(p, 0.5, 1);
                l.midA = l.highA = 1 - smooth(p, 0.1, 0.9);
                l.midB = l.highB = smooth(p, 0.1, 0.9);
                break;
            default: break;
        }
        l.lowpassA = l.highpassB = l.highpassA = l.lowpassB = 0;
        l.echoSendA = 0; l.dryA = 1;
        switch (fx) {
            case "lowpassOut": l.lowpassA = sweepDown(p); break;
            case "highpassIn": l.highpassB = sweepUp(p); break;
            case "filterSwap": l.lowpassA = sweepDown(p); l.highpassB = sweepUp(p); break;
            case "echoOut":
                // El eco crece y la señal seca de A se va: quedan las repeticiones sonando.
                l.echoSendA = smooth(p, 0.15, 0.55) * (1 - smooth(p, 0.7, 0.85));
                l.dryA = 1 - smooth(p, 0.4, 0.75);
                if ("smooth".equals(volume) || "crossfade".equals(volume)) l.gainA = 1 - smooth(p, 0.9, 1);
                break;
            default: break;
        }
        return l;
    }

    /** Pasa-bajos que se cierra: 20 kHz → 250 Hz en escala logarítmica. */
    static double sweepDown(double p) { return 20_000 * Math.pow(250.0 / 20_000, smooth(p, 0, 0.95)); }

    /** Pasa-altos que se abre: 3 kHz → 20 Hz (B entra delgada y se llena). */
    static double sweepUp(double p) { return 3_000 * Math.pow(20.0 / 3_000, smooth(p, 0.05, 1)); }

    static double ramp(double p, double from, double to) { return clamp01((p - from) / (to - from)); }

    static double smooth(double p, double from, double to) {
        double x = ramp(p, from, to);
        return x * x * (3 - 2 * x);
    }

    static double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

    /** Nivel conjunto seguro: con superposición las dos a 1 bajarían −3 dB, no la mitad. */
    static double powerNormalization(double gainA, double gainB) {
        double power = gainA * gainA + gainB * gainB;
        return power > 1 ? 1 / Math.sqrt(power) : 1;
    }
}
