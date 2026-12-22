package app.onda.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

/**
 * Reverb estéreo tipo Freeverb: 8 combs amortiguados en paralelo + 4 allpass en serie
 * por canal, en PCM16 y float.
 * - Ocho líneas con longitudes no relacionadas dan una cola densa, sin el aleteo
 *   metálico de un Schroeder de 4 combs.
 * - El canal derecho usa líneas un poco más largas: la cola es ancha y decorrelada.
 * - El bus mojado pasa por un pasa-altos (~180 Hz): los graves no embarran la mezcla.
 * - Decay y brillo se suavizan por muestra: moverlos en vivo no produce chasquidos.
 */
@UnstableApi
public final class ReverbAudioProcessor extends BaseAudioProcessor {
    public static final int OFF = 0, ROOM = 1, HALL = 2, PLATE = 3, CHURCH = 4, STUDIO = 5, CAVE = 6, SPACE = 7;
    /** Último tipo válido: las tablas de abajo tienen una entrada por tipo. */
    public static final int MAX_TYPE = SPACE;
    static final int LINES = 8, DIFFUSERS = 4;

    /* Afinación de Freeverb a 44.1 kHz (25–37 ms), escalada por el tamaño de cada sala. */
    private static final int[] COMB_TUNING_44K = {1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617};
    private static final int[] DIFFUSER_DELAYS_44K = {556, 441, 341, 225};
    private static final int STEREO_SPREAD_44K = 23;
    // Cueva: sala grande y oscura de reflexiones densas. Espacio: cola casi infinita y etérea.
    private static final float[] ROOM_SIZE = {0, .80f, 1.45f, .62f, 1.75f, .55f, 2.05f, 2.40f};
    private static final float[] BASE_FEEDBACK = {0, .80f, .86f, .84f, .895f, .74f, .90f, .925f};
    // Wet más claro a niveles medios; la limitación suave mantiene margen en material intenso.
    private static final float[] MAX_WET = {0, .72f, .90f, .85f, .95f, .62f, .92f, .95f};
    private static final float DIFFUSER_GAIN = .5f;
    private static final float WET_HIGHPASS_HZ = 180f;
    private static final float LIMIT_THRESHOLD = .94f, LIMIT_CEILING = .98f;

    private volatile int type = OFF;
    private volatile float amount = .45f;
    private volatile float decay = .5f;
    private volatile float preDelayMs;
    private volatile float brightness = .5f;
    private int sampleRate = 44100;
    private int encoding = C.ENCODING_PCM_16BIT;
    private final float[][] combLeft = new float[LINES][], combRight = new float[LINES][];
    private final float[][] diffuserLeft = new float[DIFFUSERS][], diffuserRight = new float[DIFFUSERS][];
    private final float[] dampLeft = new float[LINES], dampRight = new float[LINES];
    private float[] preDelayLeft = new float[0], preDelayRight = new float[0];
    private int preDelayWrite;
    private final int[] combWriteLeft = new int[LINES], combWriteRight = new int[LINES];
    private final int[] diffuserWriteLeft = new int[DIFFUSERS], diffuserWriteRight = new int[DIFFUSERS];
    private final int[][] delayLeft = new int[MAX_TYPE + 1][LINES], delayRight = new int[MAX_TYPE + 1][LINES];
    private float currentWet, wetTarget, wetStep;
    private int wetRampFramesRemaining;
    /* Coeficientes suavizados (decay / brillo) y estado del pasa-altos del bus mojado. */
    private float currentFeedback = -1f, currentDamping = -1f;
    private float hpInL, hpOutL, hpInR, hpOutR;
    /** Estado del hilo de audio: al apagar, borra la cola congelada una sola vez. */
    private boolean processingLastBuffer;

    public void update(int selectedType, float selectedAmount) {
        update(selectedType, selectedAmount, .5f, 0f, .5f);
    }

