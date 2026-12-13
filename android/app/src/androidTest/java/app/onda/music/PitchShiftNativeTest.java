package app.onda.music;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.util.UnstableApi;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import static org.junit.Assert.*;

/** Rubber Band real en el dispositivo: sube una octava un seno y conserva la duración. */
@RunWith(AndroidJUnit4.class)
@OptIn(markerClass = UnstableApi.class)
public class PitchShiftNativeTest {
    private static final int RATE = 44100;

    @Test public void octaveUpDoublesTheFrequencyWithoutChangingLength() throws Exception {
        assertTrue("libondapitch.so debe cargar en Android", PitchShiftAudioProcessor.available());
        PitchShiftAudioProcessor processor = new PitchShiftAudioProcessor();
        processor.setPitchScale(2.0);
        processor.configure(new AudioProcessor.AudioFormat(RATE, 2, C.ENCODING_PCM_FLOAT));
        processor.flush(new AudioProcessor.StreamMetadata.Builder().build());
        assertTrue(processor.isActive());

        int frames = RATE * 2;
        float[] out = new float[frames];
        int written = 0;
        for (int start = 0; start < frames; start += 4096) {
            int n = Math.min(4096, frames - start);
            ByteBuffer input = ByteBuffer.allocateDirect(n * 8).order(ByteOrder.nativeOrder());
            for (int i = 0; i < n; i++) {
                float v = (float) (0.4 * Math.sin(2 * Math.PI * 440 * (start + i) / RATE));
                input.putFloat(v).putFloat(v);
            }
            input.flip();
            processor.queueInput(input);
            written = drain(processor, out, written);
        }
        processor.queueEndOfStream();
        written = drain(processor, out, written);
        assertEquals("la salida conserva exactamente la duración", frames, written);

        // Cruces por cero en el último segundo: 440 Hz → ~880 Hz.
        int crossings = 0;
        for (int i = RATE + 1; i < RATE * 2 - RATE / 10; i++) if ((out[i - 1] < 0) != (out[i] < 0)) crossings++;
        double hz = crossings / 2.0 / (0.9);
        assertEquals("una octava arriba", 880, hz, 25);
    }

    private static int drain(PitchShiftAudioProcessor processor, float[] out, int written) {
        ByteBuffer output = processor.getOutput().order(ByteOrder.nativeOrder());
        while (output.remaining() >= 8) {
            float left = output.getFloat();
            output.getFloat();
            if (written < out.length) out[written] = left;
            written++;
        }
        return written;
    }
}
