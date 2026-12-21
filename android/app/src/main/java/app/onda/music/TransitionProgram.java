package app.onda.music;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Programa de una transición entre dos canciones, al estilo del Mix de Spotify:
 * tres capas automatizadas sobre el progreso p (0→1) de la transición.
 *  - Volumen: suave (potencia constante), cruzado (lineal), superposición, corte al
 *    centro o fundido con hueco.
 *  - EQ: intercambio de graves al centro, corte rápido de graves o fundido de 3 bandas.
 *  - Filtro: pasa-bajos y pasa-altos de salida (A) y de entrada (B), solos o combinados.
 *  - Efectos: eco de salida.
 *  - Bucle de A al empezar la transición (1–16 pulsos) y velocidad de B a mano.
 * La duración se mide en compases del tempo de la canción que sale.
 * Los programas antiguos llevaban el filtro en {@code fx}: se siguen entendiendo.
 *
 * Réplica exacta de src/lib/transitions.ts (transitionLanes): el editor dibuja las
 * mismas curvas que suenan aquí.
 */
final class TransitionProgram {
    static final String[] VOLUMES = {"smooth", "crossfade", "overlap", "cut", "gap", "cutInFadeOut", "fadeInCutOut",
            "cutFadeIn1Bar", "cutOverlap1Bar", "fadeInQuickOut", "custom"};
    static final String[] EQS = {"none", "bassSwap", "quickBassCut", "threeBand", "bassSwapStart", "bassSwapEnd", "longBassCut", "bassFadeOut", "custom"};
    static final String[] FXS = {"none", "lowpassOut", "highpassIn", "filterSwap", "echoOut", "echoOutHalf", "echoCutHalf", "echoCut34", "reverbOut"};
    static final String[] FILTERS = {"none", "lowpassOut", "lowpassIn", "highpassOut", "highpassIn",
            "lowpassInLowpassOut", "lowpassInHighpassOut", "highpassInLowpassOut", "highpassInHighpassOut", "custom"};
    static final int[] LOOPS = {0, 1, 2, 4, 8, 16};

    final int bars;
    final String volume, eq, fx;
    /** Filtro efectivo (el campo nuevo o el que iba en {@code fx} en programas antiguos). */
    final String filter;
    /** Punto de salida de A y de entrada de B en ms; −1 = automático (rejilla de compases). */
    final long outMs, inMs;
    final long nudgeMs;
    final boolean tempoMatch;
    /** Bucle de A en pulsos (0 = sin bucle). */
    final int loopBeats;
    /** Velocidad de B a mano en % (−30..30); solo sin beatmatching. */
    final int speedPct;
    /** Volumen a mano: 5 puntos por canción (p = 0, ¼, ½, ¾, 1), o null. */
    final double[] curveA, curveB;
    /**
     * Capas dibujadas a mano («Personalizar»): puntos [p0, v0, p1, v1, …] ordenados por p,
     * o null. Volumen y graves de 0 a 1; filtro de 0 (pasa-bajos) a 1 (pasa-altos), 0,5 = sin filtro.
     */
    double[] volA, volB, eqA, eqB, filterA, filterB;

    TransitionProgram(int bars, String volume, String eq, String fx, long outMs, long inMs, long nudgeMs, boolean tempoMatch) {
        this(bars, volume, eq, fx, null, outMs, inMs, nudgeMs, tempoMatch, 0, 0, null, null);
    }

    TransitionProgram(int bars, String volume, String eq, String fx, String filter, long outMs, long inMs, long nudgeMs,
                      boolean tempoMatch, int loopBeats, int speedPct, double[] curveA, double[] curveB) {
        this.bars = bars == 2 || bars == 4 || bars == 8 || bars == 16 ? bars : 8;
        this.volume = oneOf(volume, VOLUMES, "smooth");
        this.eq = oneOf(eq, EQS, "none");
        this.fx = oneOf(fx, FXS, "none");
        this.filter = filter != null && contains(FILTERS, filter) ? filter : legacyFilter(this.fx);
        this.outMs = outMs;
        this.inMs = inMs;
        this.nudgeMs = Math.max(-500, Math.min(500, nudgeMs));
        this.tempoMatch = tempoMatch;
        int loop = 0;
        for (int option : LOOPS) if (option == loopBeats) loop = option;
        this.loopBeats = loop;
        this.speedPct = Math.max(-30, Math.min(30, speedPct));
        this.curveA = validCurve(curveA);
        this.curveB = validCurve(curveB);
    }