    /** Update wet mix, decay/feedback, pre-delay and high-frequency damping controls. */
    public void update(int selectedType, float selectedAmount, float selectedDecay,
                       float selectedPreDelayMs, float selectedBrightness) {
        type = Math.max(OFF, Math.min(MAX_TYPE, selectedType));
        amount = clamp(selectedAmount, 0f, 1f, 0f);
        decay = clamp(selectedDecay, 0f, 1f, .5f);
        preDelayMs = clamp(selectedPreDelayMs, 0f, 100f, 0f);
        brightness = clamp(selectedBrightness, 0f, 1f, .5f);
    }

    private static float clamp(float value, float minimum, float maximum, float fallback) {
        if (Float.isNaN(value)) value = fallback;
        return Math.max(minimum, Math.min(maximum, value));
    }

    @Override protected AudioFormat onConfigure(AudioFormat input) {
        if ((input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT)
                || input.channelCount != 2) return AudioFormat.NOT_SET;
        encoding = input.encoding;
        sampleRate = input.sampleRate;
        Arrays.fill(combWriteLeft, 0);
        Arrays.fill(combWriteRight, 0);
        Arrays.fill(diffuserWriteLeft, 0);
        Arrays.fill(diffuserWriteRight, 0);
        Arrays.fill(dampLeft, 0f);
        Arrays.fill(dampRight, 0f);

        for (int line = 0; line < LINES; line++) {
            int maxLeft = 1, maxRight = 1;
            int spread = Math.max(1, Math.round(STEREO_SPREAD_44K * sampleRate / 44100f));
            for (int preset = ROOM; preset <= MAX_TYPE; preset++) {
                int base = Math.max(1, Math.round(COMB_TUNING_44K[line] * ROOM_SIZE[preset] * sampleRate / 44100f));
                delayLeft[preset][line] = base;
                delayRight[preset][line] = base + spread;
                maxLeft = Math.max(maxLeft, base);
                maxRight = Math.max(maxRight, base + spread);
            }
            combLeft[line] = clearOrAllocate(combLeft[line], maxLeft + 1);
            combRight[line] = clearOrAllocate(combRight[line], maxRight + 1);
        }
        for (int stage = 0; stage < DIFFUSERS; stage++) {
            int size = Math.max(1, Math.round(DIFFUSER_DELAYS_44K[stage] * sampleRate / 44100f));
            int spread = Math.max(1, Math.round(STEREO_SPREAD_44K * sampleRate / 44100f));
            diffuserLeft[stage] = clearOrAllocate(diffuserLeft[stage], size);
            diffuserRight[stage] = clearOrAllocate(diffuserRight[stage], size + spread);
        }
        // El pre-delay máximo es 100 ms. El usuario puede moverlo sin volver a configurar Media3.
        int preDelayCapacity = Math.max(2, Math.round(sampleRate * .100f) + 1);
        preDelayLeft = clearOrAllocate(preDelayLeft, preDelayCapacity);
        preDelayRight = clearOrAllocate(preDelayRight, preDelayCapacity);
        preDelayWrite = 0;
        resetWetRamp();
        processingLastBuffer = false;
        return input;
    }

    private static float[] clearOrAllocate(float[] buffer, int size) {
        if (buffer == null || buffer.length != size) return new float[size];
        Arrays.fill(buffer, 0f);
        return buffer;
    }

    private static float sanitizeFloatSample(float sample) {
        if (Float.isNaN(sample)) return 0f;
        return Math.max(-1f, Math.min(1f, sample));
    }

    private void resetWetRamp() {
        currentWet = 0f;
        wetTarget = 0f;
        wetStep = 0f;
        wetRampFramesRemaining = 0;
    }

