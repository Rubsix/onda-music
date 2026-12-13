package app.onda.music;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Análisis de una ventana de audio para el editor de transiciones (como Mix de Spotify):
 * forma de onda real, tempo (BPM), rejilla de pulsos/compases y tonalidad en Camelot.
 *
 * Se decodifica solo la ventana útil: el final de la canción que sale o el inicio de
 * la que entra (~60–70 s), con MediaExtractor + MediaCodec, sin tocar el reproductor.
 * Las funciones de análisis son puras (arrays → números) y se prueban en la JVM.
 */
@androidx.media3.common.util.UnstableApi
final class TrackAnalyzer {
    static final int VERSION = 1;
    /** Resolución de la envolvente de inicio (10 ms por cuadro → 100 cuadros/s). */
    static final double FRAME_MS = 10.0;
    static final int PEAK_BUCKET_MS = 50;
    static final long END_WINDOW_MS = 70_000, START_WINDOW_MS = 60_000;
    private static final int CACHE_CAPACITY = 300;

    private TrackAnalyzer() {}

    /* ============================ Resultado ============================ */

    static final class Result {
        double bpm;
        /** Primer pulso fuerte (inicio de compás) en ms absolutos de la canción. */
        long downbeatMs;
        String key = "", camelot = "";
        long windowStartMs, windowMs, durationMs;
        float[] peaks = new float[0];

        JSONObject toJson() throws Exception {
            JSONArray wave = new JSONArray();
            for (float peak : peaks) wave.put(Math.round(peak * 100) / 100.0);
            return new JSONObject().put("v", VERSION).put("bpm", Math.round(bpm * 10) / 10.0)
                    .put("downbeatMs", downbeatMs).put("key", key).put("camelot", camelot)
                    .put("windowStartMs", windowStartMs).put("windowMs", windowMs)
                    .put("durationMs", durationMs).put("bucketMs", PEAK_BUCKET_MS).put("peaks", wave);
        }
    }

    /* ============================== Caché ============================== */

    static JSONObject cached(Context context, String key, String region) {
        try {
            String raw = prefs(context).getString(cacheKey(key, region), null);
            if (raw == null) return null;
            JSONObject json = new JSONObject(raw);
            return json.optInt("v") == VERSION ? json : null;
        } catch (Exception ignored) { return null; }
    }

    static void store(Context context, String key, String region, JSONObject json) {
        SharedPreferences prefs = prefs(context);
        SharedPreferences.Editor edit = prefs.edit().putString(cacheKey(key, region), json.toString());
        Map<String, ?> all = prefs.getAll();
        if (all.size() >= CACHE_CAPACITY) {
            // Poda simple: la caché es de conveniencia, vuelve a analizarse si hace falta.
            int drop = all.size() - CACHE_CAPACITY + 20;
            for (String stale : all.keySet()) { if (drop-- <= 0) break; edit.remove(stale); }
        }
        edit.apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("onda-analysis", Context.MODE_PRIVATE);
    }

    private static String cacheKey(String key, String region) { return VERSION + "|" + region + "|" + key; }

    /**
     * Análisis con caché de una pista de la app (JSON de la cola). Usa el archivo
     * descargado si existe; si no, resuelve el stream igual que la reproducción.
     */
    static JSONObject analyzeTrack(Context context, JSONObject track, String region, String backend) throws Exception {
        String key = track.optString("key");
        String safeRegion = "start".equals(region) ? "start" : "end";
        JSONObject hit = cached(context, key, safeRegion);
        if (hit != null) return hit;
        String url;
        Map<String, String> headers = java.util.Collections.emptyMap();
        java.io.File saved = key.isEmpty() ? null : DownloadStore.completedFile(context, key);
        if (saved != null) {
            url = android.net.Uri.fromFile(saved).toString();
        } else {
            SongResolver.Source source = SongResolver.resolveNetworkWithStatus(track, backend, false).source;
            url = source.url;
            headers = source.headers;
        }
        JSONObject json = analyze(url, headers, safeRegion, track.optLong("durationMs", 0)).toJson();
        if (!key.isEmpty()) store(context, key, safeRegion, json);
        return json;
    }

    /* ============================ Decodificación ============================ */