    /** «Auto» de Spotify: 8 compases suaves con intercambio de graves y tempo igualado. */
    static TransitionProgram auto() { return new TransitionProgram(8, "smooth", "bassSwap", "none", -1, -1, 0, true); }

    static TransitionProgram fromJson(JSONObject json) {
        if (json == null) return auto();
        JSONObject curve = json.optJSONObject("curve");
        return new TransitionProgram(json.optInt("bars", 8), json.optString("volume", "smooth"),
                json.optString("eq", "none"), json.optString("fx", "none"),
                json.has("filter") && !json.isNull("filter") ? json.optString("filter", null) : null,
                json.isNull("outMs") ? -1 : json.optLong("outMs", -1),
                json.isNull("inMs") ? -1 : json.optLong("inMs", -1),
                json.optLong("nudgeMs", 0), json.optBoolean("tempoMatch", true),
                json.optInt("loopBeats", 0), (int) Math.round(json.optDouble("speedPct", 0)),
                curve == null ? null : points(curve.optJSONArray("a")),
                curve == null ? null : points(curve.optJSONArray("b")))
                .withLanes(json.optJSONObject("lanes"));
    }

    /** Lee las capas dibujadas de {@code lanes} (las que falten o no sean válidas se ignoran). */
    TransitionProgram withLanes(JSONObject lanes) {
        if (lanes == null) return this;
        volA = keyframes(lanes.optJSONArray("volA"));
        volB = keyframes(lanes.optJSONArray("volB"));
        eqA = keyframes(lanes.optJSONArray("eqA"));
        eqB = keyframes(lanes.optJSONArray("eqB"));
        filterA = keyframes(lanes.optJSONArray("filterA"));
        filterB = keyframes(lanes.optJSONArray("filterB"));
        return this;
    }

    /** De 2 a 24 puntos [p, v] válidos, ordenados por p; réplica de cleanKeyframes (transitions.ts). */
    static double[] keyframes(JSONArray array) {
        if (array == null || array.length() < 2 || array.length() > 24) return null;
        int n = array.length();
        double[][] points = new double[n][];
        for (int i = 0; i < n; i++) {
            JSONArray point = array.optJSONArray(i);
            if (point == null || point.length() != 2) return null;
            double p = point.optDouble(0, Double.NaN), v = point.optDouble(1, Double.NaN);
            if (Double.isNaN(p) || Double.isNaN(v) || Double.isInfinite(p) || Double.isInfinite(v)) return null;
            points[i] = new double[] {clamp01(p), clamp01(v)};
        }
        java.util.Arrays.sort(points, (x, y) -> Double.compare(x[0], y[0]));
        double[] out = new double[n * 2];
        for (int i = 0; i < n; i++) { out[2 * i] = points[i][0]; out[2 * i + 1] = points[i][1]; }
        return out;
    }

    /** Valor de una capa dibujada en p; réplica de keyframeAt (transitions.ts). */
    static double keyframeAt(double[] points, double p, double fallback) {
        if (points == null || points.length < 4) return fallback;
        double x = clamp01(p);
        double prevP = points[0], prevV = points[1];
        if (x <= prevP) return clamp01(prevV);
        for (int i = 2; i + 1 < points.length; i += 2) {
            double nextP = points[i], nextV = points[i + 1];
            if (x < nextP) {
                double span = nextP - prevP;
                return clamp01(span <= 0 ? nextV : prevV + (nextV - prevV) * ((x - prevP) / span));
            }
            prevP = nextP; prevV = nextV;
        }
        return clamp01(prevV);
    }

    /** Filtro dibujado a cortes en Hz: {pasa-bajos, pasa-altos}; réplica de filterFromLevel. */
    static void filterFromLevel(double level, double[] into) {
        double v = clamp01(level);
        into[0] = 0; into[1] = 0;
        if (v < 0.48) into[0] = 20_000 * Math.pow(250.0 / 20_000, (0.5 - v) / 0.5);
        else if (v > 0.52) into[1] = 20 * Math.pow(3_000.0 / 20, (v - 0.5) / 0.5);
    }

    private static double[] points(JSONArray array) {
        if (array == null || array.length() != 5) return null;
        double[] out = new double[5];
        for (int i = 0; i < 5; i++) out[i] = array.optDouble(i, Double.NaN);
        return out;
    }