    @Override public void queueInput(ByteBuffer input) {
        if (!input.hasRemaining()) return;
        boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerFrame = floatingPoint ? 8 : 4;
        ByteBuffer output = replaceOutputBuffer(input.remaining()).order(ByteOrder.nativeOrder());
        int selected = type;
        float selectedAmount = amount;
        float selectedDecay = decay;
        float selectedPreDelayMs = preDelayMs;
        float selectedBrightness = brightness;
        if (selected == OFF || selectedAmount <= 0f) {
            if (processingLastBuffer) clearEffectState();
            else resetWetRamp();
            processingLastBuffer = false;
            output.put(input);
            output.flip();
            return;
        }
        processingLastBuffer = true;
        input.order(ByteOrder.nativeOrder());

        // Square-root mapping makes mid-slider values audible; dry stays at unity and the limiter controls peaks.
        float nextWetTarget = MAX_WET[selected] * (float) Math.sqrt(selectedAmount);
        if (nextWetTarget != wetTarget) {
            wetTarget = nextWetTarget;
            int rampFrames = Math.max(1, sampleRate / 100); // 10 ms, sin salto al mover la intensidad/preset.
            wetRampFramesRemaining = rampFrames;
            wetStep = (wetTarget - currentWet) / rampFrames;
        }
        float cutoff = Math.min(sampleRate * .45f, 900f + selectedBrightness * 9100f);
        float dampingTarget = (float) (1.0 - Math.exp(-2.0 * Math.PI * cutoff / sampleRate));
        // decay 0 → cola corta (85 % del preset); 1 → larga. Nunca llega a 1: siempre estable.
        float feedbackTarget = Math.min(.965f, BASE_FEEDBACK[selected] * (.85f + .30f * selectedDecay));
        if (currentFeedback < 0f) currentFeedback = feedbackTarget;
        if (currentDamping < 0f) currentDamping = dampingTarget;
        // ~20 ms de suavizado: mover los controles en vivo no produce chasquidos.
        float smooth = Math.min(1f, 1000f / (20f * sampleRate));
        float hpKeep = (float) Math.exp(-2.0 * Math.PI * WET_HIGHPASS_HZ / sampleRate);
        int selectedPreDelayFrames = Math.min(preDelayLeft.length - 1,
                Math.max(0, Math.round(selectedPreDelayMs * sampleRate / 1000f)));
        float dry = 1f;
        int[] leftDelays = delayLeft[selected];
        int[] rightDelays = delayRight[selected];
        while (input.remaining() >= bytesPerFrame) {
            float inL = floatingPoint ? sanitizeFloatSample(input.getFloat()) : input.getShort() / 32768f;
            float inR = floatingPoint ? sanitizeFloatSample(input.getFloat()) : input.getShort() / 32768f;
            if (wetRampFramesRemaining > 0) {
                currentWet += wetStep;
                if (--wetRampFramesRemaining == 0) currentWet = wetTarget;
            }
            currentFeedback += (feedbackTarget - currentFeedback) * smooth;
            currentDamping += (dampingTarget - currentDamping) * smooth;
            float feedback = currentFeedback;
            float damping = currentDamping;
            int preRead = preDelayWrite - selectedPreDelayFrames;
            if (preRead < 0) preRead += preDelayLeft.length;
            float wetInputL = selectedPreDelayFrames == 0 ? inL : preDelayLeft[preRead];
            float wetInputR = selectedPreDelayFrames == 0 ? inR : preDelayRight[preRead];
            preDelayLeft[preDelayWrite] = inL;
            preDelayRight[preDelayWrite] = inR;
            preDelayWrite = preDelayWrite + 1 == preDelayLeft.length ? 0 : preDelayWrite + 1;

            // Pasa-altos de un polo antes de la cola: y = k·(y + x − x_prev).
            hpOutL = hpKeep * (hpOutL + wetInputL - hpInL);
            hpInL = wetInputL;
            hpOutR = hpKeep * (hpOutR + wetInputR - hpInR);
            hpInR = wetInputR;
            wetInputL = hpOutL;
            wetInputR = hpOutR;

            float reverberantL = 0f, reverberantR = 0f;

            // Ocho combs en paralelo, amortiguados y con longitudes no relacionadas.
            for (int line = 0; line < LINES; line++) {
                int posL = combWriteLeft[line];
                int posR = combWriteRight[line];
                int readL = posL - leftDelays[line];
                if (readL < 0) readL += combLeft[line].length;
                int readR = posR - rightDelays[line];
                if (readR < 0) readR += combRight[line].length;
                float echoL = combLeft[line][readL];
                float echoR = combRight[line][readR];
                dampLeft[line] += damping * (echoL - dampLeft[line]);
                dampRight[line] += damping * (echoR - dampRight[line]);
                combLeft[line][posL] = wetInputL + dampLeft[line] * feedback;
                combRight[line][posR] = wetInputR + dampRight[line] * feedback;
                combWriteLeft[line] = posL + 1 == combLeft[line].length ? 0 : posL + 1;
                combWriteRight[line] = posR + 1 == combRight[line].length ? 0 : posR + 1;
                reverberantL += echoL;
                reverberantR += echoR;
            }
            // Promedio de las 8 líneas (y compensación del pasa-altos, que resta energía).
            reverberantL *= .17f;
            reverberantR *= .17f;
            // Allpass en serie: difunden los ecos en una cola continua.
            for (int stage = 0; stage < DIFFUSERS; stage++) {
                reverberantL = diffuse(reverberantL, diffuserLeft[stage], diffuserWriteLeft, stage);
                reverberantR = diffuse(reverberantR, diffuserRight[stage], diffuserWriteRight, stage);
            }

            float outL = limitMix(inL, dry, reverberantL, currentWet);
            float outR = limitMix(inR, dry, reverberantR, currentWet);
            if (floatingPoint) {
                output.putFloat(outL);
                output.putFloat(outR);
            } else {
                output.putShort((short) Math.max(Short.MIN_VALUE,
                        Math.min(Short.MAX_VALUE, Math.round(outL * 32768f))));
                output.putShort((short) Math.max(Short.MIN_VALUE,
                        Math.min(Short.MAX_VALUE, Math.round(outR * 32768f))));
            }
        }
        if (input.hasRemaining()) output.put(input);
        output.flip();
    }

