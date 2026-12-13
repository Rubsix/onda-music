package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import org.junit.Test;

public class PitchShiftAudioProcessorTest {
    @Test public void withoutTheNativeLibraryTheProcessorStepsAside() throws Exception {
        // En la JVM de pruebas no hay libondapitch.so: el servicio vuelve al tono de Sonic.
        assertFalse(PitchShiftAudioProcessor.available());
        PitchShiftAudioProcessor processor = new PitchShiftAudioProcessor();
        processor.setPitchScale(1.5);
        processor.configure(new AudioProcessor.AudioFormat(44100, 2, C.ENCODING_PCM_16BIT));
        assertFalse("sin librería nativa no entra en la cadena", processor.isActive());
    }

    @Test public void correctionLeavesOnlyTheMissingPitchAfterResampling() {
        // Solo tono: Sonic no remuestrea y Rubber Band hace los 12 semitonos.
        assertEquals(2.0, PitchShiftAudioProcessor.correctionScale(12, 1.0), 1e-9);
        // Solo velocidad: el remuestreo sube el tono ×1.25 y Rubber Band lo devuelve.
        assertEquals(0.8, PitchShiftAudioProcessor.correctionScale(0, 1.25), 1e-9);
        // Estilo vinilo (tono = velocidad): nada que corregir, audio intacto.
        double vinyl = PitchShiftAudioProcessor.correctionScale(12 * Math.log(1.5) / Math.log(2), 1.5);
        assertTrue(PitchShiftAudioProcessor.isUnity(vinyl));
        // Extremos acotados al rango que Rubber Band maneja bien.
        assertEquals(PitchShiftAudioProcessor.MAX_SCALE, PitchShiftAudioProcessor.correctionScale(12, 0.25), 1e-9);
        assertEquals(1.0, PitchShiftAudioProcessor.correctionScale(0, Double.NaN) , 1e-9);
    }

    @Test public void invalidScalesFallBackToUnity() {
        PitchShiftAudioProcessor processor = new PitchShiftAudioProcessor();
        processor.setPitchScale(Double.NaN);
        assertEquals(1.0, processor.pitchScale(), 0);
        processor.setPitchScale(-2);
        assertEquals(1.0, processor.pitchScale(), 0);
        processor.setPitchScale(10);
        assertEquals(PitchShiftAudioProcessor.MAX_SCALE, processor.pitchScale(), 0);
    }

    @Test public void chainSplitsSpeedAndPitchAtTheSamePoint() {
        // Restablecer (1, 1): Rubber Band vuelve a 1 a la vez que Sonic deja de remuestrear.
        assertEquals(1.0, TunedAudioProcessorChain.sonicCorrection(1.0, 1.0), 1e-9);
        assertEquals(0.8, TunedAudioProcessorChain.sonicCorrection(1.0, 1.25), 1e-9);
        assertEquals(2.0, TunedAudioProcessorChain.sonicCorrection(2.0, 1.0), 1e-9);
    }

    @Test public void withoutNativeTheChainHandsTheRealPitchToSonic() {
        PitchShiftAudioProcessor pitch = new PitchShiftAudioProcessor();
        TunedAudioProcessorChain chain = new TunedAudioProcessorChain(new AudioProcessor[]{ pitch }, pitch);
        androidx.media3.common.PlaybackParameters requested = new androidx.media3.common.PlaybackParameters(1.25f, 1.5f);
        assertEquals(requested, chain.applyPlaybackParameters(requested));
        assertEquals(1.0, pitch.pitchScale(), 0);
    }
}
