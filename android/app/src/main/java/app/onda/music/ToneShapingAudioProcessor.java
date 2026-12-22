package app.onda.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * «Carácter del sonido»: ajustes simples que no exigen tocar el ecualizador.
 *  · Refuerzo de graves: estante bajo (RBJ) a 100 Hz, 0..+10 dB.
 *  · Claridad de voces: campana a 3 kHz, 0..+6 dB.
 *  · Brillo: estante alto a 8 kHz, 0..+6 dB.
 *  · Quitar voz (karaoke): baja el centro de la mezcla por encima de 150 Hz, donde vive la voz;
 *    los graves del centro (bombo, bajo) y los lados se conservan.
 *  · Amplitud estéreo: matriz medio/lateral, 0 (mono) .. 1 (original) .. 2 (extra ancho).
 *  · Balance izquierda/derecha: −1..1.
 *  · Volumen parejo: compresor estéreo enlazado (−20 dBFS, 3:1) con ganancia de
 *    compensación, para que las partes bajas se oigan sin que las fuertes molesten.
 * Al final un limitador suave evita que los realces recorten.
 * Con todo neutro es bit-transparente (copia directa).
 */
@UnstableApi
public final class ToneShapingAudioProcessor extends BaseAudioProcessor {
    public static final float MAX_BASS_DB = 10f, MAX_PRESENCE_DB = 6f, MAX_WIDTH = 2f, MAX_TREBLE_DB = 6f;
    static final double BASS_HZ = 100, PRESENCE_HZ = 3000, PRESENCE_Q = 0.9, TREBLE_HZ = 8000, VOCAL_KEEP_BELOW_HZ = 150;
    /** Con Quitar voz al máximo queda un 8 % del centro: sin el hueco hueco de una resta total. */
    static final float VOCAL_MAX_CUT = 0.92f;
    static final float COMP_THRESHOLD_DB = -20f, COMP_RATIO = 3f, COMP_MAKEUP_DB = 6f;
    static final double COMP_ATTACK_MS = 10, COMP_RELEASE_MS = 250;
    static final float LIMIT_KNEE = 0.89f;

    private volatile float bassDb, presenceDb, width = 1f, balance, trebleDb, vocalCut;
    private volatile boolean leveler;
    private volatile int version;

    private int appliedVersion = -1;
    private int sampleRate = 44100;
    private int encoding = C.ENCODING_PCM_16BIT;
    private final Biquad bassL = new Biquad(), bassR = new Biquad(), presL = new Biquad(), presR = new Biquad();
    private final Biquad trebL = new Biquad(), trebR = new Biquad();
    /* Graves del centro que Quitar voz conserva (dos polos en cascada). */
    private double vocalAlpha;
    private float midLow1, midLow2;
    private double envelope;
    private double attackCoef, releaseCoef;
    private boolean wasActive;

    private static float clamp(float value, float min, float max, float fallback) {
        if (Float.isNaN(value) || Float.isInfinite(value)) value = fallback;
        return Math.max(min, Math.min(max, value));
    }

    /** Ajuste compartido con el hilo de audio; cambia en vivo. */
    public void update(float bassDbValue, float presenceDbValue, float widthValue, float balanceValue, boolean levelerValue) {
        update(bassDbValue, presenceDbValue, widthValue, balanceValue, levelerValue, 0f, 0f);
    }

    /** Igual que el anterior, con brillo (0..6 dB) y quitar voz (0..1). */
    public void update(float bassDbValue, float presenceDbValue, float widthValue, float balanceValue, boolean levelerValue,
                       float trebleDbValue, float vocalCutValue) {
        trebleDb = clamp(trebleDbValue, 0f, MAX_TREBLE_DB, 0f);
        vocalCut = clamp(vocalCutValue, 0f, 1f, 0f);
        bassDb = clamp(bassDbValue, 0f, MAX_BASS_DB, 0f);
        presenceDb = clamp(presenceDbValue, 0f, MAX_PRESENCE_DB, 0f);
        width = clamp(widthValue, 0f, MAX_WIDTH, 1f);
        balance = clamp(balanceValue, -1f, 1f, 0f);
        leveler = levelerValue;
        version++;
    }

    /** ¿Algún ajuste cambia el audio? */
    static boolean isNeutral(float bass, float presence, float width, float balance, boolean leveler) {
        return isNeutral(bass, presence, width, balance, leveler, 0f, 0f);
    }