    private static float diffuse(float sample, float[] buffer, int[] indices, int stage) {
        int pos = indices[stage];
        float delayed = buffer[pos];
        float output = delayed - DIFFUSER_GAIN * sample;
        buffer[pos] = sample + DIFFUSER_GAIN * output;
        indices[stage] = pos + 1 == buffer.length ? 0 : pos + 1;
        return output;
    }

    private static float limitMix(float drySample, float dryGain, float wetSample, float wetGain) {
        float mixed = drySample * dryGain + wetSample * wetGain;
        float magnitude = Math.abs(mixed);
        if (magnitude <= LIMIT_THRESHOLD) return mixed;
        // Soft knee: no per-sample gain pumping on the dry signal; peaks approach the ceiling smoothly.
        float knee = LIMIT_CEILING - LIMIT_THRESHOLD;
        float over = magnitude - LIMIT_THRESHOLD;
        float limited = LIMIT_THRESHOLD + knee * over / (over + knee);
        return Math.copySign(Math.min(LIMIT_CEILING, limited), mixed);
    }

    private void clearEffectState() {
        resetWetRamp();
        currentFeedback = -1f;
        currentDamping = -1f;
        hpInL = hpOutL = hpInR = hpOutR = 0f;
        Arrays.fill(combWriteLeft, 0);
        Arrays.fill(combWriteRight, 0);
        Arrays.fill(diffuserWriteLeft, 0);
        Arrays.fill(diffuserWriteRight, 0);
        Arrays.fill(dampLeft, 0f);
        Arrays.fill(dampRight, 0f);
        preDelayWrite = 0;
        if (preDelayLeft.length > 0) Arrays.fill(preDelayLeft, 0f);
        if (preDelayRight.length > 0) Arrays.fill(preDelayRight, 0f);
        for (int line = 0; line < LINES; line++) {
            if (combLeft[line] != null) Arrays.fill(combLeft[line], 0f);
            if (combRight[line] != null) Arrays.fill(combRight[line], 0f);
        }
        for (int stage = 0; stage < DIFFUSERS; stage++) {
            if (diffuserLeft[stage] != null) Arrays.fill(diffuserLeft[stage], 0f);
            if (diffuserRight[stage] != null) Arrays.fill(diffuserRight[stage], 0f);
        }
    }

    @Override protected void onReset() {
        clearEffectState();
        processingLastBuffer = false;
    }
}
