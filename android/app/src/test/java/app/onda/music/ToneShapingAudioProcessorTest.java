package app.onda.music;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

@UnstableApi
public class ToneShapingAudioProcessorTest {
    private static ToneShapingAudioProcessor configured(float bass, float presence, float width, float balance, boolean leveler) throws Exception {
        ToneShapingAudioProcessor processor = new ToneShapingAudioProcessor();
        processor.update(bass, presence, width, balance, leveler);
        processor.configure(new AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static short[] run(ToneShapingAudioProcessor processor, short[] samples) {
        ByteBuffer in = ByteBuffer.allocateDirect(samples.length * 2).order(ByteOrder.nativeOrder());
        for (short s : samples) in.putShort(s);
        in.flip();
        processor.queueInput(in);
        ByteBuffer out = processor.getOutput().order(ByteOrder.nativeOrder());
        short[] result = new short[out.remaining() / 2];
        for (int i = 0; i < result.length; i++) result[i] = out.getShort();
        return result;
    }

    private static short[] stereo(int frames, double freq, double leftAmp, double rightAmp) {
        short[] s = new short[frames * 2];
        for (int f = 0; f < frames; f++) {
            double v = Math.sin(2 * Math.PI * freq * f / 48000.0);
            s[2 * f] = (short) Math.round(v * leftAmp);
            s[2 * f + 1] = (short) Math.round(v * rightAmp);
        }
        return s;
    }

    private static double rms(short[] s, int channel, int skipFrames) {
        double sum = 0; int n = 0;
        for (int i = skipFrames * 2 + channel; i < s.length; i += 2) { sum += (double) s[i] * s[i]; n++; }
        return Math.sqrt(sum / n);
    }

    @Test public void neutralIsBitTransparent() throws Exception {
        short[] input = stereo(4800, 440, 12000, -9000);
        assertArrayEquals(input, run(configured(0, 0, 1, 0, false), input));
    }

    @Test public void monoWidthCollapsesChannels() throws Exception {
        short[] out = run(configured(0, 0, 0, 0, false), stereo(4800, 440, 10000, 0));
        for (int f = 0; f < 4800; f++) assertEquals(out[2 * f], out[2 * f + 1], 1);
    }

    @Test public void balanceSilencesTheOppositeSide() throws Exception {
        short[] out = run(configured(0, 0, 1, 1f, false), stereo(4800, 440, 10000, 10000));
        assertTrue(rms(out, 0, 0) < 1);
        assertTrue(rms(out, 1, 0) > 6000);
    }

    @Test public void bassBoostRaisesLowsButNotHighs() throws Exception {
        double lowIn = rms(stereo(48000, 60, 6000, 6000), 0, 4800);
        double lowOut = rms(run(configured(8, 0, 1, 0, false), stereo(48000, 60, 6000, 6000)), 0, 4800);
        double highOut = rms(run(configured(8, 0, 1, 0, false), stereo(48000, 8000, 6000, 6000)), 0, 4800);
        assertTrue("graves +" + lowOut / lowIn, lowOut > lowIn * 1.8);
        assertEquals(lowIn, highOut, lowIn * 0.08);
    }

    @Test public void limiterNeverClipsAndLevelerEvensDynamics() throws Exception {
        short[] loud = run(configured(10, 6, 2, 0, false), stereo(48000, 80, 32000, -32000));
        for (short s : loud) assertTrue(Math.abs((int) s) <= 32767);
        assertTrue(ToneShapingAudioProcessor.compressorGain(0.01) > ToneShapingAudioProcessor.compressorGain(0.9));
        double quietGainDb = 20 * Math.log10(ToneShapingAudioProcessor.compressorGain(0.01));
        assertEquals(6.0, quietGainDb, 0.01);
    }

    private static ToneShapingAudioProcessor configuredFull(float treble, float vocal) throws Exception {
        ToneShapingAudioProcessor processor = new ToneShapingAudioProcessor();
        processor.update(0, 0, 1, 0, false, treble, vocal);
        processor.configure(new AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    @Test public void vocalCutRemovesCenterButKeepsSidesAndBass() throws Exception {
        // Voz al centro (1 kHz, igual en ambos lados): casi desaparece.
        short[] center = run(configuredFull(0, 1), stereo(9600, 1000, 10000, 10000));
        assertTrue(rms(center, 0, 2400) < 10000 / Math.sqrt(2) * 0.15);
        // Instrumento a un lado (1 kHz solo a la izquierda): sigue sonando.
        short[] side = run(configuredFull(0, 1), stereo(9600, 1000, 10000, 0));
        assertTrue(rms(side, 0, 2400) > 10000 / Math.sqrt(2) * 0.4);
        // Bombo al centro (50 Hz): se conserva.
        short[] bass = run(configuredFull(0, 1), stereo(9600, 50, 10000, 10000));
        assertTrue(rms(bass, 0, 4800) > 10000 / Math.sqrt(2) * 0.8);
    }

    @Test public void trebleBoostsHighsOnly() throws Exception {
        short[] high = run(configuredFull(6, 0), stereo(9600, 12000, 4000, 4000));
        short[] low = run(configuredFull(6, 0), stereo(9600, 200, 4000, 4000));
        double flat = 4000 / Math.sqrt(2);
        assertTrue(rms(high, 0, 2400) > flat * 1.6);
        assertEquals(flat, rms(low, 0, 2400), flat * 0.08);
    }
}
