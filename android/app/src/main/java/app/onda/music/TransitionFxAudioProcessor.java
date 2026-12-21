package app.onda.music;

import androidx.annotation.NonNull;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/**
 * Efectos de transición de un deck (uno por reproductor), automatizados desde el latido
 * del mezclador cada ~20 ms:
 *  - EQ aislador de 3 bandas (graves < 200 Hz, medios, agudos > 2.5 kHz) con
 *    reconstrucción perfecta: con las tres ganancias en 1 la señal es idéntica.
 *  - Filtros resonantes (SVF de topología trapezoidal) pasa-bajos y pasa-altos para
 *    los barridos de salida/entrada.
 *  - Eco de salida sincronizado al pulso, con realimentación amortiguada.
 *  - Reverberación de salida (4 combs amortiguados y 2 allpass por canal, tipo Freeverb).
 *  - Bucle: graba unos pulsos de la entrada y los repite (con un fundido corto en
 *    cada vuelta, sin chasquidos) hasta que se apaga.
 * Todos los parámetros se suavizan por muestra (~8 ms): sin "zipper" ni chasquidos.
 * En reposo (ganancias 1, sin filtros ni cola de eco) la salida es bit a bit la entrada.
 */
@UnstableApi
public final class TransitionFxAudioProcessor extends BaseAudioProcessor {
    static final int LOW_HZ = 200, HIGH_HZ = 2500;
    private static final double FILTER_Q = 1.1;
    private static final double ECHO_MAX_SECONDS = 2.5;
    private static final float ECHO_FEEDBACK = 0.5f;
    private static final float NEUTRAL = 1e-4f;
    /** Bucle más largo admitido (16 pulsos a 80 BPM). */
    static final int LOOP_MAX_MS = 12_000;
    /** Fundido en cada vuelta del bucle, en muestras por canal. */
    static final int LOOP_FADE_FRAMES = 256;
    private static final int[] REVERB_COMBS_44K = {1116, 1188, 1277, 1356};
    private static final int[] REVERB_ALLPASS_44K = {556, 441};
    private static final int REVERB_SPREAD_44K = 23;
    private static final float REVERB_FEEDBACK = 0.84f, REVERB_DAMP = 0.3f, REVERB_WET = 0.55f;

    /* Objetivos (hilo principal) */
    private volatile float targetLow = 1, targetMid = 1, targetHigh = 1, targetDry = 1, targetSend;
    private volatile float targetLowpassHz, targetHighpassHz;
    private volatile int echoDelayMs = 375;
    private volatile float targetReverb;
    /** Bucle pedido en ms (0 = sin bucle) y su búfer, preparado en el hilo principal. */
    private volatile int targetLoopMs;
    private volatile float[][] loopBuffer = new float[][] {new float[0], new float[0]};

    /* Estado del hilo de audio */
    private int sampleRate = 44100, encoding = C.ENCODING_PCM_16BIT;
    private float low = 1, mid = 1, high = 1, dry = 1, send, reverb;
    private final float[][][] combs = new float[2][REVERB_COMBS_44K.length][];
    private final float[][] combStore = new float[2][REVERB_COMBS_44K.length];
    private final int[][] combPos = new int[2][REVERB_COMBS_44K.length];
    private final float[][][] allpasses = new float[2][REVERB_ALLPASS_44K.length][];
    private final int[][] allpassPos = new int[2][REVERB_ALLPASS_44K.length];
    private long reverbTailFrames;
    private double lowpassHz, highpassHz;
    private final double[] lowA = new double[2], lowB = new double[2], highA = new double[2], highB = new double[2];
    private double alphaLow, alphaHigh, smoothing;
    private final double[][] lpState = new double[2][2], hpState = new double[2][2];
    private double lpA1, lpA2, lpA3, hpA1, hpA2, hpA3, lpK, hpK;
    private boolean lpOn, hpOn;
    private float[] echoL = new float[0], echoR = new float[0];
    private int echoWrite;
    private float echoDampL, echoDampR;
    private long echoTailFrames;
    private boolean wasActive;
    /** 0 = sin bucle, 1 = grabando, 2 = repitiendo. */
    private int loopState, loopFrames, loopPos;

