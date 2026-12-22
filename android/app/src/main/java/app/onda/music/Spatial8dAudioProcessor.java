package app.onda.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Efecto "8D" (audio envolvente). Cadena por muestra estéreo:
 *  1) Giro de TODA la mezcla: el centro (L+R) se panea con potencia constante —
 *     el volumen no cae a los lados y nada desaparece, a diferencia de un balance —
 *     mientras los graves (< ~160 Hz) se quedan centrados y el lateral (L−R)
 *     conserva parte de la anchura original. Sombra de cabeza: el oído lejano
 *     recibe menos agudos, que es lo que el cerebro usa para ubicar la fuente.
 *  2) ITD / Haas: el canal del oído contrario recibe la señal con un microretardo
 *     (hasta 0.45 ms) interpolado; es lo que da la anchura binaural real.
 *  3) Filtro de lejanía: pasa-bajas de un polo que se cierra cuando el sonido va
 *     "por detrás" (cos del ángulo), como hace el pabellón de la oreja.
 *  4) Ambiente de habitación: dos combs cortos (~25 ms y ~34 ms) con realimentación
 *     leve, cruzados entre canales — primeras reflexiones de una sala, con un
 *     pasa-altos suave (~80 Hz) para que no ensucien los graves. Su cantidad es
 *     el parámetro `roominess`.
 *
 * El anillo del ciclo no usa trigonometría por muestra: un vector de fase rota con
 * el incremento del ángulo (mismo recorrido, ~10× menos CPU en el hilo de audio,
 * renormalizado periódicamente contra la deriva de coma flotante).
 *
 * Aplica a PCM estéreo de 16 bits o float (mono pasa intacto, procesador inactivo).
 * Los retardos se reservan al configurar el formato, no en el hilo de audio. Al
 * apagarlo el bypass es bit-transparente y vacía una sola vez las colas congeladas.
 * Parámetros volátiles: cambian con el audio sonando.
 */
@UnstableApi
public class Spatial8dAudioProcessor extends BaseAudioProcessor {

    public static final float MIN_CYCLE_SECONDS = 2f, MAX_CYCLE_SECONDS = 30f;
    /** Microretardo máximo entre oídos (ms), a la altura del ITD humano. */
    static final double ITD_MAX_MS = 0.45;
    /** Reflejos tempranos de la "habitación" (ms) y su realimentación. */
    static final double COMB1_MS = 25.3, COMB2_MS = 33.7;
    static final double COMB1_FEEDBACK = 0.26, COMB2_FEEDBACK = 0.21;

    /* ——— Modo habitación realista (opcional): la ilusión de parlantes en una sala ——— */
    /** Crossfeed: el oído opuesto oye el parlante contrario ~0.35 ms después y oscurecido. */
    static final double CF_DELAY_MS = 0.35;
    static final float CF_LEVEL = 0.38f;
    static final int CF_LOWPASS_HZ = 1400;
    /* Reverberación: 4 combs paralelos amortiguados (los agudos decaen antes, como en una
       sala real) + 2 allpass en serie que difunden la cola — se acaba el timbre metálico
       de los combs pelados. La cantidad mojada la gobierna `roominess`. */
    static final int[] RV_COMB_44K = {1113, 1193, 1277, 1321};
    static final float[] RV_COMB_FEEDBACK = {0.86f, 0.84f, 0.82f, 0.80f};
    static final int RV_AP1_44K = 391, RV_AP2_44K = 97;
    static final float RV_AP_G = 0.5f;
    static final int RV_DAMP_HZ = 4200;
    /* Pasa-altos del bus mojado: los graves no resuenan en la sala (adiós barro). */
    static final int RV_WET_HP_HZ = 250;
    static final float RV_INPUT_GAIN = 0.60f;
    static final float RV_WET_GAIN = 3.0f;
    /* Mezcla seco/sala: 0.34 de sala ya con roominess bajo; +0.30·roominess hasta 0.64. */
    static final float RV_MIX_LO = 0.34f, RV_MIX_HI = 0.64f;
    /* Umbral de la saturación suave: conserva nivel y solo redondea los picos. */
    static final float RV_SAT_THRESHOLD = 0.86f;

