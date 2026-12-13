package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

@UnstableApi
public class CrossfadeGainAudioProcessorTest {
    @Test public void gainChangesAreRampedOnTheAudioThread() throws Exception {
        CrossfadeGainAudioProcessor processor = new CrossfadeGainAudioProcessor();
        processor.setGain(1f);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_16BIT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());

        processor.setGain(0f);
        ByteBuffer first = constantPcm16(80, 12000);
        processor.queueInput(first);
        ByteBuffer faded = processor.getOutput().order(ByteOrder.nativeOrder());
        short firstFrame = faded.getShort();
        faded.getShort();
        short lastFrame = 0;
        while (faded.remaining() >= 4) {
            lastFrame = faded.getShort();
            faded.getShort();
        }
        assertTrue("la ganancia baja progresivamente, no a saltos", firstFrame < 12000 && firstFrame > 0);
        assertTrue("el final del bloque queda más atenuado que el inicio", lastFrame < firstFrame);

        processor.setGain(1f);
        processor.queueInput(constantPcm16(800, 12000));
        ByteBuffer restored = processor.getOutput().order(ByteOrder.nativeOrder());
        short restoredFirst = restored.getShort();
        assertTrue("la recuperación también es gradual", restoredFirst > 0 && restoredFirst < 12000);
        restored.position(restored.limit() - 4);
        assertEquals(12000, restored.getShort());
    }

    @Test public void supportsFloatPcmAndClampsTargetGain() throws Exception {
        CrossfadeGainAudioProcessor processor = new CrossfadeGainAudioProcessor();
        processor.setGain(2f);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        ByteBuffer input = ByteBuffer.allocateDirect(8).order(ByteOrder.nativeOrder());
        input.putFloat(.25f).putFloat(-.25f).flip();
        processor.queueInput(input);
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        assertEquals(.25f, output.getFloat(), 0.0001f);
        assertEquals(-.25f, output.getFloat(), 0.0001f);
    }

    @Test public void appliesPreampAndSoftLimitsTheMaximumInsteadOfClipping() throws Exception {
        CrossfadeGainAudioProcessor moderate = configuredFloat(6f);
        moderate.queueInput(floatStereo(.1f));
        ByteBuffer boosted = moderate.getOutput().order(ByteOrder.nativeOrder());
        assertEquals("+6 dB should audibly raise quiet PCM", .1f * (float) Math.pow(10, 6.0 / 20.0), boosted.getFloat(), .001f);

        CrossfadeGainAudioProcessor maximum = configuredFloat(12f);
        maximum.queueInput(floatStereo(.8f));
        ByteBuffer limited = maximum.getOutput().order(ByteOrder.nativeOrder());
        float peak = Math.abs(limited.getFloat());
        assertTrue("+12 dB must stay below full-scale clipping", peak <= .98f);
        assertTrue("the limiter should preserve a strong but bounded signal", peak > .95f);
    }

    @Test public void replacesNonFiniteFloatSamplesWithSilence() throws Exception {
        CrossfadeGainAudioProcessor processor = configuredFloat(0f);
        ByteBuffer input = ByteBuffer.allocateDirect(16).order(ByteOrder.nativeOrder());
        input.putFloat(Float.NaN).putFloat(Float.POSITIVE_INFINITY);
        input.putFloat(Float.NEGATIVE_INFINITY).putFloat(.5f).flip();
        processor.queueInput(input);

        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        assertEquals(0f, output.getFloat(), 0f);
        assertEquals(0f, output.getFloat(), 0f);
        assertEquals(0f, output.getFloat(), 0f);
        assertEquals(.5f, output.getFloat(), .001f);
    }

    @Test public void ignoresNonFinitePreampAndMutesNonFiniteCrossfadeTargets() throws Exception {
        CrossfadeGainAudioProcessor safePreamp = new CrossfadeGainAudioProcessor();
        safePreamp.setPreampDb(Float.NaN);
        safePreamp.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        safePreamp.flush(new AudioProcessor.StreamMetadata.Builder().build());
        safePreamp.queueInput(floatStereo(.25f));
        assertEquals(.25f, safePreamp.getOutput().order(ByteOrder.nativeOrder()).getFloat(), .001f);

        CrossfadeGainAudioProcessor safeGain = new CrossfadeGainAudioProcessor();
        safeGain.setGain(Float.NaN);
        safeGain.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        safeGain.flush(new AudioProcessor.StreamMetadata.Builder().build());
        safeGain.queueInput(floatStereo(.25f));
        assertEquals(0f, safeGain.getOutput().order(ByteOrder.nativeOrder()).getFloat(), 0f);
    }

    private static CrossfadeGainAudioProcessor configuredFloat(float preampDb) throws Exception {
        CrossfadeGainAudioProcessor processor = new CrossfadeGainAudioProcessor();
        processor.setPreampDb(preampDb);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static ByteBuffer floatStereo(float value) {
        ByteBuffer input = ByteBuffer.allocateDirect(8).order(ByteOrder.nativeOrder());
        input.putFloat(value).putFloat(value);
        input.flip();
        return input;
    }

    private static ByteBuffer constantPcm16(int frames, int value) {
        ByteBuffer input = ByteBuffer.allocateDirect(frames * 4).order(ByteOrder.nativeOrder());
        for (int i = 0; i < frames; i++) input.putShort((short) value).putShort((short) value);
        input.flip();
        return input;
    }
}