    /** Ganancias lineales de graves/medios/agudos (0..1.5). */
    public void setBands(double lowGain, double midGain, double highGain) {
        targetLow = (float) clamp(lowGain, 0, 1.5);
        targetMid = (float) clamp(midGain, 0, 1.5);
        targetHigh = (float) clamp(highGain, 0, 1.5);
    }

    /** Cortes en Hz; 0 desactiva el filtro. */
    public void setFilters(double lowpassHzValue, double highpassHzValue) {
        targetLowpassHz = (float) (lowpassHzValue > 0 ? clamp(lowpassHzValue, 40, 20_000) : 0);
        targetHighpassHz = (float) (highpassHzValue > 0 ? clamp(highpassHzValue, 10, 8_000) : 0);
    }

    /** Envío al eco (0..1), nivel seco (0..1) y retardo del eco en ms. */
    public void setEcho(double sendLevel, double dryLevel, int delayMs) {
        targetSend = (float) clamp(sendLevel, 0, 1);
        targetDry = (float) clamp(dryLevel, 0, 1);
        echoDelayMs = (int) clamp(delayMs, 40, ECHO_MAX_SECONDS * 1000 - 10);
    }

    /** Envío a la reverberación (0..1). */
    public void setReverb(double sendLevel) {
        targetReverb = (float) clamp(sendLevel, 0, 1);
    }

    /**
     * Bucle de {@code loopMs} ms desde ahora (0 lo apaga). Reserva aquí la memoria,
     * fuera del hilo de audio.
     */
    public void setLoop(long loopMs) {
        if (loopMs <= 0) { targetLoopMs = 0; return; }
        int ms = (int) Math.min(LOOP_MAX_MS, loopMs);
        int frames = (int) Math.ceil((double) ms * Math.max(8_000, sampleRate) / 1000);
        float[][] buffer = loopBuffer;
        if (buffer[0].length < frames) loopBuffer = new float[][] {new float[frames], new float[frames]};
        targetLoopMs = ms;
    }

    /** Vuelve a reposo (fin de transición o cancelación). */
    public void neutral() {
        setBands(1, 1, 1);
        setFilters(0, 0);
        setEcho(0, 1, echoDelayMs);
        setReverb(0);
        setLoop(0);
    }

    /** Muestras del bucle en curso (por canal), o 0 si no hay. Para pruebas. */
    int loopFrames() { return loopState == 0 ? 0 : loopFrames; }

    private static double clamp(double v, double min, double max) {
        return Double.isNaN(v) ? min : Math.max(min, Math.min(max, v));
    }

