package app.onda.music;

import androidx.annotation.NonNull;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Cambio de tono de alta calidad con Rubber Band (motor R3, formantes preservados).
 *
 * Reparto del trabajo con Media3:
 * - Sonic solo remuestrea (velocidad = tono): es limpio, sin los artefactos del
 *   estiramiento temporal por WSOLA.
 * - Este procesador corrige la diferencia de tono que falte: 2^(semitonos/12) / velocidad.
 *   Si el usuario pide exactamente el tono del remuestreo (estilo vinilo/nightcore),
 *   la escala queda en 1 y el audio pasa intacto, bit a bit.
 *
 * Rubber Band trabaja en bloques fijos con un retardo constante. Aquí se descartan
 * los primeros marcos de ese retardo y, al final del stream, se vacía la cola con
 * silencio: la salida queda alineada con la entrada y no se pierde el final.
 *
 * Antialias: al acelerar, Sonic remuestrea con interpolación lineal y los agudos
 * por encima de fs / (2·velocidad) se doblarían como ruido metálico. Un pasa-bajos
 * Butterworth de 4.º orden los quita antes de llegar a Sonic.
 *
 * Si la librería nativa no carga (ABI no soportada, pruebas en la JVM), el
 * procesador queda inactivo y el servicio vuelve al tono de Sonic.
 */
@UnstableApi
public final class PitchShiftAudioProcessor extends BaseAudioProcessor {
    private static final boolean NATIVE_AVAILABLE;
    static {
        boolean loaded;
        try {
            System.loadLibrary("ondapitch");
            loaded = true;
        } catch (Throwable error) {
            loaded = false;
        }
        NATIVE_AVAILABLE = loaded;
    }

    /** ¿Rubber Band está disponible en este dispositivo? */
    public static boolean available() { return NATIVE_AVAILABLE; }

    static final double MIN_SCALE = 0.25, MAX_SCALE = 4.0;
    /** Por debajo de ~0.002 semitonos no hay nada audible que corregir. */
    private static final double UNITY_TOLERANCE = 1e-4;

    private volatile double targetScale = 1.0;
    private long handle;
    private int handleRate, handleChannels;
    private int blockSize, startDelay;
    private int channels, encoding = C.ENCODING_INVALID;
    private float[] inBlock = new float[0], outBlock = new float[0];
    private int staged;
    private boolean shifting;
    private double appliedScale = Double.NaN;
    /** Marcos reales entregados a Rubber Band y marcos útiles devueltos. */
    private long fedFrames, emittedFrames;
    private int skipFrames;
    /* Pasa-bajos antialias (dos biquads Butterworth en cascada, TDF-II, por canal). */
    private volatile double resampleSpeed = 1.0;
    private double appliedSpeed = 1.0;
    private boolean antiAlias;
    private final double[] aaB0 = new double[2], aaB1 = new double[2], aaB2 = new double[2],
            aaA1 = new double[2], aaA2 = new double[2];
    private final double[][] aaZ1 = new double[2][2], aaZ2 = new double[2][2];
    private static final double[] BUTTERWORTH_Q = {0.5411961, 1.3065630};

    /**
     * Escala de tono que aplica este procesador (1 = sin cambio). Seguro desde
     * cualquier hilo: Rubber Band la recibe en el hilo de audio, antes del siguiente bloque.
     */
    public void setPitchScale(double scale) {
        if (!(scale > 0) || Double.isInfinite(scale)) scale = 1.0;
        targetScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
    }

    public double pitchScale() { return targetScale; }

    /** Velocidad a la que Sonic va a remuestrear después de este procesador. */
    public void setResampleSpeed(double speed) {
        resampleSpeed = speed > 0 && !Double.isInfinite(speed) ? speed : 1.0;
    }

