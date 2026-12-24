package app.onda.music;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.content.FileProvider;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.Transformer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Clip para estados (Laboratorio): un video vertical de 15–30 s con la tarjeta de la canción
 * (portada y letra de ese momento) y el audio real de ese tramo. Solo con canciones que ya
 * están en el teléfono (descargadas o completas en la caché): no le pide nada a YouTube.
 */
@OptIn(markerClass = UnstableApi.class)
final class ClipMaker {
    interface Callback {
        void done(@Nullable String error);
    }

    static final long MIN_MS = 5_000;
    static final long MAX_MS = 30_000;
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private static volatile boolean busy;

    private ClipMaker() {}

    /** Recorta el tramo pedido a los límites del clip y de la canción. Devuelve {inicio, fin}. */
    static long[] window(long startMs, long durationMs, long songMs) {
        long length = Math.max(MIN_MS, Math.min(MAX_MS, durationMs));
        long start = Math.max(0, startMs);
        if (songMs > 0) {
            length = Math.min(length, songMs);
            start = Math.min(start, Math.max(0, songMs - length));
        }
        return new long[] { start, start + length };
    }

    static boolean available(Context context, String key) {
        return DownloadStore.completedFile(context, key) != null || AudioCache.completeKey(context, key) != null;
    }

    static void make(Context context, String key, byte[] png, long startMs, long durationMs, long songMs, String title, Callback callback) {
        if (busy) { callback.done("Ya se está creando un clip."); return; }
        busy = true;
        Context app = context.getApplicationContext();
        io.execute(() -> {
            try {
                File dir = new File(app.getCacheDir(), "clips");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("Sin carpeta temporal");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 3_600_000L) f.delete();
                File audio = audioFile(app, key, dir);
                if (audio == null) throw new IOException("Descarga la canción o escúchala entera una vez para poder recortarla.");
                File image = new File(dir, "card-" + System.currentTimeMillis() + ".png");
                try (FileOutputStream out = new FileOutputStream(image)) { out.write(png); }
                File output = new File(dir, "onda-clip-" + System.currentTimeMillis() + ".mp4");
                long[] span = window(startMs, durationMs, songMs);
                // El tramo se recorta aquí y no con el recorte del Transformer: con el audio
                // guardado (a menudo sin índice para saltar) el video salía desde el principio.
                File piece = new File(dir, "piece-" + System.currentTimeMillis() + ".wav");
                cutToWav(audio, span[0] * 1000L, span[1] * 1000L, piece);
                new Handler(Looper.getMainLooper()).post(() -> export(app, image, piece, output, span, title, callback));
            } catch (Exception error) {
                busy = false;
                callback.done(error.getMessage() == null ? "No se pudo crear el clip." : error.getMessage());
            }
        });
    }

    /** La canción en un archivo local: la descarga tal cual, o una copia de la caché. */
    @Nullable private static File audioFile(Context context, String key, File dir) throws IOException {
        File downloaded = DownloadStore.completedFile(context, key);
        if (downloaded != null) return downloaded;
        String full = AudioCache.completeKey(context, key);
        if (full == null) return null;
        File copy = new File(dir, "audio-" + DownloadStore.hash(key));
        if (copy.isFile() && copy.length() > 0) return copy;
        // Sin fuente de red: si algo faltara en la caché, falla en vez de descargar.
        CacheDataSource source = new CacheDataSource(AudioCache.get(context), null);
        try (FileOutputStream out = new FileOutputStream(copy)) {
            source.open(new DataSpec.Builder().setUri(Uri.parse("https://onda-cache.invalid/" + Uri.encode(key))).setKey(full).build());
            byte[] buffer = new byte[64 * 1024];
            int count;
            while ((count = source.read(buffer, 0, buffer.length)) != -1) out.write(buffer, 0, count);
        } catch (IOException error) {
            copy.delete();
            throw error;
        } finally {
            source.close();
        }
        return copy;
    }

    /**
     * Decodifica la canción y guarda en WAV (PCM 16 bits) solo lo que va de startUs a endUs.
     * Intenta saltar cerca del inicio; si el archivo no lo permite, decodifica desde el
     * principio y descarta lo anterior, así el tramo siempre es el elegido.
     */
    static void cutToWav(File source, long startUs, long endUs, File target) throws IOException {
        android.media.MediaExtractor extractor = new android.media.MediaExtractor();
        android.media.MediaCodec codec = null;
        try (java.io.RandomAccessFile out = new java.io.RandomAccessFile(target, "rw")) {
            extractor.setDataSource(source.getAbsolutePath());
            int track = -1;
            android.media.MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                android.media.MediaFormat candidate = extractor.getTrackFormat(i);
                String mime = candidate.getString(android.media.MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) { track = i; format = candidate; break; }
            }
            if (track < 0) throw new IOException("El archivo no tiene audio.");
            extractor.selectTrack(track);
            extractor.seekTo(Math.max(0, startUs - 2_000_000L), android.media.MediaExtractor.SEEK_TO_PREVIOUS_SYNC);
            codec = android.media.MediaCodec.createDecoderByType(format.getString(android.media.MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0);
            codec.start();
            int sampleRate = format.getInteger(android.media.MediaFormat.KEY_SAMPLE_RATE);
            int channels = format.getInteger(android.media.MediaFormat.KEY_CHANNEL_COUNT);
            out.setLength(0);
            out.write(new byte[44]); // cabecera, se escribe al final
            long written = 0;
            boolean inputDone = false, outputDone = false;
            android.media.MediaCodec.BufferInfo info = new android.media.MediaCodec.BufferInfo();
            long deadline = android.os.SystemClock.elapsedRealtime() + 60_000L;
            while (!outputDone) {
                if (android.os.SystemClock.elapsedRealtime() > deadline) throw new IOException("Se tardó demasiado en recortar.");
                if (!inputDone) {
                    int in = codec.dequeueInputBuffer(10_000);
                    if (in >= 0) {
                        java.nio.ByteBuffer buffer = codec.getInputBuffer(in);
                        int size = buffer == null ? -1 : extractor.readSampleData(buffer, 0);
                        long time = extractor.getSampleTime();
                        if (size < 0 || time > endUs) {
                            codec.queueInputBuffer(in, 0, 0, 0, android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(in, 0, size, time, 0);
                            extractor.advance();
                        }
                    }
                }
                int index = codec.dequeueOutputBuffer(info, 10_000);
                if (index == android.media.MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    android.media.MediaFormat actual = codec.getOutputFormat();
                    sampleRate = actual.getInteger(android.media.MediaFormat.KEY_SAMPLE_RATE);
                    channels = actual.getInteger(android.media.MediaFormat.KEY_CHANNEL_COUNT);
                } else if (index >= 0) {
                    if (info.size > 0 && info.presentationTimeUs >= startUs && info.presentationTimeUs < endUs) {
                        java.nio.ByteBuffer pcm = codec.getOutputBuffer(index);
                        if (pcm != null) {
                            byte[] chunk = new byte[info.size];
                            pcm.position(info.offset);
                            pcm.get(chunk, 0, info.size);
                            out.write(chunk);
                            written += info.size;
                        }
                    }
                    codec.releaseOutputBuffer(index, false);
                    if ((info.flags & android.media.MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0 || info.presentationTimeUs >= endUs) outputDone = true;
                }
            }
            if (written == 0) throw new IOException("No se pudo leer ese tramo de la canción.");
            out.seek(0);
            out.write(wavHeader(written, sampleRate, channels));
        } catch (IOException error) {
            target.delete();
            throw error;
        } catch (RuntimeException error) {
            target.delete();
            throw new IOException("Este teléfono no pudo leer la canción.", error);
        } finally {
            if (codec != null) { try { codec.stop(); } catch (RuntimeException ignored) { } codec.release(); }
            extractor.release();
        }
    }

    /** Cabecera RIFF/WAVE de 44 bytes para PCM de 16 bits. */
    static byte[] wavHeader(long dataBytes, int sampleRate, int channels) {
        java.nio.ByteBuffer header = java.nio.ByteBuffer.allocate(44).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        int byteRate = sampleRate * channels * 2;
        header.put(new byte[] { 'R', 'I', 'F', 'F' }).putInt((int) (36 + dataBytes)).put(new byte[] { 'W', 'A', 'V', 'E' });
        header.put(new byte[] { 'f', 'm', 't', ' ' }).putInt(16).putShort((short) 1).putShort((short) channels)
                .putInt(sampleRate).putInt(byteRate).putShort((short) (channels * 2)).putShort((short) 16);
        header.put(new byte[] { 'd', 'a', 't', 'a' }).putInt((int) dataBytes);
        return header.array();
    }

    private static void export(Context context, File image, File audio, File output, long[] span, String title, Callback callback) {
        try {
            long lengthMs = span[1] - span[0];
            EditedMediaItem card = new EditedMediaItem.Builder(
                    new MediaItem.Builder().setUri(Uri.fromFile(image)).setImageDurationMs(lengthMs).build())
                    .setFrameRate(30)
                    .build();
            EditedMediaItem sound = new EditedMediaItem.Builder(
                    MediaItem.fromUri(Uri.fromFile(audio)))
                    .setRemoveVideo(true)
                    .build();
            Composition composition = new Composition.Builder(
                    new EditedMediaItemSequence.Builder(java.util.Collections.singleton(C.TRACK_TYPE_VIDEO)).addItem(card).build(),
                    new EditedMediaItemSequence.Builder(java.util.Collections.singleton(C.TRACK_TYPE_AUDIO)).addItem(sound).build()).build();
            Transformer transformer = new Transformer.Builder(context)
                    .setVideoMimeType(MimeTypes.VIDEO_H264)
                    .setAudioMimeType(MimeTypes.AUDIO_AAC)
                    .addListener(new Transformer.Listener() {
                        @Override public void onCompleted(Composition done, ExportResult result) {
                            busy = false;
                            image.delete();
                            audio.delete();
                            try {
                                share(context, output, title);
                                callback.done(null);
                            } catch (Exception error) {
                                callback.done("El clip se creó, pero no se pudo compartir.");
                            }
                        }

                        @Override public void onError(Composition done, ExportResult result, ExportException error) {
                            busy = false;
                            image.delete();
                            audio.delete();
                            output.delete();
                            callback.done("Este teléfono no pudo crear el video.");
                        }
                    })
                    .build();
            transformer.start(composition, output.getAbsolutePath());
        } catch (Exception error) {
            busy = false;
            callback.done("Este teléfono no pudo crear el video.");
        }
    }

    private static void share(Context context, File video, String title) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", video);
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType("video/mp4")
                .putExtra(Intent.EXTRA_STREAM, uri)
                .putExtra(Intent.EXTRA_TEXT, title == null ? "" : title)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(send, "Compartir clip");
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        context.startActivity(chooser);
    }
}