    @NonNull
    @Override
    protected AudioFormat onConfigure(@NonNull AudioFormat input) {
        if ((input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT) || input.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        sampleRate = input.sampleRate;
        encoding = input.encoding;
        alphaLow = MixFilterAudioProcessor.poleAlpha(sampleRate, LOW_HZ);
        alphaHigh = MixFilterAudioProcessor.poleAlpha(sampleRate, HIGH_HZ);
        smoothing = 1.0 - Math.exp(-1.0 / (0.008 * sampleRate));
        int echoLength = (int) Math.ceil(ECHO_MAX_SECONDS * sampleRate);
        if (echoL.length != echoLength) { echoL = new float[echoLength]; echoR = new float[echoLength]; }
        double scale = sampleRate / 44_100.0;
        for (int c = 0; c < 2; c++) {
            int spread = c == 0 ? 0 : REVERB_SPREAD_44K;
            for (int i = 0; i < REVERB_COMBS_44K.length; i++) {
                int size = Math.max(16, (int) Math.round((REVERB_COMBS_44K[i] + spread) * scale));
                if (combs[c][i] == null || combs[c][i].length != size) combs[c][i] = new float[size];
            }
            for (int i = 0; i < REVERB_ALLPASS_44K.length; i++) {
                int size = Math.max(16, (int) Math.round((REVERB_ALLPASS_44K[i] + spread) * scale));
                if (allpasses[c][i] == null || allpasses[c][i].length != size) allpasses[c][i] = new float[size];
            }
        }
        clearState();
        return input;
    }

    private boolean targetsNeutral() {
        return Math.abs(targetLow - 1) < NEUTRAL && Math.abs(targetMid - 1) < NEUTRAL && Math.abs(targetHigh - 1) < NEUTRAL
                && Math.abs(targetDry - 1) < NEUTRAL && targetSend < NEUTRAL && targetLowpassHz <= 0 && targetHighpassHz <= 0
                && targetLoopMs <= 0 && targetReverb < NEUTRAL;
    }

    private boolean stateNeutral() {
        return Math.abs(low - 1) < NEUTRAL && Math.abs(mid - 1) < NEUTRAL && Math.abs(high - 1) < NEUTRAL
                && Math.abs(dry - 1) < NEUTRAL && send < NEUTRAL && !lpOn && !hpOn && echoTailFrames <= 0
                && loopState == 0 && reverb < NEUTRAL && reverbTailFrames <= 0;
    }

    @Override
    public void queueInput(@NonNull ByteBuffer input) {
        int remaining = input.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining).order(ByteOrder.nativeOrder());
        if (targetsNeutral() && stateNeutral()) {
            if (wasActive) clearState();
            out.put(input);
            out.flip();
            return;
        }
        wasActive = true;
        input.order(ByteOrder.nativeOrder());
        boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
        int frameBytes = floatingPoint ? 8 : 4;
        float tLow = targetLow, tMid = targetMid, tHigh = targetHigh, tDry = targetDry, tSend = targetSend, tReverb = targetReverb;
        double tLp = targetLowpassHz, tHp = targetHighpassHz;
        int delayFrames = Math.max(1, Math.min(echoL.length - 1, echoDelayMs * sampleRate / 1000));
        float s = (float) smoothing;
        int tLoopMs = targetLoopMs;
        float[][] buffer = loopBuffer;
        if (tLoopMs <= 0) loopState = 0;
        else if (loopState == 0) {
            int frames = Math.min(buffer[0].length, (int) ((long) tLoopMs * sampleRate / 1000));
            if (frames > 4 * LOOP_FADE_FRAMES) { loopFrames = frames; loopPos = 0; loopState = 1; }
        }
        int frame = 0;
        while (input.remaining() >= frameBytes) {
            if ((frame++ & 31) == 0) updateFilters(tLp, tHp, 32);
            low += (tLow - low) * s; mid += (tMid - mid) * s; high += (tHigh - high) * s;
            dry += (tDry - dry) * s; send += (tSend - send) * s; reverb += (tReverb - reverb) * s;
            float l = floatingPoint ? safe(input.getFloat()) : input.getShort() / 32768f;
            float r = floatingPoint ? safe(input.getFloat()) : input.getShort() / 32768f;
            if (loopState == 1) {
                buffer[0][loopPos] = l; buffer[1][loopPos] = r;
                // El final de la grabación ya se funde con el principio: la primera vuelta tampoco salta.
                int fadeStart = loopFrames - LOOP_FADE_FRAMES;
                if (loopPos >= fadeStart) {
                    int head = loopPos - fadeStart;
                    float w = (float) head / LOOP_FADE_FRAMES;
                    l = l * (1 - w) + buffer[0][head] * w;
                    r = r * (1 - w) + buffer[1][head] * w;
                }
                if (++loopPos >= loopFrames) { loopState = 2; loopPos = LOOP_FADE_FRAMES; }
            } else if (loopState == 2) {
                // Repite lo grabado; al final se funde con el principio para que la vuelta no se note.
                int fadeStart = loopFrames - LOOP_FADE_FRAMES;
                l = buffer[0][loopPos]; r = buffer[1][loopPos];
                if (loopPos >= fadeStart) {
                    int head = loopPos - fadeStart;
                    float w = (float) head / LOOP_FADE_FRAMES;
                    l = l * (1 - w) + buffer[0][head] * w;
                    r = r * (1 - w) + buffer[1][head] * w;
                }
                if (++loopPos >= loopFrames) loopPos = LOOP_FADE_FRAMES;
            }
            l = processChannel(l, 0);
            r = processChannel(r, 1);
            // Eco: lee el pasado, realimenta amortiguado y suma al seco.
            int read = echoWrite - delayFrames;
            if (read < 0) read += echoL.length;
            float wetL = echoL[read], wetR = echoR[read];
            echoDampL += 0.35f * (wetL - echoDampL);
            echoDampR += 0.35f * (wetR - echoDampR);
            // Ping-pong: cada repetición cruza de lado, como un delay de DJ.
            echoL[echoWrite] = l * send + echoDampR * ECHO_FEEDBACK;
            echoR[echoWrite] = r * send + echoDampL * ECHO_FEEDBACK;
            echoWrite = echoWrite + 1 == echoL.length ? 0 : echoWrite + 1;
            if (send > NEUTRAL) echoTailFrames = (long) delayFrames * 12;
            else if (echoTailFrames > 0) echoTailFrames--;
            float outL = l * dry + wetL, outR = r * dry + wetR;
            if (reverb > NEUTRAL || reverbTailFrames > 0) {
                outL += reverbChannel(l * reverb, 0);
                outR += reverbChannel(r * reverb, 1);
                if (reverb > NEUTRAL) reverbTailFrames = 3L * sampleRate;
                else reverbTailFrames--;
            }
            write(out, outL, floatingPoint);
            write(out, outR, floatingPoint);
        }
        if (input.hasRemaining()) out.put(input);
        out.flip();
    }