    private static double[] validCurve(double[] curve) {
        if (curve == null || curve.length != 5) return null;
        double[] out = new double[5];
        for (int i = 0; i < 5; i++) {
            if (Double.isNaN(curve[i]) || Double.isInfinite(curve[i])) return null;
            out[i] = clamp01(curve[i]);
        }
        return out;
    }

    private static boolean contains(String[] allowed, String value) {
        for (String option : allowed) if (option.equals(value)) return true;
        return false;
    }

    /** Programas antiguos: el filtro iba en {@code fx}. */
    static String legacyFilter(String fx) {
        switch (fx) {
            case "lowpassOut": return "lowpassOut";
            case "highpassIn": return "highpassIn";
            case "filterSwap": return "highpassInLowpassOut";
            default: return "none";
        }
    }

    /** Velocidad de B: beatmatching automático o la velocidad a mano. Réplica de speedFor (transitions.ts). */
    double speedFor(double bpmA, double bpmB) {
        return tempoMatch ? TransitionProgram.tempoRatio(bpmA, bpmB) : 1 + speedPct / 100.0;
    }

    /**
     * Velocidad de B con la de cada canción entera en el Mix: el beatmatching iguala el tempo
     * que suena de A; sin él, B entra a su velocidad elegida por la del editor.
     * Réplica de speedWithSongs (transitions.ts).
     */
    double speedWithSongs(double bpmA, double bpmB, double songA, double songB) {
        return tempoMatch ? TransitionProgram.tempoRatio(bpmA * songA, bpmB) : songB * (1 + speedPct / 100.0);
    }

    /** −30..30 % a factor de velocidad (0 = la original); réplica de songSpeed (transitions.ts). */
    static double songSpeed(double pct) {
        if (Double.isNaN(pct) || Double.isInfinite(pct)) return 1.0;
        return 1 + Math.max(-30, Math.min(30, Math.round(pct))) / 100.0;
    }

    /** Duración de {@code beats} pulsos a {@code bpm}; réplica de loopMs (transitions.ts). */
    static long loopMs(int beats, double bpm) {
        if (beats <= 0) return 0;
        double safe = bpm >= 40 && bpm <= 240 ? bpm : 120;
        return Math.round(beats * 60_000.0 / safe);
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
        /** Retardo del eco en pulsos y envío a la reverberación de A. */
        double echoBeats, reverbSendA;
        final double[] cut = new double[2];
    }

