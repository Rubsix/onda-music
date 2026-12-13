package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

/**
 * Modo "habitación realista" (opcional) del 8D: crossfeed de parlantes entre
 * oídos + reverberación amortiguada (los agudos mueren primero) con difusión
 * allpass. Debe sonar a sala de verdad, sin timbre metálico, sin romper el
 * bypass ni los formatos mono.
 */
@UnstableApi
public class SpatialRealismTest {

    private static Spatial8dAudioProcessor stereoRoom(int sampleRate, float roominess) throws Exception {
        Spatial8dAudioProcessor processor = new Spatial8dAudioProcessor();
        processor.update(false, 1.0f, 8f, roominess, true); // solo habitación, sin rotación
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(sampleRate, 2, C.ENCODING_PCM_16BIT);
        AudioProcessor.AudioFormat out = processor.configure(format);
        assertEquals(2, out.channelCount);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static ByteBuffer pcm(short[] samples) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(samples.length * 2).order(ByteOrder.nativeOrder());
        for (short s : samples) buffer.putShort(s);
        buffer.flip();
        return buffer;
    }

    private static short[] read(Spatial8dAudioProcessor processor, int bytes) {
        ByteBuffer buffer = processor.getOutput();
        short[] out = new short[bytes / 2];
        int i = 0;
        while (buffer.remaining() >= 2 && i < out.length) out[i++] = buffer.getShort();
        return out;
    }

    private static double rms(short[] samples, int from, int to, int channelOffset) {
        double sum = 0; int n = 0;
        for (int i = from; i < Math.min(to, samples.length - 1); i += 2) {
            double v = samples[i + channelOffset];
            sum += v * v; n++;
        }
        return n == 0 ? 0 : Math.sqrt(sum / n);
    }

    @Test
    public void crossfeedBleedsTheOppositeEarLikeSpeakers() throws Exception {
        Spatial8dAudioProcessor processor = stereoRoom(44100, 0f); // crossfeed puro, sin cola mojada
        int frames = 2400;
        short[] input = new short[frames * 2];
        input[0] = 20000; // impulso solo por la izquierda
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        boolean leftOut = false, rightCross = false;
        for (int i = 0; i < frames; i++) {
            if (Math.abs(out[i * 2]) > 500) leftOut = true;
            if (i > 4 && Math.abs(out[i * 2 + 1]) > 40) rightCross = true; // llega después y más débil
        }
        assertTrue("el canal del impulso se oye", leftOut);
        assertTrue("el oído contrario recibe el parlante cruzado (crossfeed)", rightCross);
        double leftPeakRms = rms(out, 0, frames * 2, 0);
        double rightPeakRms = rms(out, 0, frames * 2, 1);
        assertTrue("el lado cruzado es una fracción atenuada", rightPeakRms < leftPeakRms && rightPeakRms > 0);
    }

    @Test
    public void roomTailDecaysLikeARealSpace() throws Exception {
        Spatial8dAudioProcessor processor = stereoRoom(44100, 1f);
        int seconds = 2, frames = 44100 * seconds;
        short[] input = new short[frames * 2];
        input[0] = 24000; // un solo golpe: la sala debe responder y apagarse
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        double early = rms(out, (int) (0.05 * 44100) * 2, (int) (0.20 * 44100) * 2, 0);
        double late = rms(out, (int) (0.80 * 44100) * 2, (int) (1.60 * 44100) * 2, 0);
        assertTrue("la habitación deja cola audible", early > 4.0);
        assertTrue("la cola decae (nada de timbre metálico sostenido)", late < early * 0.65);
    }

    @Test
    public void loudInputNeverBlowsUpNeitherLeafsNaN() throws Exception {
        Spatial8dAudioProcessor processor = stereoRoom(44100, 1f);
        int frames = 44100;
        short[] input = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            short v = (short) ((i % 2 == 0) ? 31000 : -31000); // cuadrada brutal
            input[i * 2] = v; input[i * 2 + 1] = v;
        }
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        long different = 0;
        for (int i = 0; i < out.length; i++) {
            assertTrue("la salida sigue dentro del rango PCM", out[i] <= 32767 && out[i] >= -32768);
            if (Math.abs(out[i] - (i < input.length ? input[i] : 0)) > 1) different++;
        }
        assertTrue("el efecto realmente transforma la señal", different > out.length / 3);
    }

    @Test
    public void loudMusicStaysCleanNeverPoundsTheLimiter() throws Exception {
        Spatial8dAudioProcessor processor = stereoRoom(44100, 1f);
        int frames = 44100;
        short[] input = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            short v = (short) (Math.sin(2 * Math.PI * 220.0 * i / 44100.0) * 20000);
            input[i * 2] = v; input[i * 2 + 1] = v;
        }
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        int clipped = 0;
        for (short v : out) if (v == Short.MAX_VALUE || v == Short.MIN_VALUE) clipped++;
        assertTrue("la habitación no revienta contra el techo digital (" + clipped + ")", clipped < out.length / 100);
    }

    @Test
    public void roomTailIsUnmistakableBetweenPhrases() throws Exception {
        // Ráfagas cortas con silencio: entre frases debe quedar eco claro (≥10 % de la energía).
        Spatial8dAudioProcessor processor = stereoRoom(44100, 0.7f);
        int frames = 44100 * 2;
        short[] input = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            double phase = (i % 44100) / 44100.0;
            short v = (short) (phase < 0.10 ? Math.sin(2 * Math.PI * 1400.0 * i / 44100.0) * 18000 : 0);
            input[i * 2] = v; input[i * 2 + 1] = v;
        }
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        double during = rms(out, 0, 4410 * 2, 0);
        double tail = rms(out, 8820 * 2, 22050 * 2, 0);
        assertTrue("la cola suena entre frases (" + (tail / during) * 100 + "%)", tail > during * 0.10);
    }

    @Test
    public void everythingOffStaysBitTransparent() throws Exception {
        Spatial8dAudioProcessor processor = new Spatial8dAudioProcessor();
        processor.update(false, 0.8f, 8f, 0.4f, false);
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(48000, 2, C.ENCODING_PCM_16BIT);
        processor.configure(format);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        short[] input = new short[400];
        for (int i = 0; i < input.length; i++) input[i] = (short) (i * 111 - 22000);
        processor.queueInput(pcm(input));
        short[] out = read(processor, input.length * 2);
        for (int i = 0; i < input.length; i++) assertEquals(input[i], out[i]);
    }
}
