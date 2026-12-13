package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

/** Filtro de agudos del Mezclador: bypass intacto en 0 y atenuación de agudos en 1. */
@UnstableApi
public class MixFilterAudioProcessorTest {

    private static MixFilterAudioProcessor stereo(int sampleRate) throws Exception {
        MixFilterAudioProcessor processor = new MixFilterAudioProcessor();
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(sampleRate, 2, C.ENCODING_PCM_16BIT);
        AudioProcessor.AudioFormat out = processor.configure(format);
        assertEquals(2, out.channelCount);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static short[] drive(MixFilterAudioProcessor processor, short[] stereo) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(stereo.length * 2).order(ByteOrder.nativeOrder());
        for (short v : stereo) buffer.putShort(v);
        buffer.flip();
        processor.queueInput(buffer);
        ByteBuffer out = processor.getOutput();
        short[] samples = new short[stereo.length];
        int i = 0;
        while (out.remaining() >= 2 && i < samples.length) samples[i++] = out.getShort();
        return samples;
    }

    private static short[] alternating(int frames) {
        short[] stereo = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            short level = (short) (i % 2 == 0 ? 12000 : -12000); // la frecuencia más alta posible
            stereo[i * 2] = level;
            stereo[i * 2 + 1] = level;
        }
        return stereo;
    }

    @Test
    public void blendZeroIsBitTransparentBypass() throws Exception {
        MixFilterAudioProcessor processor = stereo(44100);
        processor.setBlend(0f);
        short[] input = alternating(200);
        short[] out = drive(processor, input);
        for (int i = 0; i < input.length; i++) assertEquals("bypass bit-transparente", input[i], out[i]);
    }

    @Test
    public void fullBlendAttenuatesHighFrequencies() throws Exception {
        MixFilterAudioProcessor processor = stereo(44100);
        processor.setBlend(1f);
        short[] out = drive(processor, alternating(4096));
        // Estado estacionario: la señal alterna ±12000 pero el polo sólo sigue ~fraction.
        long peak = 0;
        for (int i = 2000; i < 4000; i++) peak = Math.max(peak, Math.abs(out[i]));
        assertTrue("agudos fuertemente atenuados con blend al máximo", peak < 3000);
    }

    @Test
    public void midBlendKeepsPartOfTheSparkle() throws Exception {
        MixFilterAudioProcessor processor = stereo(44100);
        processor.setBlend(0.5f);
        short[] out = drive(processor, alternating(4096));
        long peak = 0;
        for (int i = 2000; i < 4000; i++) peak = Math.max(peak, Math.abs(out[i]));
        assertTrue("mezcla intermedia conserva algo de brillo", peak > 6000 && peak < 12000);
    }

    @Test
    public void highPassBlendKillsTheBassNotTheAir() throws Exception {
        // Seno de 100 Hz: con el pasa-altos de DJ casi todo el bajo desaparece.
        MixFilterAudioProcessor processor = stereo(44100);
        processor.setHpBlend(1f);
        int frames = 44100;
        short[] sine = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            short v = (short) (Math.sin(2 * Math.PI * 100.0 * i / 44100.0) * 20000);
            sine[i * 2] = v; sine[i * 2 + 1] = v;
        }
        short[] out = drive(processor, sine);
        double inRms = 0, outRms = 0; int n = 0;
        for (int i = 4410 * 2; i < frames * 2; i += 2) { // tras el asentado del polo
            inRms += (double) sine[i] * sine[i]; outRms += (double) out[i] * out[i]; n++;
        }
        inRms = Math.sqrt(inRms / n); outRms = Math.sqrt(outRms / n);
        assertTrue("el bajo de 100 Hz queda mayormente fuera (" + outRms / inRms + ")", outRms < inRms * 0.5);
    }

    @Test
    public void highPassZeroKeepsTheSignalBitTransparent() throws Exception {
        MixFilterAudioProcessor processor = stereo(44100);
        processor.setHpBlend(0f);
        processor.setBlend(0f);
        short[] input = alternating(3000);
        short[] out = drive(processor, input);
        for (int i = 0; i < input.length; i++) assertEquals("0/0 sigue bit-transparente", input[i], out[i]);
    }

    @Test
    public void cutoffCoefficientIsStable() {
        double alpha = MixFilterAudioProcessor.poleAlpha(44100, MixFilterAudioProcessor.CUTOFF_HZ);
        assertTrue(alpha > 0 && alpha < 1);
        // A 44.1 kHz el corte de 2.4 kHz da un coeficiente moderado pero perceptible.
        assertEquals(0.2548, alpha, 0.005);
    }

    @Test
    public void monoContentStaysUntouched() throws Exception {
        MixFilterAudioProcessor processor = new MixFilterAudioProcessor();
        processor.setBlend(1f);
        processor.configure(new AudioProcessor.AudioFormat(44100, 1, C.ENCODING_PCM_16BIT));
        assertTrue("mono queda inactivo", !processor.isActive());
    }
}
