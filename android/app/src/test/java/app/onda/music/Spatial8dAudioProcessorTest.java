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
 * Efecto 8D: el paneo circular debe abrir los canales alternando su energía, sin
 * perder la señal ni tocar los formatos mono. Probado en JVM dentro del CI.
 */
@UnstableApi
public class Spatial8dAudioProcessorTest {

    private static Spatial8dAudioProcessor stereo(int sampleRate, boolean enabled, float depth, float cycleSeconds) throws Exception {
        return stereo(sampleRate, enabled, depth, cycleSeconds, 0f, false);
    }

    private static Spatial8dAudioProcessor stereo(int sampleRate, boolean enabled, float depth, float cycleSeconds, float roominess) throws Exception {
        return stereo(sampleRate, enabled, depth, cycleSeconds, roominess, false);
    }

    private static Spatial8dAudioProcessor stereo(int sampleRate, boolean enabled, float depth, float cycleSeconds,
                                                   float roominess, boolean realism) throws Exception {
        Spatial8dAudioProcessor processor = new Spatial8dAudioProcessor();
        processor.update(enabled, depth, cycleSeconds, roominess, realism);
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(sampleRate, 2, C.ENCODING_PCM_16BIT);
        AudioProcessor.AudioFormat out = processor.configure(format);
        assertEquals(format.sampleRate, out.sampleRate);
        assertEquals(2, out.channelCount);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static ByteBuffer pcmShorts(short... samples) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(samples.length * 2).order(ByteOrder.nativeOrder());
        for (short s : samples) buffer.putShort(s);
        buffer.flip();
        return buffer;
    }

    private static short[] readShorts(ByteBuffer buffer, int totalBytes) {
        short[] samples = new short[totalBytes / 2];
        int i = 0;
        while (buffer.remaining() >= 2 && i < samples.length) samples[i++] = buffer.getShort();
        return samples;
    }

    @Test
    public void bypassDeliveredBitExactWhenDisabled() throws Exception {
        Spatial8dAudioProcessor processor = stereo(44100, false, 1.0f, 8f);
        assertTrue("estéreo sigue activo en el pipeline aunque el efecto esté apagado (cambio en caliente)", processor.isActive());
        short[] input = new short[200];
        for (int i = 0; i < input.length; i++) input[i] = (short) (i * 130 - 12000);
        processor.queueInput(pcmShorts(input));
        short[] out = readShorts(processor.getOutput(), input.length * 2);
        assertEquals(input.length, out.length);
        for (int i = 0; i < input.length; i++) assertEquals("bypass bit-transparente", input[i], out[i]);
    }

    @Test
    public void rotationFavorsEachChannelAlternately() throws Exception {
        int rate = 8000; // ciclo de 8 s → una vuelta = 64000 marcos estéreo
        Spatial8dAudioProcessor processor = stereo(rate, true, 1.0f, 8f);
        // Tono idéntico en ambos canales (los graves no giran): se mide qué canal gana.
        // Convenio: paneo = sin(ángulo) > 0 refuerza el derecho; < 0 el izquierdo.
        int block = 4400; // 0.06875 vueltas por bloque

        // Bloques 0..6 (0.0–0.48 vueltas): seno positivo → derecha más fuerte.
        for (int b = 0; b < 7; b++) {
            short[] out = pushBlock(processor, block);
            long sumL = 0, sumR = 0;
            for (int i = 0; i < out.length / 2; i++) { sumL += Math.abs(out[i * 2]); sumR += Math.abs(out[i * 2 + 1]); }
            assertTrue("tramo inicial del ciclo favorece el canal derecho (bloque " + b + ")", sumR > sumL * 1.05);
        }
        // Bloques 7..9 (0.48–0.68 vueltas): ya cruzado el centro → izquierda más fuerte.
        for (int b = 7; b < 10; b++) {
            short[] out = pushBlock(processor, block);
            long sumL = 0, sumR = 0;
            for (int i = 0; i < out.length / 2; i++) { sumL += Math.abs(out[i * 2]); sumR += Math.abs(out[i * 2 + 1]); }
            assertTrue("segunda media vuelta favorece el canal izquierdo (bloque " + b + ")", sumL > sumR * 1.05);
        }
    }

