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
                new Handler(Looper.getMainLooper()).post(() -> export(app, image, audio, output, span, title, callback));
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

    private static void export(Context context, File image, File audio, File output, long[] span, String title, Callback callback) {
        try {
            long lengthMs = span[1] - span[0];
            EditedMediaItem card = new EditedMediaItem.Builder(
                    new MediaItem.Builder().setUri(Uri.fromFile(image)).setImageDurationMs(lengthMs).build())
                    .setFrameRate(30)
                    .build();
            EditedMediaItem sound = new EditedMediaItem.Builder(
                    new MediaItem.Builder()
                            .setUri(Uri.fromFile(audio))
                            .setClippingConfiguration(new MediaItem.ClippingConfiguration.Builder()
                                    .setStartPositionMs(span[0]).setEndPositionMs(span[1]).build())
                            .build())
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
