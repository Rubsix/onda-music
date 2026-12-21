package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.junit.Test;

/** Bucle de la transición: graba, repite sin chasquidos y se apaga sin dejar rastro. */
@UnstableApi
public class TransitionLoopTest {

    private static final int RATE = 8000;
    private static final int FADE = 256;

    private static TransitionFxAudioProcessor processor() throws Exception {
        TransitionFxAudioProcessor processor = new TransitionFxAudioProcessor();
        processor.configure(new AudioProcessor.AudioFormat(RATE, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        return processor;
    }

    private static float[] drive(TransitionFxAudioProcessor processor, float[] stereo) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(stereo.length * 4).order(ByteOrder.nativeOrder());
        for (float v : stereo) buffer.putFloat(v);
        buffer.flip();
        processor.queueInput(buffer);
        ByteBuffer out = processor.getOutput();
        float[] samples = new float[stereo.length];
        int i = 0;
        while (out.remaining() >= 4 && i < samples.length) samples[i++] = out.getFloat();
        return samples;
    }

    private static float[] sine(int frames) {
        float[] stereo = new float[frames * 2];
        for (int i = 0; i < frames; i++) {
            float v = (float) Math.sin(i * 0.013) * 0.5f;
            stereo[2 * i] = v;
            stereo[2 * i + 1] = -v;
        }
        return stereo;
    }

    private static double maxJump(float[] stereo) {
        double jump = 0;
        for (int i = 2; i < stereo.length; i += 2) jump = Math.max(jump, Math.abs(stereo[i] - stereo[i - 2]));
        return jump;
    }

    @Test
    public void recordsThenRepeatsWithoutClicks() throws Exception {
        TransitionFxAudioProcessor processor = processor();
        processor.setLoop(200); // 1600 muestras por canal
        float[] in = sine(6000);
        float[] out = drive(processor, in);
        int loop = processor.loopFrames();
        assertEquals(1600, loop);

        // Primera vuelta: suena la entrada tal cual hasta el fundido.
        for (int i = 0; i < loop - FADE; i++) assertEquals(in[2 * i], out[2 * i], 1e-6);
        // Segunda y tercera vuelta: repiten lo grabado, retomando tras el fundido.
        int step = loop - FADE;
        for (int pass = 1; pass <= 2; pass++) {
            for (int k = FADE + 40; k < loop - FADE; k++) {
                int at = loop + (pass - 1) * step + (k - FADE);
                assertEquals(in[2 * k], out[2 * at], 1e-6);
            }
        }
        // Ningún salto entre muestras seguidas mayor que el doble del de la señal.
        assertTrue("chasquido en la vuelta", maxJump(out) < 2 * maxJump(in));
    }

    @Test
    public void turningOffReturnsToTheLiveSignal() throws Exception {
        TransitionFxAudioProcessor processor = processor();
        processor.setLoop(200);
        float[] in = sine(6000);
        drive(processor, in);
        processor.setLoop(0);
        float[] after = drive(processor, in);
        assertEquals(0, processor.loopFrames());
        for (int i = 0; i < after.length; i++) assertEquals(in[i], after[i], 1e-6);
    }

    @Test
    public void tooShortLoopIsIgnored() throws Exception {
        TransitionFxAudioProcessor processor = processor();
        processor.setLoop(50); // 400 muestras: menos de cuatro fundidos
        float[] in = sine(2000);
        float[] out = drive(processor, in);
        assertEquals(0, processor.loopFrames());
        for (int i = 0; i < out.length; i++) assertEquals(in[i], out[i], 1e-6);
    }

    @Test
    public void reverbLeavesATailAndThenGoesQuiet() throws Exception {
        TransitionFxAudioProcessor processor = processor();
        processor.setReverb(1);
        drive(processor, sine(4000));
        processor.setReverb(0);
        // Tras cortar la entrada sigue sonando la cola de la reverberación.
        float[] silence = new float[2 * 4000];
        float[] tail = drive(processor, silence);
        double energy = 0;
        for (float v : tail) energy += Math.abs(v);
        assertTrue("sin cola de reverberación", energy > 1);
        for (float v : tail) assertTrue("la reverberación se desborda", Math.abs(v) < 1.5f);
        // Pasados los 3 s de cola, vuelve a dejar pasar la señal intacta.
        drive(processor, new float[2 * 3 * RATE]);
        float[] in = sine(2000);
        float[] out = drive(processor, in);
        for (int i = 0; i < out.length; i++) assertEquals(in[i], out[i], 1e-6);
    }
}