    private static short[] pushBlock(Spatial8dAudioProcessor processor, int frames) {
        short[] stereo = new short[frames * 2];
        // Onda cuadrada de 500 Hz a 8 kHz: medios, por encima del cruce de graves.
        for (int i = 0; i < frames; i++) {
            short v = (short) ((i / 8) % 2 == 0 ? 6000 : -6000);
            stereo[i * 2] = v; stereo[i * 2 + 1] = v;
        }
        processor.queueInput(pcmShorts(stereo));
        return readShorts(processor.getOutput(), stereo.length * 2);
    }

    @Test
    public void monoContentStaysUntouched() throws Exception {
        Spatial8dAudioProcessor processor = new Spatial8dAudioProcessor();
        processor.update(true, 1.0f, 8f, 0f);
        AudioProcessor.AudioFormat mono = new AudioProcessor.AudioFormat(44100, 1, C.ENCODING_PCM_16BIT);
        processor.configure(mono);
        assertTrue("mono no tiene nada que rotar: procesador inactivo", !processor.isActive());
    }

    @Test
    public void roominessLeavesAnAudibleTailAfterAnImpulse() throws Exception {
        int rate = 8000; // comb1 ≈ 202 marcos, comb2 ≈ 270 marcos a 8 kHz
        Spatial8dAudioProcessor processor = stereo(rate, true, 1.0f, 8f, 1.0f);
        // Impulso corto y luego silencio: con ambiente la señal no muere al instante.
        short[] impulse = new short[600];
        impulse[0] = 12000; impulse[1] = 12000; impulse[2] = 12000; impulse[3] = 12000;
        processor.queueInput(pcmShorts(impulse));
        short[] out = readShorts(processor.getOutput(), impulse.length * 2);
        double earlyPeak = 0, tailPeak = 0;
        for (int i = 0; i < out.length; i++) {
            if (i < 40) earlyPeak = Math.max(earlyPeak, Math.abs(out[i]));
            if (i >= 320 && i < 560) tailPeak = Math.max(tailPeak, Math.abs(out[i]));
        }
        assertTrue("la cola del ambiente sigue sonando tras el impulso", tailPeak > 0.5);
        assertTrue("la cola es más suave que el golpe inicial", tailPeak < earlyPeak);
    }

    @Test
    public void realisticRoomRemainsAudibleWhenRotationDepthIsZero() throws Exception {
        int rate = 8000;
        Spatial8dAudioProcessor processor = stereo(rate, true, 0f, 8f, 1f, true);
        short[] impulse = new short[1600 * 2];
        impulse[0] = 10000;
        impulse[1] = 10000;
        processor.queueInput(pcmShorts(impulse));
        short[] out = readShorts(processor.getOutput(), impulse.length * 2);
        int tailPeak = 0;
        for (int frame = 320; frame < 1500; frame++) {
            tailPeak = Math.max(tailPeak, Math.max(Math.abs((int) out[frame * 2]), Math.abs((int) out[frame * 2 + 1])));
        }
        assertTrue("la habitación realista no depende de la profundidad del giro", tailPeak > 1);
    }

    @Test
    public void floatPcmIsProcessedAndStaysFiniteAndBounded() throws Exception {
        Spatial8dAudioProcessor processor = new Spatial8dAudioProcessor();
        processor.update(true, 1f, 8f, 1f, true);
        AudioProcessor.AudioFormat format = new AudioProcessor.AudioFormat(8000, 2, C.ENCODING_PCM_FLOAT);
        assertEquals(format.sampleRate, processor.configure(format).sampleRate);
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());