    private volatile boolean enabled;
    private volatile boolean realism;
    private volatile float depth = 0.8f;
    private volatile float cycleSeconds = 8f;
    private volatile float roominess = 0.4f;
    /** Recorrido: órbita alrededor de la cabeza, o péndulo de oído a oído por delante. */
    public static final int MODE_ORBIT = 0, MODE_PENDULUM = 1;
    private volatile int mode = MODE_ORBIT;

    /** Cambia el recorrido sin tocar el resto del ajuste. */
    public void setMode(int value) {
        mode = value == MODE_PENDULUM ? MODE_PENDULUM : MODE_ORBIT;
    }

    /* Crossfeed */
    private float[] cfL = new float[0], cfR = new float[0];
    private int cfWrite;
    private int cfDelaySamples = 16;
    private double cfLpAlpha;
    private float cfLpL, cfLpR;
    /* Reverberación amortiguada */
    private final float[][] rvCombL = new float[4][0], rvCombR = new float[4][0];
    private final float[] rvDampL = new float[4], rvDampR = new float[4];
    private final int[] rvCombWrite = new int[4];
    private float[] rvAp1L = new float[0], rvAp1R = new float[0], rvAp2L = new float[0], rvAp2R = new float[0];
    private int rvApWrite1L, rvApWrite2L, rvApWrite1R, rvApWrite2R;
    private double rvDampAlpha;
    private double rvWetHpAlpha;
    private float roomHpL, roomHpR;

    private long frames;
    private int sampleRate = 44100;
    private int encoding = C.ENCODING_PCM_16BIT;
    /** Solo los toca el hilo de audio; evita limpiar colas en cada bloque de bypass. */
    private boolean processingLastBuffer;
    private boolean rotationWasActive;
    private boolean realismWasActive;
    /* ITD */
    private float[] ringL = new float[0], ringR = new float[0];
    private int ringWrite;
    private int itdMaxSamples = 20;
    /* Filtro de lejanía */
    private float lpL, lpR;
    private double lpAlpha = 0.25;
    /* Ambiente */
    private float[] comb1L = new float[0], comb2L = new float[0], comb1R = new float[0], comb2R = new float[0];
    private int comb1Len = 1116, comb2Len = 1488;

    /** Limita con rodilla suave: el nivel normal queda intacto y los picos no recortan. */
    private static float saturate(float sample) {
        float normalized = sample / 32768f;
        float magnitude = Math.abs(normalized);
        if (magnitude <= RV_SAT_THRESHOLD) return sample;
        float knee = 1f - RV_SAT_THRESHOLD;
        float limited = RV_SAT_THRESHOLD + knee * (magnitude - RV_SAT_THRESHOLD)
                / (magnitude - RV_SAT_THRESHOLD + knee);
        return Math.copySign(limited * 32768f, normalized);
    }

    private static float normalizedFloatToPcm(float sample) {
        if (Float.isNaN(sample)) return 0f;
        return Math.max(-1f, Math.min(1f, sample)) * 32768f;
    }

    /** Allpass de Schroeder con ganancia RV_AP_G: difunde sin cambiar el espectro medio. */
    private float allpass(float[] buffer, int writePos, float in) {
        int idx = writePos;
        float buffered = buffer[idx];
        float y = -RV_AP_G * in + buffered;
        buffer[idx] = in + RV_AP_G * buffered;
        return y;
    }

    private static float clamp(float value, float minimum, float maximum, float fallback) {
        if (Float.isNaN(value)) value = fallback;
        return Math.max(minimum, Math.min(maximum, value));
    }

