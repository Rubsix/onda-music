package app.onda.music;

import androidx.annotation.NonNull;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Efectos creativos en tiempo real para PCM estéreo: submarino, radio, vinilo, lo-fi, eco, coro
 * y trémolo. Las líneas de retardo se reservan en onConfigure, nunca en el hilo de audio, y se
 * vacían al cambiar de efecto: al volver a activarlo no suenan restos del anterior.
 */
@UnstableApi
public final class CreativeFxAudioProcessor extends BaseAudioProcessor {
    public static final int OFF = 0;
    public static final int SUBMARINE = 1;
    public static final int RADIO = 2;
    public static final int VINYL = 3;
    public static final int LOFI = 4;
    public static final int ECHO = 5;
    public static final int CHORUS = 6;
    public static final int TREMOLO = 7;
    public static final int MAX_TYPE = TREMOLO;
    static final double ECHO_LEFT_MS = 375, ECHO_RIGHT_MS = 500, ECHO_MAX_MS = 600;
    static final double CHORUS_BASE_MS = 18, CHORUS_DEPTH_MS = 6, CHORUS_RATE_HZ = 0.9, CHORUS_MAX_MS = 32;
    static final double TREMOLO_RATE_HZ = 5.0;

    private volatile int selectedType = OFF;
    private volatile float selectedAmount = 0.75f;
    private int sampleRate = 44100;
    private int encoding = C.ENCODING_INVALID;
    private float lowL, lowR;
    private float radioInputL, radioInputR, radioHighL, radioHighR, radioLowL, radioLowR;
    private double phase;
    private int activeType = OFF;
    private float[] echoL = new float[0], echoR = new float[0], chorusL = new float[0], chorusR = new float[0];
    private int echoWrite, chorusWrite, echoLeftDelay, echoRightDelay;
    private float echoToneL, echoToneR, holdL, holdR;
    private int holdCounter;

    /** Amount is a dry/wet blend from 0 to 1. */
    public void update(int type, float amount) {
        selectedType = Math.max(OFF, Math.min(MAX_TYPE, type));
        selectedAmount = Math.max(0f, Math.min(1f, Float.isFinite(amount) ? amount : 0f));
    }