    /**
     * Decodifica la región pedida ("end" o "start") y la analiza.
     * @param durationHintMs duración conocida de la pista (0 si no se sabe).
     */
    static Result analyze(String url, Map<String, String> headers, String region, long durationHintMs) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        try {
            if (url.startsWith("file:")) extractor.setDataSource(android.net.Uri.parse(url).getPath());
            else extractor.setDataSource(url, headers);
            int trackIndex = -1;
            MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat candidate = extractor.getTrackFormat(i);
                String mime = candidate.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) { trackIndex = i; format = candidate; break; }
            }
            if (trackIndex < 0) throw new IllegalStateException("Sin pista de audio");
            extractor.selectTrack(trackIndex);
            long durationMs = durationHintMs;
            if (format.containsKey(MediaFormat.KEY_DURATION)) durationMs = format.getLong(MediaFormat.KEY_DURATION) / 1000;
            boolean end = "end".equals(region);
            long windowMs = end ? END_WINDOW_MS : START_WINDOW_MS;
            long startMs = end ? Math.max(0, durationMs - windowMs) : 0;
            windowMs = durationMs > 0 ? Math.min(windowMs, durationMs - startMs) : windowMs;
            if (startMs > 0) extractor.seekTo(startMs * 1000, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);

            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();
            int sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int channels = Math.max(1, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
            float[] mono = new float[(int) Math.min(Integer.MAX_VALUE - 8, (long) sampleRate * (windowMs / 1000 + 2))];
            int monoLength = 0;
            long firstUs = -1, endUs = (startMs + windowMs) * 1000;
            boolean inputDone = false, outputDone = false;
            boolean floatPcm = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long deadline = System.currentTimeMillis() + 25_000;
            while (!outputDone && System.currentTimeMillis() < deadline) {
                if (!inputDone) {
                    int in = codec.dequeueInputBuffer(10_000);
                    if (in >= 0) {
                        ByteBuffer buffer = codec.getInputBuffer(in);
                        int size = buffer == null ? -1 : extractor.readSampleData(buffer, 0);
                        long time = extractor.getSampleTime();
                        if (size < 0 || time > endUs) {
                            codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(in, 0, size, time, 0);
                            extractor.advance();
                        }
                    }
                }
                int out = codec.dequeueOutputBuffer(info, 10_000);
                if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFormat = codec.getOutputFormat();
                    if (outFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) sampleRate = outFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    if (outFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) channels = Math.max(1, outFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT));
                    floatPcm = outFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)
                            && outFormat.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT;
                } else if (out >= 0) {
                    ByteBuffer buffer = codec.getOutputBuffer(out);
                    if (buffer != null && info.size > 0 && info.presentationTimeUs >= startMs * 1000) {
                        if (firstUs < 0) firstUs = info.presentationTimeUs;
                        buffer.position(info.offset).limit(info.offset + info.size);
                        buffer.order(ByteOrder.nativeOrder());
                        int frameBytes = (floatPcm ? 4 : 2) * channels;
                        while (buffer.remaining() >= frameBytes && monoLength < mono.length) {
                            float sum = 0;
                            for (int c = 0; c < channels; c++) sum += floatPcm ? buffer.getFloat() : buffer.getShort() / 32768f;
                            mono[monoLength++] = sum / channels;
                        }
                    }
                    codec.releaseOutputBuffer(out, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0 || monoLength >= mono.length) outputDone = true;
                }
            }
            if (monoLength < sampleRate * 4) throw new IllegalStateException("Audio insuficiente para analizar");
            long actualStartMs = firstUs >= 0 ? firstUs / 1000 : startMs;
            Result result = analyzeSamples(mono, monoLength, sampleRate, actualStartMs);
            result.durationMs = durationMs;
            return result;
        } finally {
            if (codec != null) { try { codec.stop(); } catch (Exception ignored) { } codec.release(); }
            extractor.release();
        }
    }

    /* =============================== Análisis =============================== */

    /** Analiza muestras mono (−1..1) que empiezan en {@code startMs} de la canción. */
    static Result analyzeSamples(float[] mono, int length, int sampleRate, long startMs) {
        Result result = new Result();
        result.windowStartMs = startMs;
        result.windowMs = Math.round(length * 1000.0 / sampleRate);
        result.peaks = peaks(mono, length, sampleRate, PEAK_BUCKET_MS);

        double[][] onsets = onsetEnvelopes(mono, length, sampleRate);
        double[] onset = onsets[0], lowOnset = onsets[1];
        result.bpm = estimateBpm(onset);
        double period = 6000.0 / result.bpm; // cuadros por pulso
        double phase = beatPhase(onset, period);
        int bar = downbeatInBar(lowOnset, onset, period, phase);
        result.downbeatMs = startMs + Math.round((phase + bar * period) * FRAME_MS);

        int[] key = estimateKey(mono, length, sampleRate);
        result.key = keyName(key[0], key[1] == 1);
        result.camelot = camelot(key[0], key[1] == 1);
        return result;
    }

    /** Pico absoluto por cubeta, normalizado al máximo de la ventana. */
    static float[] peaks(float[] mono, int length, int sampleRate, int bucketMs) {
        int perBucket = Math.max(1, sampleRate * bucketMs / 1000);
        int buckets = (length + perBucket - 1) / perBucket;
        float[] peaks = new float[buckets];
        float max = 1e-6f;
        for (int b = 0; b < buckets; b++) {
            float peak = 0;
            int end = Math.min(length, (b + 1) * perBucket);
            for (int i = b * perBucket; i < end; i++) peak = Math.max(peak, Math.abs(mono[i]));
            peaks[b] = peak;
            max = Math.max(max, peak);
        }
        for (int b = 0; b < buckets; b++) peaks[b] = Math.min(1f, peaks[b] / max);
        return peaks;
    }

    /**
     * Envolventes de inicio a 100 cuadros/s: [0] banda completa, [1] graves (< ~150 Hz,
     * el bombo). Diferencia positiva del logaritmo de la energía por cuadro.
     */
    static double[][] onsetEnvelopes(float[] mono, int length, int sampleRate) {
        int hop = Math.max(1, (int) Math.round(sampleRate * FRAME_MS / 1000.0));
        int frames = length / hop;
        double[] full = new double[frames], low = new double[frames];
        double a = MixFilterAudioProcessor.poleAlpha(sampleRate, 150);
        double lp1 = 0, lp2 = 0, prevFull = 0, prevLow = 0;
        for (int f = 0; f < frames; f++) {
            double energy = 0, lowEnergy = 0;
            for (int i = f * hop, end = i + hop; i < end; i++) {
                double x = mono[i];
                lp1 += a * (x - lp1);
                lp2 += a * (lp1 - lp2);
                energy += x * x;
                lowEnergy += lp2 * lp2;
            }
            double logFull = Math.log(1e-9 + energy / hop), logLow = Math.log(1e-9 + lowEnergy / hop);
            full[f] = f == 0 ? 0 : Math.max(0, logFull - prevFull);
            low[f] = f == 0 ? 0 : Math.max(0, logLow - prevLow);
            prevFull = logFull;
            prevLow = logLow;
        }
        for (int f = 0; f < frames; f++) full[f] += low[f];
        return new double[][]{full, low};
    }

    /**
     * Tempo por autocorrelación de la envolvente, con una preferencia suave por el rango
     * habitual (centro 115 BPM) para no confundir la mitad o el doble del pulso.
     */
    static double estimateBpm(double[] onset) {
        int n = onset.length;
        if (n < 400) return 120;
        double mean = 0;
        for (double v : onset) mean += v;
        mean /= n;
        double[] centered = new double[n];
        for (int i = 0; i < n; i++) centered[i] = onset[i] - mean;
        int minLag = 6000 / 200, maxLag = 6000 / 60;
        double[] score = new double[maxLag + 2];
        double best = -Double.MAX_VALUE;
        int bestLag = 50;
        for (int lag = minLag; lag <= maxLag + 1; lag++) {
            double sum = 0;
            for (int i = 0; i + lag < n; i++) sum += centered[i] * centered[i + lag];
            score[lag] = sum / (n - lag);
        }
        for (int lag = minLag; lag <= maxLag; lag++) {
            double bpm = 6000.0 / lag;
            double octaves = Math.log(bpm / 115.0) / Math.log(2);
            double weighted = score[lag] * Math.exp(-0.5 * (octaves / 0.9) * (octaves / 0.9));
            if (weighted > best) { best = weighted; bestLag = lag; }
        }
        // Interpolación parabólica: precisión por debajo de un cuadro.
        double lag = bestLag;
        if (bestLag > minLag && bestLag <= maxLag) {
            double l = score[bestLag - 1], c = score[bestLag], r = score[bestLag + 1];
            double denominator = l - 2 * c + r;
            if (denominator < 0) lag += Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / denominator));
        }
        return Math.max(60, Math.min(200, 6000.0 / lag));
    }

    /** Fase del pulso (en cuadros, 0..period) que más energía de inicio acumula. */
    static double beatPhase(double[] onset, double period) {
        double best = -1, bestPhase = 0;
        int steps = Math.max(1, (int) Math.round(period));
        for (int s = 0; s < steps; s++) {
            double phase = s * period / steps, sum = 0;
            for (double t = phase; t < onset.length; t += period) {
                int i = (int) Math.round(t);
                if (i < onset.length) sum += onset[i] + 0.5 * (i > 0 ? onset[i - 1] : 0) + 0.5 * (i + 1 < onset.length ? onset[i + 1] : 0);
            }
            if (sum > best) { best = sum; bestPhase = phase; }
        }
        return bestPhase;
    }

    /** Cuál de los 4 pulsos abre el compás: el de bombo más fuerte (0..3). */
    static int downbeatInBar(double[] lowOnset, double[] onset, double period, double phase) {
        double best = -1;
        int bestBeat = 0;
        for (int beat = 0; beat < 4; beat++) {
            double sum = 0;
            for (double t = phase + beat * period; t < lowOnset.length; t += 4 * period) {
                int i = (int) Math.round(t);
                if (i < lowOnset.length) sum += lowOnset[i] * 2 + onset[i] * 0.25;
            }
            if (sum > best) { best = sum; bestBeat = beat; }
        }
        return bestBeat;
    }

    /* ============================== Tonalidad ============================== */

    private static final double[] MAJOR_PROFILE = {6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88};
    private static final double[] MINOR_PROFILE = {6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17};
    private static final String[] NOTE = {"C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"};
    /** Número de Camelot por tónica: mayor (B) y menor (A). */
    private static final int[] CAMELOT_MAJOR = {8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1};
    private static final int[] CAMELOT_MINOR = {5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10};

    /** {tónica 0..11, 1 = menor}: croma por FFT + correlación de Krumhansl-Schmuckler. */
    static int[] estimateKey(float[] mono, int length, int sampleRate) {
        double[] chroma = chroma(mono, length, sampleRate);
        double best = -2;
        int tonic = 0, minor = 0;
        for (int mode = 0; mode < 2; mode++) {
            double[] profile = mode == 0 ? MAJOR_PROFILE : MINOR_PROFILE;
            for (int root = 0; root < 12; root++) {
                double r = correlation(chroma, profile, root);
                if (r > best) { best = r; tonic = root; minor = mode; }
            }
        }
        return new int[]{tonic, minor};
    }

    static double[] chroma(float[] mono, int length, int sampleRate) {
        // Diezmado ×4 por promedio (~11 kHz): las notas útiles están por debajo de 2 kHz.
        int factor = sampleRate >= 32_000 ? 4 : sampleRate >= 16_000 ? 2 : 1;
        int rate = sampleRate / factor;
        int size = 2048;
        double[] chroma = new double[12];
        double[] re = new double[size], im = new double[size], window = new double[size];
        for (int i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));
        int decimated = length / factor;
        for (int start = 0; start + size <= decimated; start += size) {
            for (int i = 0; i < size; i++) {
                double sum = 0;
                int base = (start + i) * factor;
                for (int k = 0; k < factor; k++) sum += mono[base + k];
                re[i] = sum / factor * window[i];
                im[i] = 0;
            }
            fft(re, im);
            for (int bin = 1; bin < size / 2; bin++) {
                double hz = bin * (double) rate / size;
                if (hz < 55 || hz > 2000) continue;
                double magnitude = Math.sqrt(re[bin] * re[bin] + im[bin] * im[bin]);
                int pitch = (int) Math.round(12 * Math.log(hz / 440.0) / Math.log(2)) + 9;
                chroma[((pitch % 12) + 12) % 12] += Math.log1p(magnitude);
            }
        }
        return chroma;
    }

    private static double correlation(double[] chroma, double[] profile, int root) {
        double meanC = 0, meanP = 0;
        for (int i = 0; i < 12; i++) { meanC += chroma[i]; meanP += profile[i]; }
        meanC /= 12; meanP /= 12;
        double num = 0, dc = 0, dp = 0;
        for (int i = 0; i < 12; i++) {
            double c = chroma[(i + root) % 12] - meanC, p = profile[i] - meanP;
            num += c * p; dc += c * c; dp += p * p;
        }
        return dc == 0 || dp == 0 ? 0 : num / Math.sqrt(dc * dp);
    }

    /** FFT radix-2 in situ. */
    static void fft(double[] re, double[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double angle = -2 * Math.PI / len, wr = Math.cos(angle), wi = Math.sin(angle);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    double xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    double next = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = next;
                }
            }
        }
    }

    static String keyName(int tonic, boolean minor) { return NOTE[((tonic % 12) + 12) % 12] + (minor ? "m" : ""); }

    static String camelot(int tonic, boolean minor) {
        int t = ((tonic % 12) + 12) % 12;
        return minor ? CAMELOT_MINOR[t] + "A" : CAMELOT_MAJOR[t] + "B";
    }
}
