package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import java.util.Arrays;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

@UnstableApi
public class ReverbAudioProcessorTest {
    private static ReverbAudioProcessor configured(int type, float amount) throws Exception {
        ReverbAudioProcessor processor = new ReverbAudioProcessor();
        processor.update(type, amount);
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_16BIT);
        processor.configure(format);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static ByteBuffer pcm(short[] values) {
        ByteBuffer input = ByteBuffer.allocateDirect(values.length * 2).order(ByteOrder.nativeOrder());
        for (short value : values) input.putShort(value);
        input.flip();
        return input;
    }

    @Test public void bypassIsBitExactWhenOff() throws Exception {
        ReverbAudioProcessor processor = configured(ReverbAudioProcessor.OFF, 1f);
        short[] samples = new short[80];
        for (int i = 0; i < samples.length; i++) samples[i] = (short) (i * 311 - 12000);
        processor.queueInput(pcm(samples));
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        for (short sample : samples) assertEquals(sample, output.getShort());
    }

    @Test public void presetsProduceAPerceptibleReverbTailAfterAnImpulse() throws Exception {
        int[] presets = {ReverbAudioProcessor.ROOM, ReverbAudioProcessor.HALL,
                ReverbAudioProcessor.PLATE, ReverbAudioProcessor.CHURCH, ReverbAudioProcessor.STUDIO,
                ReverbAudioProcessor.CAVE, ReverbAudioProcessor.SPACE};
        short[][] rendered = new short[presets.length][];
        for (int presetIndex = 0; presetIndex < presets.length; presetIndex++) {
            ReverbAudioProcessor processor = configured(presets[presetIndex], .45f);
            short[] input = new short[5000 * 2];
            input[0] = 10000; input[1] = 10000;
            processor.queueInput(pcm(input));
            ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
            rendered[presetIndex] = new short[input.length];
            int peak = 0;
            for (int i = 0; i < rendered[presetIndex].length; i++) {
                short sample = output.getShort();
                rendered[presetIndex][i] = sample;
                if (i >= 100 * 2) peak = Math.max(peak, Math.abs((int) sample));
            }
            assertTrue("preset " + presets[presetIndex] + " debe dejar una cola claramente presente", peak > 150);
        }
        for (int a = 0; a < rendered.length; a++) {
            for (int b = a + 1; b < rendered.length; b++) {
                assertFalse("cada preset debe producir una respuesta temporal distinta",
                        Arrays.equals(rendered[a], rendered[b]));
            }
        }
    }

    @Test public void reverbKeepsTheDrySignalPresentAndDoesNotAddWetGainToIt() throws Exception {
        ReverbAudioProcessor processor = configured(ReverbAudioProcessor.HALL, .45f);
        processor.queueInput(pcm(new short[]{12000, -12000, 0, 0, 0, 0, 0, 0}));
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        short firstLeft = output.getShort();
        short firstRight = output.getShort();
        assertTrue("la señal seca debe conservarse sin un salto de volumen", firstLeft > 11000 && firstLeft <= 12000);
        assertTrue("el canal derecho conserva polaridad y nivel", firstRight < -11000 && firstRight >= -12000);
    }

    @Test public void reverbProcessesFloatPcmInsteadOfSilentlyBypassingIt() throws Exception {
        ReverbAudioProcessor processor = new ReverbAudioProcessor();
        processor.update(ReverbAudioProcessor.ROOM, .45f);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        ByteBuffer input = ByteBuffer.allocateDirect(5000 * 8).order(ByteOrder.nativeOrder());
        input.putFloat(.3f).putFloat(.3f);
        for (int i = 1; i < 5000; i++) input.putFloat(0).putFloat(0);
        input.flip();
        processor.queueInput(input);
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        float tailPeak = 0;
        for (int frame = 0; frame < 5000; frame++) {
            float left = output.getFloat(), right = output.getFloat();
            if (frame > 8) tailPeak = Math.max(tailPeak, Math.max(Math.abs(left), Math.abs(right)));
        }
        assertTrue("PCM float debe conservar una cola de reverb", tailPeak > .001f);
    }

