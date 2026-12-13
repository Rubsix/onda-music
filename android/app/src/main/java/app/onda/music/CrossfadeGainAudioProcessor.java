package app.onda.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Applies the crossfade gain on the audio thread and smooths scheduler jitter per sample frame. */
@UnstableApi
public final class CrossfadeGainAudioProcessor extends BaseAudioProcessor {
    private volatile float targetGain = 1f;
    private volatile float targetPreampGain = 1f;
    private float currentGain = 1f;
    private float rampTarget = 1f;
    private int rampFramesRemaining;
    private float currentPreampGain = 1f;
    private float rampPreampTarget = 1f;
    private int preampRampFramesRemaining;
    private int sampleRate = 44100;
    private int channelCount = 2;
    private boolean floatingPoint;

    public void setGain(float gain) {
        targetGain = Float.isFinite(gain) ? Math.max(0f, Math.min(1f, gain)) : 0f;
    }

    /** Apply the EQ preamp in PCM before limiting, rather than as a post-mix loudness effect. */
    public void setPreampDb(float decibels) {
        float safeDb = Float.isFinite(decibels) ? Math.max(-12f, Math.min(12f, decibels)) : 0f;
        targetPreampGain = (float) Math.pow(10.0, safeDb / 20.0);
    }

    @Override
    protected AudioFormat onConfigure(AudioFormat input) {
        if ((input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT)
                || input.channelCount < 1) return AudioFormat.NOT_SET;
        sampleRate = input.sampleRate;
        channelCount = input.channelCount;
        floatingPoint = input.encoding == C.ENCODING_PCM_FLOAT;
        return input;
    }

    @Override
    public void queueInput(ByteBuffer input) {
        if (!input.hasRemaining()) return;
        int bytesPerSample = floatingPoint ? 4 : 2;
        int bytesPerFrame = bytesPerSample * channelCount;
        ByteBuffer output = replaceOutputBuffer(input.remaining()).order(ByteOrder.nativeOrder());
        float selectedTarget = targetGain;
        float selectedPreamp = targetPreampGain;
        int smoothFrames = Math.max(1, sampleRate / 25); // 40 ms ramp masks irregular background ticks.
        while (input.remaining() >= bytesPerFrame) {
            if (Float.compare(selectedTarget, rampTarget) != 0) {
                rampTarget = selectedTarget;
                rampFramesRemaining = smoothFrames;
            }
            if (rampFramesRemaining > 0) {
                currentGain += (rampTarget - currentGain) / rampFramesRemaining;
                rampFramesRemaining--;
            } else {
                currentGain = rampTarget;
            }
            if (Float.compare(selectedPreamp, rampPreampTarget) != 0) {
                rampPreampTarget = selectedPreamp;
                preampRampFramesRemaining = smoothFrames;
            }
            if (preampRampFramesRemaining > 0) {
                currentPreampGain += (rampPreampTarget - currentPreampGain) / preampRampFramesRemaining;
                preampRampFramesRemaining--;
            } else {
                currentPreampGain = rampPreampTarget;
            }
            float combinedGain = currentGain * currentPreampGain;
            for (int channel = 0; channel < channelCount; channel++) {
                if (floatingPoint) {
                    output.putFloat(softLimit(input.getFloat() * combinedGain));
                } else {
                    int sample = Math.round(softLimit(input.getShort() / 32768f * combinedGain) * 32768f);
                    output.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, sample)));
                }
            }
        }
        // Preserve any incomplete trailing bytes instead of dropping malformed input.
        if (input.hasRemaining()) output.put(input);
        output.flip();
    }

    private static float softLimit(float sample) {
        if (!Float.isFinite(sample)) return 0f;
        float magnitude = Math.abs(sample);
        if (magnitude <= 0.90f) return sample;
        float over = magnitude - 0.90f;
        float limited = 0.90f + 0.08f * over / (0.08f + over);
        return Math.copySign(Math.min(0.98f, limited), sample);
    }

    @Override
    protected void onFlush() {
        currentGain = targetGain;
        rampTarget = targetGain;
        rampFramesRemaining = 0;
        currentPreampGain = targetPreampGain;
        rampPreampTarget = targetPreampGain;
        preampRampFramesRemaining = 0;
    }

    @Override
    protected void onReset() {
        currentGain = 1f;
        rampTarget = 1f;
        rampFramesRemaining = 0;
        targetGain = 1f;
        currentPreampGain = 1f;
        rampPreampTarget = 1f;
        preampRampFramesRemaining = 0;
        targetPreampGain = 1f;
        sampleRate = 44100;
        channelCount = 2;
        floatingPoint = false;
    }
}