    @Override
    @NonNull
    protected AudioFormat onConfigure(@NonNull AudioFormat inputAudioFormat) {
        if ((inputAudioFormat.encoding != C.ENCODING_PCM_16BIT
                && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT)
                || inputAudioFormat.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        sampleRate = inputAudioFormat.sampleRate;
        encoding = inputAudioFormat.encoding;
        int echoLength = (int) Math.ceil(sampleRate * ECHO_MAX_MS / 1000.0) + 2;
        if (echoL.length != echoLength) { echoL = new float[echoLength]; echoR = new float[echoLength]; }
        int chorusLength = (int) Math.ceil(sampleRate * CHORUS_MAX_MS / 1000.0) + 4;
        if (chorusL.length != chorusLength) { chorusL = new float[chorusLength]; chorusR = new float[chorusLength]; }
        echoLeftDelay = (int) Math.round(sampleRate * ECHO_LEFT_MS / 1000.0);
        echoRightDelay = (int) Math.round(sampleRate * ECHO_RIGHT_MS / 1000.0);
        clearState();
        return inputAudioFormat;
    }

    @Override
    public void queueInput(@NonNull ByteBuffer inputBuffer) {
        int remaining = inputBuffer.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining).order(ByteOrder.nativeOrder());
        int type = selectedType;
        float amount = selectedAmount;
        if (type == OFF || amount <= 0.0001f) {
            activeType = OFF;
            out.put(inputBuffer);
            out.flip();
            return;
        }
        if (type != activeType) { clearState(); activeType = type; }

        boolean floating = encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerSample = floating ? 4 : 2;
        int bytesPerFrame = bytesPerSample * 2;
        double submarineCutoff = 16000.0 * Math.pow(560.0 / 16000.0, amount);
        double submarineAlpha = lowPassAlpha(sampleRate, submarineCutoff);
        double vinylAlpha = lowPassAlpha(sampleRate, lerp(20000, 8500, amount));
        double radioHighAlpha = 1.0 - lowPassAlpha(sampleRate, 280);
        double radioLowAlpha = lowPassAlpha(sampleRate, 3400);
        float sl = lowL, sr = lowR;
        float ril = radioInputL, rir = radioInputR;
        float rhl = radioHighL, rhr = radioHighR;
        float rll = radioLowL, rlr = radioLowR;
        double currentPhase = phase;
        double phaseStep = 2.0 * Math.PI * (type == TREMOLO ? TREMOLO_RATE_HZ : type == CHORUS ? CHORUS_RATE_HZ : 0.32) / sampleRate;
        // Lo-fi: muestreo más bajo (retención), menos bits y agudos recortados.
        int holdFrames = Math.max(1, Math.round(lerp(2f, 6f, amount)));
        float lofiLevels = (float) Math.pow(2, lerp(11f, 5.5f, amount));
        double lofiAlpha = lowPassAlpha(sampleRate, lerp(11000, 4200, amount));
        // Eco: repeticiones más oscuras que el original, más largas con más intensidad.
        float echoFeedback = 0.22f + 0.38f * amount;
        float echoWet = 0.55f * amount;
        float echoToneAlpha = (float) lowPassAlpha(sampleRate, 4500);
        double chorusBase = sampleRate * CHORUS_BASE_MS / 1000.0, chorusDepth = sampleRate * CHORUS_DEPTH_MS / 1000.0;
        float hl = holdL, hr = holdR, etl = echoToneL, etr = echoToneR;
        int hold = holdCounter, ew = echoWrite, cw = chorusWrite;

        while (inputBuffer.remaining() >= bytesPerFrame) {
            float left = floating ? inputBuffer.getFloat() : inputBuffer.getShort() / 32768f;
            float right = floating ? inputBuffer.getFloat() : inputBuffer.getShort() / 32768f;
            float processedLeft = left;
            float processedRight = right;

            if (type == SUBMARINE) {
                sl += (float) submarineAlpha * (left - sl);
                sr += (float) submarineAlpha * (right - sr);
                float wobble = 1f + (float) Math.sin(currentPhase) * 0.075f * amount;
                processedLeft = left * (1f - 0.86f * amount) + sl * (0.86f * amount) * wobble;
                processedRight = right * (1f - 0.86f * amount) + sr * (0.86f * amount) * wobble;
            } else if (type == RADIO) {
                float highLeft = (float) radioHighAlpha * (rhl + left - ril);
                float highRight = (float) radioHighAlpha * (rhr + right - rir);
                ril = left;
                rir = right;
                rhl = highLeft;
                rhr = highRight;
                rll += (float) radioLowAlpha * (highLeft - rll);
                rlr += (float) radioLowAlpha * (highRight - rlr);
                float radioL = softClip(rll * 1.35f);
                float radioR = softClip(rlr * 1.35f);
                processedLeft = left * (1f - amount) + radioL * amount;
                processedRight = right * (1f - amount) + radioR * amount;
            } else if (type == LOFI) {
                if (hold <= 0) {
                    hl = Math.round(left * lofiLevels) / lofiLevels;
                    hr = Math.round(right * lofiLevels) / lofiLevels;
                    hold = holdFrames;
                }
                hold--;
                sl += (float) lofiAlpha * (hl - sl);
                sr += (float) lofiAlpha * (hr - sr);
                processedLeft = left * (1f - amount) + softClip(sl * 1.15f) * amount;
                processedRight = right * (1f - amount) + softClip(sr * 1.15f) * amount;
            } else if (type == ECHO && echoL.length > 0) {
                int len = echoL.length;
                int readL = ew - echoLeftDelay; if (readL < 0) readL += len;
                int readR = ew - echoRightDelay; if (readR < 0) readR += len;
                float delayedL = echoL[readL], delayedR = echoR[readR];
                etl += echoToneAlpha * (delayedL - etl);
                etr += echoToneAlpha * (delayedR - etr);
                // Cruce leve entre lados: las repeticiones rebotan de un oído al otro.
                echoL[ew] = left + (etl * 0.7f + etr * 0.3f) * echoFeedback;
                echoR[ew] = right + (etr * 0.7f + etl * 0.3f) * echoFeedback;
                if (++ew >= len) ew = 0;
                processedLeft = softClip((left + etl * echoWet) * 0.92f);
                processedRight = softClip((right + etr * echoWet) * 0.92f);
            } else if (type == CHORUS && chorusL.length > 0) {
                chorusL[cw] = left;
                chorusR[cw] = right;
                double delayL = chorusBase + chorusDepth * Math.sin(currentPhase);
                double delayR = chorusBase + chorusDepth * Math.cos(currentPhase);
                float wetL = readFractional(chorusL, cw, delayL);
                float wetR = readFractional(chorusR, cw, delayR);
                if (++cw >= chorusL.length) cw = 0;
                float wet = 0.7f * amount;
                float norm = 1f / (1f + 0.35f * amount);
                processedLeft = (left + wetL * wet) * norm;
                processedRight = (right + wetR * wet) * norm;
            } else if (type == TREMOLO) {
                float gain = 1f - amount * 0.65f * (0.5f + 0.5f * (float) Math.sin(currentPhase));
                processedLeft = left * gain;
                processedRight = right * gain;
            } else if (type == VINYL) {
                sl += (float) vinylAlpha * (left - sl);
                sr += (float) vinylAlpha * (right - sr);
                double wow = Math.sin(currentPhase) * 0.012 * amount
                        + Math.sin(currentPhase * 15.625) * 0.003 * amount;
                float gain = (float) (1.0 + wow);
                float saturatedL = softClip(sl * 1.55f) * gain;
                float saturatedR = softClip(sr * 1.55f) * gain;
                processedLeft = left * (1f - amount) + saturatedL * amount;
                processedRight = right * (1f - amount) + saturatedR * amount;
            }

            currentPhase += phaseStep;
            if (currentPhase >= 2.0 * Math.PI) currentPhase -= 2.0 * Math.PI;
            if (floating) {
                out.putFloat(clamp(processedLeft));
                out.putFloat(clamp(processedRight));
            } else {
                out.putShort(toPcm16(processedLeft));
                out.putShort(toPcm16(processedRight));
            }
        }

        lowL = sl;
        lowR = sr;
        radioInputL = ril;
        radioInputR = rir;
        radioHighL = rhl;
        radioHighR = rhr;
        radioLowL = rll;
        radioLowR = rlr;
        phase = currentPhase;
        holdL = hl;
        holdR = hr;
        holdCounter = hold;
        echoToneL = etl;
        echoToneR = etr;
        echoWrite = ew;
        chorusWrite = cw;
        out.flip();
    }