    /** Recalcula el antialias en el hilo de audio si cambió la velocidad. */
    private void updateAntiAlias(int sampleRate) {
        double speed = resampleSpeed;
        if (speed == appliedSpeed && (antiAlias || speed <= 1.02)) return;
        appliedSpeed = speed;
        boolean wanted = speed > 1.02 && sampleRate > 0;
        if (wanted != antiAlias) for (double[] z : aaZ1) java.util.Arrays.fill(z, 0);
        if (wanted != antiAlias) for (double[] z : aaZ2) java.util.Arrays.fill(z, 0);
        antiAlias = wanted;
        if (!wanted) return;
        double cutoff = Math.min(0.45 * sampleRate, 0.475 * sampleRate / speed);
        double w0 = 2 * Math.PI * cutoff / sampleRate, cos = Math.cos(w0), sin = Math.sin(w0);
        for (int stage = 0; stage < 2; stage++) {
            double alpha = sin / (2 * BUTTERWORTH_Q[stage]);
            double a0 = 1 + alpha;
            aaB0[stage] = (1 - cos) / 2 / a0;
            aaB1[stage] = (1 - cos) / a0;
            aaB2[stage] = aaB0[stage];
            aaA1[stage] = -2 * cos / a0;
            aaA2[stage] = (1 - alpha) / a0;
        }
    }

    private float antiAlias(float sample, int channel) {
        double x = sample;
        for (int stage = 0; stage < 2; stage++) {
            double y = aaB0[stage] * x + aaZ1[stage][channel];
            aaZ1[stage][channel] = aaB1[stage] * x - aaA1[stage] * y + aaZ2[stage][channel];
            aaZ2[stage][channel] = aaB2[stage] * x - aaA2[stage] * y;
            x = y;
        }
        return (float) x;
    }

    static boolean isUnity(double scale) { return Math.abs(scale - 1.0) <= UNITY_TOLERANCE; }

    /**
     * Escala que debe corregir Rubber Band cuando Sonic remuestrea a {@code speed}:
     * el remuestreo ya sube el tono a {@code speed}, así que falta tono / velocidad.
     */
    static double correctionScale(double pitchSemitones, double speed) {
        double pitch = Math.pow(2.0, pitchSemitones / 12.0);
        double safeSpeed = speed > 0 && !Double.isInfinite(speed) ? speed : 1.0;
        return Math.max(MIN_SCALE, Math.min(MAX_SCALE, pitch / safeSpeed));
    }

    @Override
    @NonNull
    protected AudioFormat onConfigure(@NonNull AudioFormat input) throws UnhandledAudioFormatException {
        if (!NATIVE_AVAILABLE) return AudioFormat.NOT_SET;
        if ((input.encoding != C.ENCODING_PCM_16BIT && input.encoding != C.ENCODING_PCM_FLOAT)
                || input.channelCount < 1 || input.channelCount > 2) {
            return AudioFormat.NOT_SET;
        }
        encoding = input.encoding;
        channels = input.channelCount;
        if (handle != 0 && (handleRate != input.sampleRate || handleChannels != channels)) releaseNative();
        handleRate = input.sampleRate;
        appliedSpeed = Double.NaN; // coeficientes del antialias para el nuevo sample rate
        handleChannels = channels;
        return input;
    }

    private boolean ensureNative() {
        if (handle != 0) return true;
        handle = nativeCreate(handleRate, handleChannels);
        if (handle == 0) return false;
        blockSize = nativeBlockSize(handle);
        startDelay = Math.max(0, nativeStartDelay(handle));
        if (blockSize <= 0) { releaseNative(); return false; }
        inBlock = new float[blockSize * handleChannels];
        outBlock = new float[blockSize * handleChannels];
        return true;
    }

    private void releaseNative() {
        if (handle != 0) nativeDestroy(handle);
        handle = 0;
        shifting = false;
    }