    Lanes at(double progress, Lanes into) {
        double p = clamp01(progress);
        Lanes l = into == null ? new Lanes() : into;
        double bar = 1.0 / bars;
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
            case "cutInFadeOut": l.gainA = Math.cos(p * Math.PI / 2); l.gainB = ramp(p, 0, 0.02); break;
            case "fadeInCutOut": l.gainA = 1 - ramp(p, 0.97, 0.99); l.gainB = Math.sin(p * Math.PI / 2); break;
            case "cutFadeIn1Bar": l.gainA = 1 - ramp(p, 0.97, 0.99); l.gainB = smooth(p, 1 - bar, 0.97); break;
            case "cutOverlap1Bar": l.gainA = 1 - ramp(p, 0.97, 0.99); l.gainB = ramp(p, 1 - bar, 1 - bar + 0.02); break;
            case "fadeInQuickOut": l.gainA = 1 - smooth(p, 1 - bar, 1); l.gainB = Math.sin(p * Math.PI / 2); break;
            case "custom":
                l.gainA = keyframeAt(volA, p, curveAt(curveA, p, Math.cos(p * Math.PI / 2)));
                l.gainB = keyframeAt(volB, p, curveAt(curveB, p, Math.sin(p * Math.PI / 2)));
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
            case "bassSwapStart": l.lowA = 1 - ramp(p, 0.1, 0.16); l.lowB = ramp(p, 0.1, 0.16); break;
            case "bassSwapEnd": l.lowA = 1 - ramp(p, 0.84, 0.9); l.lowB = ramp(p, 0.84, 0.9); break;
            case "longBassCut": l.lowA = 1 - ramp(p, 0.2, 0.3); l.lowB = ramp(p, 0.7, 0.8); break;
            case "bassFadeOut": l.lowA = 1 - smooth(p, 0, 1); break;
            case "custom":
                l.lowA = keyframeAt(eqA, p, 1 - ramp(p, 0.47, 0.53));
                l.lowB = keyframeAt(eqB, p, ramp(p, 0.47, 0.53));
                break;
            default: break;
        }
        l.lowpassA = l.highpassB = l.highpassA = l.lowpassB = 0;
        l.echoSendA = 0; l.dryA = 1; l.echoBeats = 0.75; l.reverbSendA = 0;
        switch (filter) {
            case "custom":
                filterFromLevel(keyframeAt(filterA, p, 0.5), l.cut);
                l.lowpassA = l.cut[0]; l.highpassA = l.cut[1];
                filterFromLevel(keyframeAt(filterB, p, 0.5), l.cut);
                l.lowpassB = l.cut[0]; l.highpassB = l.cut[1];
                break;
            case "lowpassOut": l.lowpassA = sweepDown(p); break;
            case "lowpassIn": l.lowpassB = sweepOpen(p); break;
            case "highpassOut": l.highpassA = sweepThin(p); break;
            case "highpassIn": l.highpassB = sweepUp(p); break;
            case "lowpassInLowpassOut": l.lowpassA = sweepDown(p); l.lowpassB = sweepOpen(p); break;
            case "lowpassInHighpassOut": l.highpassA = sweepThin(p); l.lowpassB = sweepOpen(p); break;
            case "highpassInLowpassOut": l.lowpassA = sweepDown(p); l.highpassB = sweepUp(p); break;
            case "highpassInHighpassOut": l.highpassA = sweepThin(p); l.highpassB = sweepUp(p); break;
            default: break;
        }
        boolean softVolume = "smooth".equals(volume) || "crossfade".equals(volume);
        switch (fx) {
            case "echoOut":
            case "echoOutHalf":
                // El eco crece y la señal seca de A se va: quedan las repeticiones sonando.
                l.echoSendA = smooth(p, 0.15, 0.55) * (1 - smooth(p, 0.7, 0.85));
                l.dryA = 1 - smooth(p, 0.4, 0.75);
                if (softVolume) l.gainA = 1 - smooth(p, 0.9, 1);
                l.echoBeats = "echoOutHalf".equals(fx) ? 0.5 : 0.75;
                break;
            case "echoCut34":
            case "echoCutHalf":
                // A se corta en seco en el centro y solo quedan sus ecos.
                l.echoSendA = smooth(p, 0.3, 0.5) * (1 - smooth(p, 0.75, 0.9));
                l.dryA = 1 - ramp(p, 0.5, 0.52);
                if (softVolume) l.gainA = 1 - smooth(p, 0.9, 1);
                l.echoBeats = "echoCutHalf".equals(fx) ? 0.5 : 0.75;
                break;
            case "reverbOut":
                l.reverbSendA = smooth(p, 0.1, 0.5);
                l.dryA = 1 - smooth(p, 0.45, 0.8);
                if (softVolume) l.gainA = 1 - smooth(p, 0.9, 1);
                break;
            default: break;
        }
        return l;
    }

    /** Pasa-bajos que se cierra: 20 kHz → 250 Hz en escala logarítmica. */
    static double sweepDown(double p) { return 20_000 * Math.pow(250.0 / 20_000, smooth(p, 0, 0.95)); }

    /** Pasa-altos que se abre: 3 kHz → 20 Hz (B entra delgada y se llena). */
    static double sweepUp(double p) { return 3_000 * Math.pow(20.0 / 3_000, smooth(p, 0.05, 1)); }

    /** Pasa-bajos que se abre: 250 Hz → 20 kHz (B entra sorda). */
    static double sweepOpen(double p) { return 20_000 * Math.pow(250.0 / 20_000, 1 - smooth(p, 0.05, 1)); }

    /** Pasa-altos que sube: 20 Hz → 3 kHz (A se adelgaza). */
    static double sweepThin(double p) { return 20 * Math.pow(3_000.0 / 20, smooth(p, 0, 0.95)); }

    /** Punto de una curva de 5 puntos en p (interpolación lineal); réplica de curveAt (transitions.ts). */
    static double curveAt(double[] points, double p, double fallback) {
        if (points == null || points.length != 5) return fallback;
        double x = clamp01(p) * 4;
        int i = Math.min(3, (int) Math.floor(x));
        double t = x - i;
        return clamp01(points[i] + (points[i + 1] - points[i]) * t);
    }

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