    /** Freeverb reducido: combs en paralelo amortiguados y dos allpass en serie. */
    private float reverbChannel(float x, int c) {
        float sum = 0;
        float[][] lines = combs[c];
        for (int i = 0; i < lines.length; i++) {
            float[] line = lines[i];
            int pos = combPos[c][i];
            float y = line[pos];
            combStore[c][i] = y * (1 - REVERB_DAMP) + combStore[c][i] * REVERB_DAMP;
            line[pos] = x + combStore[c][i] * REVERB_FEEDBACK;
            combPos[c][i] = pos + 1 == line.length ? 0 : pos + 1;
            sum += y;
        }
        float y = sum * 0.25f;
        float[][] diffusers = allpasses[c];
        for (int i = 0; i < diffusers.length; i++) {
            float[] line = diffusers[i];
            int pos = allpassPos[c][i];
            float delayed = line[pos];
            line[pos] = y + delayed * 0.5f;
            y = delayed - y;
            allpassPos[c][i] = pos + 1 == line.length ? 0 : pos + 1;
        }
        return y * REVERB_WET;
    }

    private float processChannel(float x, int c) {
        // Aislador: graves = LP2(200 Hz), agudos = x − LP2(2.5 kHz), medios = el resto.
        lowA[c] += alphaLow * (x - lowA[c]);
        lowB[c] += alphaLow * (lowA[c] - lowB[c]);
        highA[c] += alphaHigh * (x - highA[c]);
        highB[c] += alphaHigh * (highA[c] - highB[c]);
        double lows = lowB[c], highs = x - highB[c], mids = highB[c] - lows;
        double y = lows * low + mids * mid + highs * high;
        if (lpOn) y = svf(y, lpState[c], lpA1, lpA2, lpA3, lpK, true);
        if (hpOn) y = svf(y, hpState[c], hpA1, hpA2, hpA3, hpK, false);
        return (float) y;
    }

