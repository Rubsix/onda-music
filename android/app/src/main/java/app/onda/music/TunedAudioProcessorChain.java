package app.onda.music;

import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.AudioProcessorChain;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.audio.DefaultAudioSink;

/**
 * Cadena de audio que reparte velocidad/tono entre Sonic y Rubber Band.
 *
 * ExoPlayer sigue recibiendo los parámetros "reales" (velocidad, tono). Media3 llama a
 * {@link #applyPlaybackParameters} justo en el punto del audio donde entra el cambio,
 * así que Sonic (remuestreo a la velocidad) y Rubber Band (tono / velocidad) cambian a
 * la vez, sobre la misma muestra. Antes Rubber Band cambiaba al instante y Sonic al
 * vaciar su búfer: al restablecer se oía un salto de tono durante ese intervalo.
 */
@UnstableApi
final class TunedAudioProcessorChain implements AudioProcessorChain {
    private final DefaultAudioSink.DefaultAudioProcessorChain delegate;
    private final PitchShiftAudioProcessor pitchShift;

    TunedAudioProcessorChain(AudioProcessor[] processors, PitchShiftAudioProcessor pitchShift) {
        this.delegate = new DefaultAudioSink.DefaultAudioProcessorChain(processors);
        this.pitchShift = pitchShift;
    }

    @Override public AudioProcessor[] getAudioProcessors() { return delegate.getAudioProcessors(); }

    @Override public PlaybackParameters applyPlaybackParameters(PlaybackParameters requested) {
        if (!PitchShiftAudioProcessor.available() || !pitchShift.isActive()) {
            pitchShift.setPitchScale(1.0);
            pitchShift.setResampleSpeed(1.0);
            delegate.applyPlaybackParameters(requested);
            return requested;
        }
        float speed = requested.speed;
        pitchShift.setPitchScale(sonicCorrection(requested.pitch, speed));
        pitchShift.setResampleSpeed(speed);
        delegate.applyPlaybackParameters(new PlaybackParameters(speed, speed));
        return requested;
    }

    /** Escala que corrige Rubber Band cuando Sonic remuestrea a {@code speed}. */
    static double sonicCorrection(double pitch, double speed) {
        double safeSpeed = speed > 0 && !Double.isInfinite(speed) ? speed : 1.0;
        double safePitch = pitch > 0 && !Double.isInfinite(pitch) ? pitch : 1.0;
        return Math.max(PitchShiftAudioProcessor.MIN_SCALE,
                Math.min(PitchShiftAudioProcessor.MAX_SCALE, safePitch / safeSpeed));
    }

    @Override public boolean applySkipSilenceEnabled(boolean enabled) { return delegate.applySkipSilenceEnabled(enabled); }

    @Override public long getMediaDuration(long playoutDuration) { return delegate.getMediaDuration(playoutDuration); }

    @Override public long getSkippedOutputFrameCount() { return delegate.getSkippedOutputFrameCount(); }
}