    @Test public void floatSamplesAreSanitizedAndNeverEmitNanOrOutOfRangeValues() throws Exception {
        ReverbAudioProcessor processor = new ReverbAudioProcessor();
        processor.update(ReverbAudioProcessor.ROOM, .45f);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        ByteBuffer input = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder());
        input.putFloat(Float.NaN).putFloat(Float.POSITIVE_INFINITY);
        input.putFloat(Float.NEGATIVE_INFINITY).putFloat(1.5f);
        input.flip();
        processor.queueInput(input);
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        while (output.hasRemaining()) {
            float sample = output.getFloat();
            assertTrue("la salida no puede contener NaN/infinito", !Float.isNaN(sample) && !Float.isInfinite(sample));
            assertTrue("la salida float queda limitada", Math.abs(sample) <= 1f);
        }
    }

    @Test public void limiterLeavesOrdinaryDryLevelAloneAndRoundsHotPeaks() throws Exception {
        ReverbAudioProcessor processor = new ReverbAudioProcessor();
        processor.update(ReverbAudioProcessor.HALL, .45f);
        processor.configure(new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        ByteBuffer input = ByteBuffer.allocateDirect(16).order(ByteOrder.nativeOrder());
        input.putFloat(.5f).putFloat(.5f).putFloat(1f).putFloat(1f);
        input.flip();
        processor.queueInput(input);
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        assertEquals("por debajo de la rodilla, la señal seca conserva su nivel", .5f, output.getFloat(), .00001f);
        assertEquals(.5f, output.getFloat(), .00001f);
        float hotLeft = output.getFloat();
        float hotRight = output.getFloat();
        assertTrue("el pico alto se redondea sin recorte duro", hotLeft > .94f && hotLeft < .98f);
        assertTrue("el canal derecho recibe el mismo límite suave", hotRight > .94f && hotRight < .98f);
    }

    @Test public void disablingReverbClearsItsFrozenTailAndKeepsBypassBitExact() throws Exception {
        ReverbAudioProcessor processor = configured(ReverbAudioProcessor.HALL, .45f);
        short[] impulse = new short[5000 * 2];
        impulse[0] = 12000;
        impulse[1] = 12000;
        processor.queueInput(pcm(impulse));
        ByteBuffer impulseOutput = processor.getOutput();
        while (impulseOutput.hasRemaining()) impulseOutput.get();

        processor.update(ReverbAudioProcessor.OFF, .45f);
        short[] bypass = new short[64 * 2];
        for (int i = 0; i < bypass.length; i++) bypass[i] = (short) (i * 127 - 3000);
        processor.queueInput(pcm(bypass));
        ByteBuffer bypassOutput = processor.getOutput().order(ByteOrder.nativeOrder());
        for (short sample : bypass) assertEquals("el bypass sigue siendo bit-exacto", sample, bypassOutput.getShort());

        processor.update(ReverbAudioProcessor.HALL, .45f);
        short[] silence = new short[3000 * 2];
        processor.queueInput(pcm(silence));
        ByteBuffer silenceOutput = processor.getOutput().order(ByteOrder.nativeOrder());
        while (silenceOutput.hasRemaining()) assertEquals("no reaparece la cola congelada", 0, silenceOutput.getShort());
    }

    @Test public void longestSettingsStayStableAndTheTailDiesOut() throws Exception {
        ReverbAudioProcessor processor = new ReverbAudioProcessor();
        processor.update(ReverbAudioProcessor.CHURCH, 1f, 1f, 0f, 1f);
        processor.configure(new AudioProcessor.AudioFormat(22050, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        java.util.Random random = new java.util.Random(7);
        float loudTail = 0f, lateTail = 0f;
        for (int block = 0; block < 60; block++) { // 60 × 0.25 s: 3 s de ruido y 12 s de silencio
            int frames = 22050 / 4;
            ByteBuffer input = ByteBuffer.allocateDirect(frames * 8).order(ByteOrder.nativeOrder());
            for (int i = 0; i < frames; i++) {
                float v = block < 12 ? (random.nextFloat() - .5f) * .6f : 0f;
                input.putFloat(v).putFloat(v);
            }
            input.flip();
            processor.queueInput(input);
            ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
            while (output.remaining() >= 4) {
                float sample = output.getFloat();
                assertTrue("sin NaN ni desborde", !Float.isNaN(sample) && Math.abs(sample) <= 1f);
                if (block == 12) loudTail = Math.max(loudTail, Math.abs(sample));
                if (block == 59) lateTail = Math.max(lateTail, Math.abs(sample));
            }
        }
        assertTrue("justo tras cortar, la cola de iglesia suena", loudTail > .01f);
        assertTrue("la cola se extingue: realimentación siempre estable", lateTail < loudTail * .01f);
    }
}