    /** SVF trapezoidal (Simper): estable al barrer el corte en vivo. */
    private static double svf(double x, double[] ic, double a1, double a2, double a3, double k, boolean lowpass) {
        double v3 = x - ic[1];
        double v1 = a1 * ic[0] + a2 * v3;
        double v2 = ic[1] + a2 * ic[0] + a3 * v3;
        ic[0] = 2 * v1 - ic[0];
        ic[1] = 2 * v2 - ic[1];
        return lowpass ? v2 : x - k * v1 - v2;
    }

    private void updateFilters(double targetLp, double targetHp, int frames) {
        double step = 1 - Math.pow(1 - smoothing, frames);
        if (targetLp > 0) {
            lowpassHz = lowpassHz <= 0 ? 20_000 : lowpassHz + (targetLp - lowpassHz) * step;
            lpOn = true;
        } else if (lpOn) {
            lowpassHz += (20_000 - lowpassHz) * step;
            if (lowpassHz > 19_000) { lpOn = false; lowpassHz = 0; for (double[] st : lpState) Arrays.fill(st, 0); }
        }
        if (targetHp > 0) {
            highpassHz = highpassHz <= 0 ? 10 : highpassHz + (targetHp - highpassHz) * step;
            hpOn = true;
        } else if (hpOn) {
            highpassHz += (10 - highpassHz) * step;
            if (highpassHz < 12) { hpOn = false; highpassHz = 0; for (double[] st : hpState) Arrays.fill(st, 0); }
        }
        double nyquistSafe = sampleRate * 0.45;
        if (lpOn) {
            double g = Math.tan(Math.PI * Math.min(nyquistSafe, lowpassHz) / sampleRate);
            lpK = 1 / FILTER_Q;
            lpA1 = 1 / (1 + g * (g + lpK)); lpA2 = g * lpA1; lpA3 = g * lpA2;
        }
        if (hpOn) {
            double g = Math.tan(Math.PI * Math.min(nyquistSafe, highpassHz) / sampleRate);
            hpK = 1 / FILTER_Q;
            hpA1 = 1 / (1 + g * (g + hpK)); hpA2 = g * hpA1; hpA3 = g * hpA2;
        }
    }

    private static float safe(float v) { return Float.isNaN(v) ? 0f : Math.max(-1f, Math.min(1f, v)); }

    private static void write(ByteBuffer out, float sample, boolean floatingPoint) {
        float bounded = Float.isNaN(sample) ? 0f : Math.max(-1f, Math.min(1f, sample));
        if (floatingPoint) out.putFloat(bounded);
        else out.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, Math.round(bounded * 32768f))));
    }

    private void clearState() {
        low = mid = high = dry = 1; send = 0;
        Arrays.fill(lowA, 0); Arrays.fill(lowB, 0); Arrays.fill(highA, 0); Arrays.fill(highB, 0);
        for (double[] st : lpState) Arrays.fill(st, 0);
        for (double[] st : hpState) Arrays.fill(st, 0);
        lpOn = hpOn = false; lowpassHz = highpassHz = 0;
        Arrays.fill(echoL, 0); Arrays.fill(echoR, 0);
        echoWrite = 0; echoDampL = echoDampR = 0; echoTailFrames = 0;
        loopState = 0; loopPos = 0;
        reverb = 0; reverbTailFrames = 0;
        for (int c = 0; c < 2; c++) {
            for (int i = 0; i < REVERB_COMBS_44K.length; i++) { if (combs[c][i] != null) Arrays.fill(combs[c][i], 0); combStore[c][i] = 0; combPos[c][i] = 0; }
            for (int i = 0; i < REVERB_ALLPASS_44K.length; i++) { if (allpasses[c][i] != null) Arrays.fill(allpasses[c][i], 0); allpassPos[c][i] = 0; }
        }
        wasActive = false;
    }

    @Override
    protected void onFlush() {
        // Un salto de posición no debe arrastrar colas de eco ni filtros del punto anterior.
        if (encoding != C.ENCODING_INVALID) clearState();
    }

    @Override
    protected void onReset() {
        clearState();
        neutral();
    }
}