    static boolean isNeutral(float bass, float presence, float width, float balance, boolean leveler, float treble, float vocal) {
        return bass < 0.05f && presence < 0.05f && Math.abs(width - 1f) < 0.01f && Math.abs(balance) < 0.01f && !leveler
                && treble < 0.05f && vocal < 0.01f;
    }

    @Override protected AudioFormat onConfigure(AudioFormat input) {
        if ((input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT) || input.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        encoding = input.encoding;
        sampleRate = input.sampleRate;
        attackCoef = Math.exp(-1.0 / (sampleRate * COMP_ATTACK_MS / 1000.0));
        releaseCoef = Math.exp(-1.0 / (sampleRate * COMP_RELEASE_MS / 1000.0));
        vocalAlpha = 1.0 - Math.exp(-2.0 * Math.PI * VOCAL_KEEP_BELOW_HZ / sampleRate);
        appliedVersion = -1;
        resetState();
        return input;
    }

    private void resetState() {
        bassL.reset(); bassR.reset(); presL.reset(); presR.reset(); trebL.reset(); trebR.reset();
        midLow1 = midLow2 = 0f;
        envelope = 0;
    }

    private void refreshCoefficients(float bass, float presence, float treble) {
        trebL.highShelf(sampleRate, TREBLE_HZ, treble); trebR.copyCoefficients(trebL);
        bassL.lowShelf(sampleRate, BASS_HZ, bass); bassR.copyCoefficients(bassL);
        presL.peaking(sampleRate, PRESENCE_HZ, PRESENCE_Q, presence); presR.copyCoefficients(presL);
    }

    /** Limitador de rodilla suave en [-1, 1]: lo normal queda intacto. */
    static float softLimit(float x) {
        float magnitude = Math.abs(x);
        if (magnitude <= LIMIT_KNEE) return x;
        float knee = 1f - LIMIT_KNEE;
        float limited = LIMIT_KNEE + knee * (magnitude - LIMIT_KNEE) / (magnitude - LIMIT_KNEE + knee);
        return Math.copySign(Math.min(1f, limited), x);
    }

    /** Ganancia del compresor (lineal) para un nivel de envolvente dado. */
    static double compressorGain(double envelopeLevel) {
        double makeup = Math.pow(10, COMP_MAKEUP_DB / 20.0);
        if (envelopeLevel <= 1e-6) return makeup;
        double levelDb = 20 * Math.log10(envelopeLevel);
        double over = levelDb - COMP_THRESHOLD_DB;
        double reductionDb = over > 0 ? over - over / COMP_RATIO : 0;
        return Math.pow(10, (COMP_MAKEUP_DB - reductionDb) / 20.0);
    }

    @Override public void queueInput(ByteBuffer input) {
        int remaining = input.remaining();
        if (remaining == 0) return;
        ByteBuffer out = replaceOutputBuffer(remaining).order(ByteOrder.nativeOrder());
        float bass = bassDb, presence = presenceDb, w = width, bal = balance, treble = trebleDb, vocal = vocalCut;
        boolean level = leveler;
        if (isNeutral(bass, presence, w, bal, level, treble, vocal)) {
            if (wasActive) resetState();
            wasActive = false;
            out.put(input);
            out.flip();
            return;
        }
        if (!wasActive) resetState();
        wasActive = true;
        int v = version;
        if (v != appliedVersion) { refreshCoefficients(bass, presence, treble); appliedVersion = v; }
        boolean useBass = bass >= 0.05f, usePresence = presence >= 0.05f, useTreble = treble >= 0.05f, useVocal = vocal >= 0.01f;
        float centerKeep = 1f - VOCAL_MAX_CUT * vocal;
        float vocalA = (float) vocalAlpha;
        float leftGain = bal > 0 ? 1f - bal : 1f, rightGain = bal < 0 ? 1f + bal : 1f;
        input.order(ByteOrder.nativeOrder());
        boolean floating = encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerFrame = floating ? 8 : 4;
        while (input.remaining() >= bytesPerFrame) {
            float l = floating ? input.getFloat() : input.getShort() / 32768f;
            float r = floating ? input.getFloat() : input.getShort() / 32768f;
            if (Float.isNaN(l)) l = 0f;
            if (Float.isNaN(r)) r = 0f;
            if (useBass) { l = bassL.process(l); r = bassR.process(r); }
            if (usePresence) { l = presL.process(l); r = presR.process(r); }
            if (useTreble) { l = trebL.process(l); r = trebR.process(r); }
            if (useVocal) {
                float mid = (l + r) * 0.5f, side = (l - r) * 0.5f;
                midLow1 += vocalA * (mid - midLow1);
                midLow2 += vocalA * (midLow1 - midLow2);
                float center = midLow2 + (mid - midLow2) * centerKeep;
                l = center + side; r = center - side;
            }
            if (Math.abs(w - 1f) >= 0.01f) {
                float mid = (l + r) * 0.5f, side = (l - r) * 0.5f * w;
                l = mid + side; r = mid - side;
            }
            l *= leftGain; r *= rightGain;
            if (level) {
                double peak = Math.max(Math.abs(l), Math.abs(r));
                double coef = peak > envelope ? attackCoef : releaseCoef;
                envelope = coef * envelope + (1 - coef) * peak;
                float gain = (float) compressorGain(envelope);
                l *= gain; r *= gain;
            }
            l = softLimit(l); r = softLimit(r);
            if (floating) { out.putFloat(l); out.putFloat(r); }
            else {
                out.putShort((short) Math.max(-32768, Math.min(32767, Math.round(l * 32767f))));
                out.putShort((short) Math.max(-32768, Math.min(32767, Math.round(r * 32767f))));
            }
        }
        out.flip();
    }

    @Override protected void onFlush() { resetState(); }
    @Override protected void onReset() { resetState(); appliedVersion = -1; wasActive = false; }

    /** Biquad RBJ (forma directa I) con coeficientes normalizados. */
    static final class Biquad {
        double b0 = 1, b1, b2, a1, a2;
        private double x1, x2, y1, y2;

        void reset() { x1 = x2 = y1 = y2 = 0; }
        void copyCoefficients(Biquad other) { b0 = other.b0; b1 = other.b1; b2 = other.b2; a1 = other.a1; a2 = other.a2; }

        void lowShelf(int rate, double freq, double gainDb) {
            double a = Math.pow(10, gainDb / 40.0), w0 = 2 * Math.PI * freq / rate;
            double cos = Math.cos(w0), alpha = Math.sin(w0) / 2 * Math.sqrt(2); // S = 1
            double sqrtA2alpha = 2 * Math.sqrt(a) * alpha;
            double a0 = (a + 1) + (a - 1) * cos + sqrtA2alpha;
            set(a * ((a + 1) - (a - 1) * cos + sqrtA2alpha) / a0,
                    2 * a * ((a - 1) - (a + 1) * cos) / a0,
                    a * ((a + 1) - (a - 1) * cos - sqrtA2alpha) / a0,
                    -2 * ((a - 1) + (a + 1) * cos) / a0,
                    ((a + 1) + (a - 1) * cos - sqrtA2alpha) / a0);
        }

        void highShelf(int rate, double freq, double gainDb) {
            double a = Math.pow(10, gainDb / 40.0), w0 = 2 * Math.PI * Math.min(freq, rate * 0.45) / rate;
            double cos = Math.cos(w0), alpha = Math.sin(w0) / 2 * Math.sqrt(2); // S = 1
            double sqrtA2alpha = 2 * Math.sqrt(a) * alpha;
            double a0 = (a + 1) - (a - 1) * cos + sqrtA2alpha;
            set(a * ((a + 1) + (a - 1) * cos + sqrtA2alpha) / a0,
                    -2 * a * ((a - 1) + (a + 1) * cos) / a0,
                    a * ((a + 1) + (a - 1) * cos - sqrtA2alpha) / a0,
                    2 * ((a - 1) - (a + 1) * cos) / a0,
                    ((a + 1) - (a - 1) * cos - sqrtA2alpha) / a0);
        }

        void peaking(int rate, double freq, double q, double gainDb) {
            double a = Math.pow(10, gainDb / 40.0), w0 = 2 * Math.PI * freq / rate;
            double cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
            double a0 = 1 + alpha / a;
            set((1 + alpha * a) / a0, -2 * cos / a0, (1 - alpha * a) / a0, -2 * cos / a0, (1 - alpha / a) / a0);
        }

        private void set(double nb0, double nb1, double nb2, double na1, double na2) { b0 = nb0; b1 = nb1; b2 = nb2; a1 = na1; a2 = na2; }

        float process(float x) {
            double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            return (float) y;
        }
    }
}
