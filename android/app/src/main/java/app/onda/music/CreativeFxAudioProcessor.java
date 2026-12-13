package app.onda.music;

import androidx.annotation.NonNull;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Real-time creative effects for stereo PCM: submarine, radio and vinyl. */
@UnstableApi
public final class CreativeFxAudioProcessor extends BaseAudioProcessor {
    public static final int OFF = 0;
    public static final int SUBMARINE = 1;
    public static final int RADIO = 2;
    public static final int VINYL = 3;

    private volatile int selectedType = OFF;
    private volatile float selectedAmount = 0.75f;
    private int sampleRate = 44100;
    private int encoding = C.ENCODING_INVALID;
    private float lowL, lowR;
    private float radioInputL, radioInputR, radioHighL, radioHighR, radioLowL, radioLowR;
    private double phase;

    /** Amount is a dry/wet blend from 0 to 1. */
    public void update(int type, float amount) {
        selectedType = Math.max(OFF, Math.min(VINYL, type));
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
            out.put(inputBuffer);
            out.flip();
            return;
        }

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
        double phaseStep = 2.0 * Math.PI * 0.32 / sampleRate;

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
        out.flip();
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
        lowL = lowR = 0f;
        radioInputL = radioInputR = radioHighL = radioHighR = radioLowL = radioLowR = 0f;
        phase = 0;
        encoding = C.ENCODING_INVALID;
    }
}