        int frames = 1800;
        ByteBuffer input = ByteBuffer.allocateDirect(frames * 8).order(ByteOrder.nativeOrder());
        input.putFloat(.3f).putFloat(.3f);
        for (int frame = 1; frame < frames; frame++) input.putFloat(0f).putFloat(0f);
        input.flip();
        processor.queueInput(input);
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        float tailPeak = 0f;
        for (int frame = 0; frame < frames; frame++) {
            float left = output.getFloat();
            float right = output.getFloat();
            assertTrue("PCM float no debe producir NaN ni infinito",
                    !Float.isNaN(left) && !Float.isInfinite(left) && !Float.isNaN(right) && !Float.isInfinite(right));
            assertTrue("PCM float debe mantenerse dentro de escala", Math.abs(left) <= 1f && Math.abs(right) <= 1f);
            if (frame >= 320) tailPeak = Math.max(tailPeak, Math.max(Math.abs(left), Math.abs(right)));
        }
        assertTrue("el camino float debe procesar y dejar cola de habitación", tailPeak > .00001f);
    }

    @Test
    public void disablingBothLayersClearsTheirFrozenTail() throws Exception {
        Spatial8dAudioProcessor processor = stereo(8000, true, 1f, 8f, 1f, true);
        short[] impulse = new short[800 * 2];
        impulse[0] = 12000;
        impulse[1] = 12000;
        processor.queueInput(pcmShorts(impulse));
        readShorts(processor.getOutput(), impulse.length * 2);

        processor.update(false, 1f, 8f, 1f, false);
        short[] bypass = new short[64 * 2];
        for (int i = 0; i < bypass.length; i++) bypass[i] = (short) (i * 97 - 2000);
        processor.queueInput(pcmShorts(bypass));
        short[] bypassOut = readShorts(processor.getOutput(), bypass.length * 2);
        for (int i = 0; i < bypass.length; i++) assertEquals("bypass mantiene sus bits", bypass[i], bypassOut[i]);

        processor.update(true, 1f, 8f, 1f, true);
        short[] silence = new short[900 * 2];
        processor.queueInput(pcmShorts(silence));
        short[] silenceOut = readShorts(processor.getOutput(), silence.length * 2);
        for (short sample : silenceOut) assertEquals("no reaparece una cola congelada", 0, sample);
    }

    @Test
    public void realisticRoomKeepsNormalProgramLevelBelowTheSoftKnee() throws Exception {
        Spatial8dAudioProcessor processor = stereo(8000, false, 0f, 8f, 1f, true);
        processor.queueInput(pcmShorts(Short.MAX_VALUE, Short.MAX_VALUE));
        short[] out = readShorts(processor.getOutput(), 4);
        assertTrue("el limitador conserva el nivel en vez de comprimir todo el programa", out[0] > 30000);
        assertTrue("el pico sigue dentro de PCM16", out[0] <= Short.MAX_VALUE);
    }

    @Test
    public void channelGainKeepsConstantPowerAndNeverMutes() {
        for (double pan = -1; pan <= 1.0001; pan += 0.25) {
            double l = Spatial8dAudioProcessor.channelGain(pan, true);
            double r = Spatial8dAudioProcessor.channelGain(pan, false);
            assertEquals("potencia constante en todo el giro", 2.0, l * l + r * r, 1e-9);
            assertTrue("el oído lejano nunca queda mudo", Math.min(l, r) > 0.25);
        }
        assertEquals("centro a ganancia unidad", 1.0, Spatial8dAudioProcessor.channelGain(0, true), 1e-9);
    }

    @Test
    public void bassStaysCenteredWhileTheMixRotates() throws Exception {
        int rate = 8000;
        Spatial8dAudioProcessor processor = stereo(rate, true, 1.0f, 8f, 0f);
        // Un cuarto de vuelta: paneo totalmente a la derecha. Grave de 40 Hz en ambos canales.
        int frames = rate * 2;
        short[] stereo = new short[frames * 2];
        for (int i = 0; i < frames; i++) {
            short v = (short) (8000 * Math.sin(2 * Math.PI * 40 * i / rate));
            stereo[i * 2] = v; stereo[i * 2 + 1] = v;
        }
        processor.queueInput(pcmShorts(stereo));
        short[] out = readShorts(processor.getOutput(), stereo.length * 2);
        long sumL = 0, sumR = 0;
        for (int i = frames / 2; i < frames; i++) { sumL += Math.abs(out[i * 2]); sumR += Math.abs(out[i * 2 + 1]); }
        assertTrue("el grave no se va de un lado: diferencia < 25 %", Math.abs(sumL - sumR) < 0.25 * Math.max(sumL, sumR));
    }
}