    /** Lectura con retardo fraccional (lineal); el retardo nunca supera el anillo. */
    static float readFractional(float[] ring, int writePos, double delay) {
        int len = ring.length;
        double position = writePos - delay;
        while (position < 0) position += len;
        int index = (int) position;
        float fraction = (float) (position - index);
        int next = index + 1 >= len ? 0 : index + 1;
        return ring[index] + (ring[next] - ring[index]) * fraction;
    }

    private void clearState() {
        lowL = lowR = 0f;
        radioInputL = radioInputR = radioHighL = radioHighR = radioLowL = radioLowR = 0f;
        java.util.Arrays.fill(echoL, 0f);
        java.util.Arrays.fill(echoR, 0f);
        java.util.Arrays.fill(chorusL, 0f);
        java.util.Arrays.fill(chorusR, 0f);
        echoWrite = chorusWrite = 0;
        echoToneL = echoToneR = holdL = holdR = 0f;
        holdCounter = 0;
    }

    static double lowPassAlpha(int sampleRate, double cutoffHz) {
        double safeCutoff = Math.max(1.0, Math.min(sampleRate * 0.45, cutoffHz));
        return 1.0 - Math.exp(-2.0 * Math.PI * safeCutoff / sampleRate);
    }

    private static float lerp(float from, float to, float amount) {
        return from + (to - from) * amount;
    }

    private static float softClip(float value) {
        return (float) (Math.tanh(value * 1.4) / Math.tanh(1.4));
    }

    private static float clamp(float value) {
        return Math.max(-1f, Math.min(1f, value));
    }

    private static short toPcm16(float value) {
        return (short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, Math.round(clamp(value) * 32767f)));
    }

    @Override
    protected void onReset() {
        clearState();
        activeType = OFF;
        phase = 0;
        encoding = C.ENCODING_INVALID;
    }
}