    /** Ajuste compartido entre el servicio (hilo principal) y el hilo de audio. */
    public void update(boolean enabledValue, float depthValue, float cycleSecondsValue, float roominessValue) {
        update(enabledValue, depthValue, cycleSecondsValue, roominessValue, false);
    }

    /**
     * @param realismValue modo habitación realista (crossfeed + reverberación
     *        amortiguada y difundida). Es OPCIONAL y puede estar activo aunque la
     *        rotación esté apagada: entonces suena a parlantes en una sala.
     */
    public void update(boolean enabledValue, float depthValue, float cycleSecondsValue, float roominessValue,
                       boolean realismValue) {
        enabled = enabledValue;
        realism = realismValue;
        depth = clamp(depthValue, 0f, 1f, 0.8f);
        cycleSeconds = clamp(cycleSecondsValue, MIN_CYCLE_SECONDS, MAX_CYCLE_SECONDS, 8f);
        roominess = clamp(roominessValue, 0f, 1f, 0.4f);
    }

    @Override
    protected AudioFormat onConfigure(AudioFormat inputAudioFormat) {
        if ((inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT)
                || inputAudioFormat.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        encoding = inputAudioFormat.encoding;
        sampleRate = inputAudioFormat.sampleRate;
        int ringLen = (int) Math.ceil(sampleRate * ITD_MAX_MS / 1000.0) + 4;
        if (ringL.length != ringLen) {
            ringL = new float[ringLen];
            ringR = new float[ringLen];
        }
        itdMaxSamples = ringLen - 3;
        comb1Len = Math.max(8, (int) Math.round(sampleRate * COMB1_MS / 1000.0));
        comb2Len = Math.max(8, (int) Math.round(sampleRate * COMB2_MS / 1000.0));
        // Corte del "filtro de lejanía": 2.4 kHz como el intercambio del mezclador.
        lpAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, MixFilterAudioProcessor.CUTOFF_HZ);
        bassAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, BASS_CENTER_HZ);
        shadowAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, HEAD_SHADOW_HZ);
        // Crossfeed: retardo entre oídos y oscurecimiento del parlante cruzado.
        cfDelaySamples = Math.max(2, (int) Math.round(sampleRate * CF_DELAY_MS / 1000.0));
        int cfLen = cfDelaySamples + 4;
        if (cfL.length != cfLen) { cfL = new float[cfLen]; cfR = new float[cfLen]; }
        cfLpAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, CF_LOWPASS_HZ);
        // Combs y difusores escalados al sample rate real (los valores están a 44.1 k).
        rvDampAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, RV_DAMP_HZ);
        rvWetHpAlpha = MixFilterAudioProcessor.poleAlpha(sampleRate, RV_WET_HP_HZ);
        for (int c = 0; c < 4; c++) {
            int len = scaled44k(RV_COMB_44K[c], sampleRate);
            if (rvCombL[c].length != len) { rvCombL[c] = new float[len]; rvCombR[c] = new float[len]; }
        }
        int ap1 = scaled44k(RV_AP1_44K, sampleRate), ap2 = scaled44k(RV_AP2_44K, sampleRate);
        if (rvAp1L.length != ap1) { rvAp1L = new float[ap1]; rvAp1R = new float[ap1]; }
        if (rvAp2L.length != ap2) { rvAp2L = new float[ap2]; rvAp2R = new float[ap2]; }
        // Los combs clásicos se preparan aquí, nunca dentro de queueInput() (hilo de audio).
        if (comb1L.length != comb1Len) {
            comb1L = new float[comb1Len]; comb1R = new float[comb1Len];
        }
        if (comb2L.length != comb2Len) {
            comb2L = new float[comb2Len]; comb2R = new float[comb2Len];
        }
        resetEffectState();
        processingLastBuffer = false;
        rotationWasActive = false;
        realismWasActive = false;
        return inputAudioFormat;
    }

    /** Escala una longitud calculada a 44.1 kHz al sample rate real (mínimo 8). */
    static int scaled44k(int base44k, int sampleRate) {
        return Math.max(8, Math.round(base44k * sampleRate / 44100f));
    }

    /** Recorrido del paneo: 0.92 deja el oído lejano en ~0.28 (nunca mudo). */
    static final double PAN_SPREAD = 0.92;
    /** Graves por debajo de este corte no giran: sin bombeo ni "graves de un lado". */
    static final int BASS_CENTER_HZ = 160;
    /** Corte de la sombra de cabeza sobre el oído lejano. */
    static final int HEAD_SHADOW_HZ = 1800;
    static final float SIDE_KEEP = 0.55f;

    /**
     * Ganancia de potencia constante para un paneo p ∈ [-1, 1]: gL² + gR² = 2 en todo
     * el recorrido, así que el volumen percibido no cae ni sube al girar. Centro = 1.
     */
    static double channelGain(double pan, boolean left) {
        double toward = left ? -pan : pan;
        return Math.sqrt(1.0 + PAN_SPREAD * toward);
    }

    /* Oscilador del paneo: vector (sPan, cPan) girado por el incremento δ por muestra —
       el mismo sin/cos de antes sin llamar a la trigonometría ni al módulo por muestra. */
    private double sPan, cPan = 1;
    private long framesSinceNorm;
    /* Pasa-altos suave (~80 Hz) sobre las reflexiones del ambiente: sin barro de graves. */
    private static final int AMBIENT_HP_HZ = 80;
    private float hpL1, hpL2, hpR1, hpR2;

    /* Cruce de graves (dos polos en cascada, 12 dB/oct) y sombra de cabeza. */
    private double bassAlpha, shadowAlpha;
    private float bass1, bass2, shadowL, shadowR;
    private int comb1Idx, comb2Idx;

    /**
     * Lee el anillo con retardo fraccional (lineal) para el ITD. El retardo nunca
     * supera la longitud del anillo, así que basta una sola vuelta: sin módulo por muestra.
     */
    static float readDelayed(float[] ring, int writePos, double delay) {
        int len = ring.length;
        double pos = writePos - delay;
        int i0 = (int) pos;
        if (i0 > pos) i0--;
        float frac = (float) (pos - i0);
        int i1 = i0 < 0 ? i0 + len : i0;
        int i2 = i1 == 0 ? len - 1 : i1 - 1;
        return ring[i1] + (ring[i2] - ring[i1]) * frac;
    }

    private static float softLimit(float sample) {
        return Math.abs(sample) <= RV_SAT_THRESHOLD * 32768f ? sample : saturate(sample);
    }

    @Override
    public void queueInput(ByteBuffer inputBuffer) {
        int remaining = inputBuffer.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining).order(ByteOrder.nativeOrder());
        boolean rotate = enabled;
        boolean room = realism;
        if (!rotate && !room) {
            // Al apagar, descarta una sola vez la cola congelada; no la dejes sonar
            // varios segundos después si el usuario vuelve a activar el efecto.
            if (processingLastBuffer) resetEffectState();
            processingLastBuffer = false;
            rotationWasActive = false;
            realismWasActive = false;
            out.put(inputBuffer);
            out.flip();
            return;
        }
        // Si se alterna una capa mientras la otra sigue activa, no reanudes una cola
        // antigua al volver a activarla. El borrado ocurre una vez y solo en audio.
        if (rotate != rotationWasActive) resetRotationState();
        if (room != realismWasActive) resetRealismState();
        rotationWasActive = rotate;
        realismWasActive = room;
        processingLastBuffer = true;
        inputBuffer.order(ByteOrder.nativeOrder());
        boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerFrame = floatingPoint ? 8 : 4;
        double framesPerCycle = Math.max(1, (double) sampleRate * cycleSeconds);
        double increment = 2.0 * Math.PI / framesPerCycle;
        double iSin = Math.sin(increment), iCos = Math.cos(increment);
        if (Math.abs(sPan * sPan + cPan * cPan - 1.0) > 1e-3) {
            double mag = Math.sqrt(sPan * sPan + cPan * cPan);
            if (mag > 0) { sPan /= mag; cPan /= mag; } else { sPan = 0; cPan = 1; }
            framesSinceNorm = 0;
        }
        double mix = rotate ? depth : 0.0;
        boolean pendulum = mode == MODE_PENDULUM;
        double hpAlphaKeep = 1.0 - MixFilterAudioProcessor.poleAlpha(sampleRate, AMBIENT_HP_HZ);
        float wetMix = RV_MIX_LO + (RV_MIX_HI - RV_MIX_LO) * roominess;
        while (inputBuffer.remaining() >= bytesPerFrame) {
            float l = floatingPoint ? normalizedFloatToPcm(inputBuffer.getFloat()) : inputBuffer.getShort();
            float r = floatingPoint ? normalizedFloatToPcm(inputBuffer.getFloat()) : inputBuffer.getShort();
            float sl = l, sr = r;
            if (rotate) {
                // El vector de fase rota una muestra: sin(angle) y cos(angle) del ángulo siguiente.
                double sN = sPan * iCos + cPan * iSin;
                double cN = cPan * iCos - sPan * iSin;
                double pan = sPan;                               // -1 .. 1
                // Péndulo: siempre por delante, sin la sombra ni la lejanía de pasar por detrás.
                double behind = pendulum ? 0.0 : 0.5 * (1 - cPan); // 0 delante, 1 detrás
                double distance = pendulum ? 1.0 : 0.95 + 0.05 * cPan; // leve "lejanía" en volumen
                sPan = sN; cPan = cN;
                if (++framesSinceNorm >= 262144) {
                    double mag = Math.sqrt(sPan * sPan + cPan * cPan);
                    if (mag > 0) { sPan /= mag; cPan /= mag; }
                    framesSinceNorm = 0;
                }
                double gL = channelGain(pan, true) * distance;
                double gR = channelGain(pan, false) * distance;

                /* Centro/lateral: gira el centro sin sus graves; el lateral conserva anchura. */
                float mid = (l + r) * 0.5f, side = (l - r) * 0.5f;
                bass1 += (float) bassAlpha * (mid - bass1);
                bass2 += (float) bassAlpha * (bass1 - bass2);
                float upper = mid - bass2;
                float width = side * SIDE_KEEP;
                sl = (float) (upper * gL) + bass2 + width;
                sr = (float) (upper * gR) + bass2 - width;

                /* Sombra de cabeza: el oído lejano pierde agudos en proporción al giro. */
                shadowL += (float) shadowAlpha * (sl - shadowL);
                shadowR += (float) shadowAlpha * (sr - shadowR);
                float farL = pan > 0 ? (float) (pan * 0.65) : 0f;
                float farR = pan < 0 ? (float) (-pan * 0.65) : 0f;
                sl += (shadowL - sl) * farL;
                sr += (shadowR - sr) * farR;

                /* ITD: el oído opuesto recibe el sonido con microretardo. */
                ringL[ringWrite] = sl;
                ringR[ringWrite] = sr;
                double dL = pan > 0 ? itdMaxSamples * pan : 0;
                double dR = pan < 0 ? itdMaxSamples * -pan : 0;
                sl = readDelayed(ringL, ringWrite, dL);
                sr = readDelayed(ringR, ringWrite, dR);
                ringWrite = ringWrite + 1 == ringL.length ? 0 : ringWrite + 1;

                /* Lejanía: por detrás se cierran los agudos. */
                lpL += lpAlpha * (sl - lpL);
                lpR += lpAlpha * (sr - lpR);
                double lpMix = behind * 0.6;
                sl = (float) (sl * (1 - lpMix) + lpL * lpMix);
                sr = (float) (sr * (1 - lpMix) + lpR * lpMix);

                /* Ambiente clásico: reflexiones tempranas cruzadas (solo sin motor realista). */
                if (!room) {
                    int i1 = comb1Idx, i2 = comb2Idx;
                    float c1 = comb1L[i1], c2 = comb2L[i2];
                    comb1L[i1] = (float) (sl + c1 * COMB1_FEEDBACK);
                    comb2L[i2] = (float) (sl + c2 * COMB2_FEEDBACK);
                    float r1 = comb1R[i1], r2 = comb2R[i2];
                    comb1R[i1] = (float) (sr + r1 * COMB1_FEEDBACK);
                    comb2R[i2] = (float) (sr + r2 * COMB2_FEEDBACK);
                    comb1Idx = i1 + 1 == comb1Len ? 0 : i1 + 1;
                    comb2Idx = i2 + 1 == comb2Len ? 0 : i2 + 1;
                    float ambL = c1 * 0.16f + c2 * 0.11f + r1 * 0.07f;
                    float ambR = r1 * 0.16f + r2 * 0.11f + c1 * 0.07f;
                    // Pasa-altos de un polo sobre cada lado: y = a·y_prev + x - x_prev
                    float hL = (float) (hpAlphaKeep * hpL2 + ambL - hpL1);
                    hpL1 = ambL; hpL2 = hL;
                    float hR = (float) (hpAlphaKeep * hpR2 + ambR - hpR1);
                    hpR1 = ambR; hpR2 = hR;
                    sl += hL * roominess;
                    sr += hR * roominess;
                }
            }

            // Primero mezcla el giro según su profundidad. La habitación se aplica
            // después y es independiente: también sigue funcionando sin rotación o a 0%.
            float mixedL = (float) (l * (1 - mix) + sl * mix);
            float mixedR = (float) (r * (1 - mix) + sr * mix);
            if (room) {
                /* 1) Crossfeed de parlantes: cada oído oye el canal opuesto ~0.35 ms
                   tarde y oscurecido — la sensación de dos bocinas frente a ti. */
                cfL[cfWrite] = mixedL; cfR[cfWrite] = mixedR;
                float delayedLtoR = readDelayed(cfL, cfWrite, cfDelaySamples);
                float delayedRtoL = readDelayed(cfR, cfWrite, cfDelaySamples);
                cfLpL += cfLpAlpha * (delayedRtoL - cfLpL);  // lo que llega a la oreja izq. del parlante der.
                cfLpR += cfLpAlpha * (delayedLtoR - cfLpR);  // y su simétrico hacia la oreja der.
                mixedL += CF_LEVEL * cfLpL;
                mixedR += CF_LEVEL * cfLpR;
                cfWrite = cfWrite + 1 == cfL.length ? 0 : cfWrite + 1;

                /* 2) Reverberación amortiguada: 4 combs con los agudos muriendo primero.
                   Los anillos reciben el bus mojado ya pasa-altos: el eco no carga bajo. */
                roomHpL += (float) rvWetHpAlpha * (mixedL - roomHpL);
                roomHpR += (float) rvWetHpAlpha * (mixedR - roomHpR);
                float inL = mixedL - roomHpL;
                float inR = mixedR - roomHpR;
                float wetL = 0, wetR = 0;
                for (int c = 0; c < 4; c++) {
                    int len = rvCombL[c].length;
                    int idx = rvCombWrite[c];
                    float echoL = rvCombL[c][idx];
                    float echoR = rvCombR[c][idx];
                    rvDampL[c] += rvDampAlpha * (echoL - rvDampL[c]);
                    rvDampR[c] += rvDampAlpha * (echoR - rvDampR[c]);
                    rvCombL[c][idx] = inL * RV_INPUT_GAIN + rvDampL[c] * RV_COMB_FEEDBACK[c];
                    rvCombR[c][idx] = inR * RV_INPUT_GAIN + rvDampR[c] * RV_COMB_FEEDBACK[c];
                    rvCombWrite[c] = idx + 1 == len ? 0 : idx + 1;
                    wetL += echoL * 0.25f;
                    wetR += echoR * 0.25f;
                }
                /* 3) Difusión: dos allpass en serie reparten la cola (sin timbre metálico). */
                wetL = allpass(rvAp1L, rvApWrite1L, wetL); rvApWrite1L = rvApWrite1L + 1 == rvAp1L.length ? 0 : rvApWrite1L + 1;
                wetL = allpass(rvAp2L, rvApWrite2L, wetL); rvApWrite2L = rvApWrite2L + 1 == rvAp2L.length ? 0 : rvApWrite2L + 1;
                wetR = allpass(rvAp1R, rvApWrite1R, wetR); rvApWrite1R = rvApWrite1R + 1 == rvAp1R.length ? 0 : rvApWrite1R + 1;
                wetR = allpass(rvAp2R, rvApWrite2R, wetR); rvApWrite2R = rvApWrite2R + 1 == rvAp2R.length ? 0 : rvApWrite2R + 1;
                /* Ganancia perceptible + saturación suave: nivel normal intacto, picos redondeados. */
                mixedL = saturate(mixedL + wetL * RV_WET_GAIN * wetMix);
                mixedR = saturate(mixedR + wetR * RV_WET_GAIN * wetMix);
            } else if (rotate) {
                // El lado favorecido sube hasta +2.8 dB: redondea solo esos picos.
                mixedL = softLimit(mixedL);
                mixedR = softLimit(mixedR);
            }

            if (floatingPoint) {
                out.putFloat(Math.max(-1f, Math.min(1f, mixedL / 32768f)));
                out.putFloat(Math.max(-1f, Math.min(1f, mixedR / 32768f)));
            } else {
                int wl = Math.round(mixedL), wr = Math.round(mixedR);
                out.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, wl)));
                out.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, wr)));
            }
            frames++;
        }
        // Aunque PCM completo llega alineado, no pierdas bytes si el consumidor entrega
        // un fragmento parcial: esos bytes pasan intactos y se completan en el siguiente.
        if (inputBuffer.hasRemaining()) out.put(inputBuffer);
        out.flip();
    }

    private void resetRotationState() {
        frames = 0;
        sPan = 0; cPan = 1; framesSinceNorm = 0;
        hpL1 = hpL2 = hpR1 = hpR2 = 0;
        bass1 = bass2 = shadowL = shadowR = 0;
        comb1Idx = comb2Idx = 0;
        ringWrite = 0;
        lpL = lpR = 0;
        java.util.Arrays.fill(ringL, 0);
        java.util.Arrays.fill(ringR, 0);
        java.util.Arrays.fill(comb1L, 0);
        java.util.Arrays.fill(comb2L, 0);
        java.util.Arrays.fill(comb1R, 0);
        java.util.Arrays.fill(comb2R, 0);
    }

    private void resetRealismState() {
        cfWrite = 0;
        cfLpL = cfLpR = 0;
        roomHpL = roomHpR = 0;
        rvApWrite1L = rvApWrite2L = rvApWrite1R = rvApWrite2R = 0;
        java.util.Arrays.fill(rvDampL, 0);
        java.util.Arrays.fill(rvDampR, 0);
        java.util.Arrays.fill(rvCombWrite, 0);
        java.util.Arrays.fill(cfL, 0);
        java.util.Arrays.fill(cfR, 0);
        for (int c = 0; c < 4; c++) {
            java.util.Arrays.fill(rvCombL[c], 0);
            java.util.Arrays.fill(rvCombR[c], 0);
        }
        java.util.Arrays.fill(rvAp1L, 0);
        java.util.Arrays.fill(rvAp1R, 0);
        java.util.Arrays.fill(rvAp2L, 0);
        java.util.Arrays.fill(rvAp2R, 0);
    }

    private void resetEffectState() {
        resetRotationState();
        resetRealismState();
    }

    @Override
    protected void onReset() {
        resetEffectState();
        processingLastBuffer = false;
        rotationWasActive = false;
        realismWasActive = false;
    }
}
