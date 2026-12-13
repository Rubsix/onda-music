package app.onda.music;

/**
 * Curvas de fundido del mezclador DJ. eval(kind, p) devuelve el factor 0→1 de la
 * rampa ascendente (p también 0→1); evalDown(kind, p) es la rampa descendente
 * PAREADA: para las curvas comunes vale 1 - eval, pero para la 3 (potencia
 * constante) es cos(x·π/2), de modo que gIn² + gOut² = 1 en todo el cruce —
 * el volumen percibido no hace el "hueco" típico del fundido lineal.
 *  - 0 Lineal: volumen constante de corte recto.
 *  - 1 Suave:  p² al subir (la entrada se cuela despacio y termina de golpe).
 *  - 2 En "S": smoothstep clásica, suave en ambos extremos.
 *  - 3 Potencia constante: senoidal; la energía total queda plana durante el fade.
 */
public final class MixCurves {
    private MixCurves() {}

    /** Rampa ascendente 0→1. */
    public static double eval(int kind, double p) {
        double x = Math.max(0, Math.min(1, p));
        switch (kind) {
            case 1: return x * x;
            case 2: return x * x * (3 - 2 * x);
            case 3: return Math.sin(x * Math.PI / 2);
            default: return x;
        }
    }

    /** Rampa descendente 1→0 pareada de eval (cosenoidal para la 3). */
    public static double evalDown(int kind, double p) {
        double x = Math.max(0, Math.min(1, p));
        if (kind == 3) return Math.cos(x * Math.PI / 2);
        return 1.0 - eval(kind, p);
    }

    /** Progreso desde el reloj de medios: una pausa o un hilo tardío no adelanta el fundido. */
    public static double mediaProgress(long startPositionMs, long positionMs, long durationMs) {
        if (durationMs <= 0) return 1.0;
        return Math.max(0.0, Math.min(1.0, (positionMs - startPositionMs) / (double) durationMs));
    }

    /** Atenúa las dos barajas solo durante la superposición para que su suma no sature. */
    public static double peakNormalization(double gainOut, double gainIn) {
        double sum = Math.max(0, gainOut) + Math.max(0, gainIn);
        return sum > 1.0 ? 1.0 / sum : 1.0;
    }

    /** Normaliza el selector recibido del puente JS a un valor válido. */
    public static int kind(int raw, int fallback) {
        return raw >= 0 && raw <= 3 ? raw : fallback;
    }
}