    @Override
    public void queueInput(@NonNull ByteBuffer input) {
        if (!input.hasRemaining()) return;
        double scale = targetScale;
        updateAntiAlias(handleRate);
        if (isUnity(scale) || !ensureNative()) {
            // Vuelta a 1: lo que quede dentro de Rubber Band es el retardo de ~0.1 s;
            // el servicio hace este cambio bajo un fundido, así que no se oye.
            shifting = false;
            ByteBuffer output = replaceOutputBuffer(input.remaining());
            if (!antiAlias) {
                output.put(input);
            } else {
                input.order(ByteOrder.nativeOrder());
                output.order(ByteOrder.nativeOrder());
                boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
                int frameBytes = (floatingPoint ? 4 : 2) * channels;
                while (input.remaining() >= frameBytes) {
                    for (int c = 0; c < channels; c++) {
                        float sample = floatingPoint ? sanitize(input.getFloat()) : input.getShort() / 32768f;
                        writeSample(output, antiAlias(sample, c), floatingPoint);
                    }
                }
                if (input.hasRemaining()) output.put(input);
            }
            output.flip();
            return;
        }
        if (!shifting) startShifting();
        if (scale != appliedScale) {
            nativeSetPitch(handle, scale);
            appliedScale = scale;
        }

        input.order(ByteOrder.nativeOrder());
        boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
        int bytesPerSample = floatingPoint ? 4 : 2;
        int frameBytes = bytesPerSample * channels;
        int inputFrames = input.remaining() / frameBytes;
        int maxOutputFrames = ((staged + inputFrames) / blockSize) * blockSize;
        ByteBuffer output = replaceOutputBuffer(maxOutputFrames * frameBytes).order(ByteOrder.nativeOrder());
        for (int frame = 0; frame < inputFrames; frame++) {
            int base = staged * channels;
            for (int c = 0; c < channels; c++) {
                inBlock[base + c] = floatingPoint ? sanitize(input.getFloat()) : input.getShort() / 32768f;
            }
            fedFrames++;
            if (++staged == blockSize) processBlock(output, Long.MAX_VALUE);
        }
        // PCM llega alineado por marco; un resto parcial no se puede procesar.
        input.position(input.limit());
        output.flip();
    }

    private void startShifting() {
        nativeReset(handle);
        appliedScale = Double.NaN;
        staged = 0;
        fedFrames = 0;
        emittedFrames = 0;
        skipFrames = startDelay;
        shifting = true;
    }

    /** Procesa el bloque acumulado y escribe hasta {@code limit} marcos útiles. */
    private void processBlock(ByteBuffer output, long limit) {
        staged = 0;
        if (!nativeShift(handle, inBlock, outBlock)) return;
        boolean floatingPoint = encoding == C.ENCODING_PCM_FLOAT;
        for (int frame = 0; frame < blockSize; frame++) {
            if (skipFrames > 0) { skipFrames--; continue; }
            if (emittedFrames >= limit) return;
            int base = frame * channels;
            for (int c = 0; c < channels; c++) {
                float sample = outBlock[base + c];
                writeSample(output, antiAlias ? antiAlias(sample, c) : sample, floatingPoint);
            }
            emittedFrames++;
        }
    }

    @Override
    protected void onQueueEndOfStream() {
        if (!shifting || handle == 0) return;
        // Vacía la cola: el final real de la canción sigue dentro del retardo.
        long pending = fedFrames - emittedFrames;
        if (pending <= 0) return;
        int frameBytes = (encoding == C.ENCODING_PCM_FLOAT ? 4 : 2) * channels;
        ByteBuffer output = replaceOutputBuffer((int) pending * frameBytes).order(ByteOrder.nativeOrder());
        long target = fedFrames;
        int guard = (int) ((pending + skipFrames) / blockSize) + 3;
        while (emittedFrames < target && guard-- > 0) {
            for (int i = staged * channels; i < inBlock.length; i++) inBlock[i] = 0f;
            processBlock(output, target);
        }
        output.flip();
    }

    @Override
    protected void onFlush() {
        // Un salto (seek) reinicia la compensación del retardo en el siguiente bloque.
        shifting = false;
        staged = 0;
    }

    @Override
    protected void onReset() {
        releaseNative();
        encoding = C.ENCODING_INVALID;
    }

    private static void writeSample(ByteBuffer output, float sample, boolean floatingPoint) {
        float bounded = Float.isNaN(sample) ? 0f : Math.max(-1f, Math.min(1f, sample));
        if (floatingPoint) output.putFloat(bounded);
        else output.putShort((short) Math.max(Short.MIN_VALUE, Math.min(Short.MAX_VALUE, Math.round(bounded * 32768f))));
    }

    private static float sanitize(float sample) {
        if (Float.isNaN(sample)) return 0f;
        return Math.max(-1f, Math.min(1f, sample));
    }

    private static native long nativeCreate(int sampleRate, int channels);
    private static native int nativeBlockSize(long handle);
    private static native int nativeStartDelay(long handle);
    private static native void nativeSetPitch(long handle, double scale);
    private static native void nativeReset(long handle);
    private static native boolean nativeShift(long handle, float[] input, float[] output);
    private static native void nativeDestroy(long handle);
}
