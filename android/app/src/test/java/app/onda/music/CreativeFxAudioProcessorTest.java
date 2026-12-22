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
public class CreativeFxAudioProcessorTest {
    private static CreativeFxAudioProcessor configured(int type, float amount, int encoding) throws Exception {
        CreativeFxAudioProcessor processor = new CreativeFxAudioProcessor();
        processor.update(type, amount);
        processor.configure(new AudioProcessor.AudioFormat(48000, 2, encoding));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static ByteBuffer pcm(short[] samples) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(samples.length * 2).order(ByteOrder.nativeOrder());
        for (short sample : samples) buffer.putShort(sample);
        buffer.flip();
        return buffer;
    }

    private static double sineRms(int type, int frequencyHz) throws Exception {
        int sampleRate = 48000;
        int frames = sampleRate;
        short[] samples = new short[frames * 2];
        for (int frame = 0; frame < frames; frame++) {
            short sample = (short) Math.round(Math.sin(2 * Math.PI * frequencyHz * frame / sampleRate) * 12000);
            samples[frame * 2] = sample;
            samples[frame * 2 + 1] = sample;
        }
        CreativeFxAudioProcessor processor = configured(type, 1f, C.ENCODING_PCM_16BIT);
        processor.queueInput(pcm(samples));
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        double sum = 0;
        int count = 0;
        for (int frame = 4000; frame < frames; frame++) {
            double value = output.getShort() / 32768.0;
            output.getShort();
            sum += value * value;
            count++;
        }
        return Math.sqrt(sum / count);
    }

    @Test public void offAndZeroAmountAreBitExact() throws Exception {
        short[] input = {Short.MIN_VALUE, Short.MAX_VALUE, -1, 0, 1234, -5678};
        for (CreativeFxAudioProcessor processor : new CreativeFxAudioProcessor[]{
                configured(CreativeFxAudioProcessor.OFF, 1f, C.ENCODING_PCM_16BIT),
                configured(CreativeFxAudioProcessor.RADIO, 0f, C.ENCODING_PCM_16BIT)}) {
            processor.queueInput(pcm(input));
            ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
            for (short sample : input) assertEquals(sample, output.getShort());
        }
    }

    @Test public void submarineStronglyMufflesHighFrequencies() throws Exception {
        double low = sineRms(CreativeFxAudioProcessor.SUBMARINE, 200);
        double high = sineRms(CreativeFxAudioProcessor.SUBMARINE, 5000);
        assertTrue("el filtro submarino debe conservar graves y amortiguar agudos", high < low * 0.45);
    }

    @Test public void radioKeepsTheMidBandAndReducesBassAndTreble() throws Exception {
        double bass = sineRms(CreativeFxAudioProcessor.RADIO, 80);
        double mid = sineRms(CreativeFxAudioProcessor.RADIO, 1000);
        double treble = sineRms(CreativeFxAudioProcessor.RADIO, 12000);
        assertTrue("radio debe recortar graves", bass < mid * 0.6);
        assertTrue("radio debe acotar agudos", treble < mid * 0.8);
    }

    @Test public void allEffectsSupportFloatPcmWithoutClipping() throws Exception {
        for (int type : new int[]{CreativeFxAudioProcessor.SUBMARINE,
                CreativeFxAudioProcessor.RADIO, CreativeFxAudioProcessor.VINYL}) {
            CreativeFxAudioProcessor processor = configured(type, 1f, C.ENCODING_PCM_FLOAT);
            ByteBuffer input = ByteBuffer.allocateDirect(4096 * 8).order(ByteOrder.nativeOrder());
            for (int frame = 0; frame < 4096; frame++) input.putFloat(.98f).putFloat(-.98f);
            input.flip();
            processor.queueInput(input);
            ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
            while (output.remaining() >= 8) {
                float left = output.getFloat();
                float right = output.getFloat();
                assertTrue("salida izquierda acotada", left >= -1f && left <= 1f);
                assertTrue("salida derecha acotada", right >= -1f && right <= 1f);
            }
        }
    }

    private static short[] process(CreativeFxAudioProcessor processor, short[] samples) {
        processor.queueInput(pcm(samples));
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        short[] result = new short[output.remaining() / 2];
        for (int i = 0; i < result.length; i++) result[i] = output.getShort();
        return result;
    }

    @Test public void echoRepeatsAnImpulseAfterItsDelay() throws Exception {
        short[] impulse = new short[48000 * 2];
        impulse[0] = 20000; impulse[1] = 20000;
        short[] out = process(configured(CreativeFxAudioProcessor.ECHO, 1f, C.ENCODING_PCM_16BIT), impulse);
        int leftDelay = (int) Math.round(48000 * CreativeFxAudioProcessor.ECHO_LEFT_MS / 1000.0);
        int peak = 0;
        for (int f = leftDelay - 4; f < leftDelay + 400; f++) peak = Math.max(peak, Math.abs(out[2 * f]));
        assertTrue("el eco debe sonar", peak > 1500);
        for (int f = 200; f < leftDelay - 50; f++) assertEquals(0, out[2 * f], 2);
    }

    @Test public void switchingEffectsDoesNotReplayAnOldEcho() throws Exception {
        CreativeFxAudioProcessor processor = configured(CreativeFxAudioProcessor.ECHO, 1f, C.ENCODING_PCM_16BIT);
        short[] impulse = new short[2400 * 2];
        impulse[0] = 20000; impulse[1] = 20000;
        process(processor, impulse);
        processor.update(CreativeFxAudioProcessor.OFF, 1f);
        process(processor, new short[480 * 2]);
        processor.update(CreativeFxAudioProcessor.ECHO, 1f);
        short[] out = process(processor, new short[48000 * 2]);
        for (short sample : out) assertEquals(0, sample, 1);
    }

    @Test public void tremoloMakesTheVolumeBeat() throws Exception {
        short[] tone = new short[48000 * 2];
        for (int f = 0; f < 48000; f++) { tone[2 * f] = 10000; tone[2 * f + 1] = 10000; }
        short[] out = process(configured(CreativeFxAudioProcessor.TREMOLO, 1f, C.ENCODING_PCM_16BIT), tone);
        int min = Integer.MAX_VALUE, max = 0;
        for (int f = 0; f < 48000; f++) { min = Math.min(min, out[2 * f]); max = Math.max(max, out[2 * f]); }
        assertTrue(max > 9500);
        assertTrue(min < 4500);
    }

    @Test public void lofiAndChorusStayInRangeAndChangeTheSound() throws Exception {
        short[] tone = new short[48000 * 2];
        for (int f = 0; f < 48000; f++) {
            short v = (short) Math.round(Math.sin(2 * Math.PI * 3000 * f / 48000.0) * 30000);
            tone[2 * f] = v; tone[2 * f + 1] = v;
        }
        for (int type : new int[]{CreativeFxAudioProcessor.LOFI, CreativeFxAudioProcessor.CHORUS}) {
            short[] out = process(configured(type, 1f, C.ENCODING_PCM_16BIT), tone);
            assertEquals(tone.length, out.length);
            int differences = 0;
            for (int i = 4800; i < out.length; i++) if (Math.abs(out[i] - tone[i]) > 500) differences++;
            assertTrue("el efecto " + type + " debe cambiar el sonido", differences > 1000);
        }
    }

    @Test public void readFractionalInterpolates() {
        float[] ring = {0f, 1f, 2f, 3f};
        assertEquals(1.5f, CreativeFxAudioProcessor.readFractional(ring, 3, 1.5), 1e-6);
        assertEquals(3f, CreativeFxAudioProcessor.readFractional(ring, 1, 2), 1e-6);
    }
}
