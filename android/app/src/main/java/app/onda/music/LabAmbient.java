package app.onda.music;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.SystemClock;

import java.util.Random;

/**
 * Laboratorio · sonidos para dormir generados al vuelo (sin archivos):
 * lluvia, olas, ruido blanco y ruido rosa. Suena junto a la música (no pide
 * el foco de audio) y sigue con la pantalla apagada. Puede apagarse solo con
 * un fundido largo al terminar el tiempo elegido.
 */
final class LabAmbient {
    private static final int RATE = 44_100;
    private static final int FRAMES = 2_048;
    private static LabAmbient current;

    private final String kind;
    private final Random random = new Random();
    private final AudioTrack track;
    private final Thread thread;
    private volatile boolean running = true;
    private volatile float target;
    private volatile float gain;
    private volatile float stepPerFrame;
    private volatile long endAtMs;
    private volatile int endFadeMs;
    // Estado de los generadores.
    private float b0, b1, b2, b3, b4, b5, b6, brown, low, drop;
    private long sample;

    private LabAmbient(String kind, float volume, int fadeInMs, long durationMs, int fadeOutMs) {
        this.kind = kind;
        int min = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        track = new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                .setAudioFormat(new AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                .setBufferSizeInBytes(Math.max(min, FRAMES * 4))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
        rampTo(volume, fadeInMs);
        if (durationMs > 0) { endAtMs = SystemClock.elapsedRealtime() + durationMs; endFadeMs = Math.max(1_000, fadeOutMs); }
        thread = new Thread(this::loop, "onda-lab-ambient");
    }

    static synchronized void start(String kind, float volume, int fadeInMs, long durationMs, int fadeOutMs) {
        stopNow();
        current = new LabAmbient(kind, clamp(volume), fadeInMs, durationMs, fadeOutMs);
        current.track.play();
        current.thread.start();
    }

    static synchronized void setVolume(float volume, int rampMs) {
        if (current != null) current.rampTo(clamp(volume), rampMs);
    }

    static synchronized void stop(int fadeOutMs) {
        if (current == null) return;
        current.endAtMs = 0;
        current.rampTo(0f, Math.max(50, fadeOutMs));
    }

    static synchronized boolean isRunning() { return current != null && current.running; }
    static synchronized String kind() { return current == null ? "" : current.kind; }

    private static synchronized void stopNow() {
        if (current == null) return;
        current.running = false;
        current = null;
    }

    private static synchronized void finished(LabAmbient instance) {
        if (current == instance) current = null;
    }

    private static float clamp(float value) { return Math.max(0f, Math.min(1f, value)); }

    private void rampTo(float value, int ms) {
        target = value;
        float frames = Math.max(1f, ms / 1000f * RATE);
        stepPerFrame = Math.abs(value - gain) / frames;
    }

    private void loop() {
        short[] buffer = new short[FRAMES];
        try {
            while (running) {
                if (endAtMs > 0 && target > 0 && SystemClock.elapsedRealtime() >= endAtMs - endFadeMs) {
                    endAtMs = 0;
                    rampTo(0f, endFadeMs);
                }
                for (int i = 0; i < FRAMES; i++) {
                    if (gain < target) gain = Math.min(target, gain + stepPerFrame);
                    else if (gain > target) gain = Math.max(target, gain - stepPerFrame);
                    float value = next() * gain * 0.5f;
                    buffer[i] = (short) (Math.max(-1f, Math.min(1f, value)) * Short.MAX_VALUE);
                }
                track.write(buffer, 0, FRAMES);
                if (target == 0f && gain <= 0.0005f) break;
            }
        } catch (RuntimeException ignored) {
            // El dispositivo de audio cambió o se liberó: se detiene sin afectar la música.
        } finally {
            running = false;
            try { track.stop(); } catch (RuntimeException ignored) { /* ya detenido */ }
            track.release();
            finished(this);
        }
    }

    private float white() { return random.nextFloat() * 2f - 1f; }

    /** Ruido rosa (filtro de Paul Kellet): más suave que el blanco. */
    private float pink() {
        float white = white();
        b0 = 0.99886f * b0 + white * 0.0555179f;
        b1 = 0.99332f * b1 + white * 0.0750759f;
        b2 = 0.96900f * b2 + white * 0.1538520f;
        b3 = 0.86650f * b3 + white * 0.3104856f;
        b4 = 0.55000f * b4 + white * 0.5329522f;
        b5 = -0.7616f * b5 - white * 0.0168980f;
        float out = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362f;
        b6 = white * 0.115926f;
        return out * 0.11f;
    }

    /** Ruido marrón: grave, como el mar de fondo. */
    private float brownNoise() {
        brown = (brown + 0.02f * white()) / 1.02f;
        return brown * 3.5f;
    }

    private float next() {
        sample++;
        switch (kind) {
            case "blanco":
                return white() * 0.35f;
            case "rosa":
                return pink();
            case "olas": {
                // Ola cada ~9 s: el marrón sube y baja suavemente.
                double phase = (sample / (double) RATE) * 2 * Math.PI / 9.0;
                float swell = (float) (0.3 + 0.7 * Math.pow(0.5 * (1 + Math.sin(phase)), 2));
                return brownNoise() * swell;
            }
            case "lluvia":
            default: {
                // Lluvia: rosa algo apagado + gotas sueltas que se apagan rápido.
                low += 0.35f * (pink() - low);
                if (random.nextFloat() < 0.0009f) drop = 0.35f + random.nextFloat() * 0.4f;
                drop *= 0.985f;
                return low * 0.9f + white() * drop * 0.6f;
            }
        }
    }
}
