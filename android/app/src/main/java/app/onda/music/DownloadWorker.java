package app.onda.music;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.work.ForegroundInfo;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;

/** Descarga durable, reintentos acotados, cancelación y commit atómico de archivo + índice. */
public final class DownloadWorker extends Worker {
    private volatile HttpURLConnection connection;
    private volatile File partial;
    private String title = "Canción";
    private int progress;
    public DownloadWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }
    @NonNull @Override public ForegroundInfo getForegroundInfo() {
        String channelId = "onda-downloads";
        NotificationManager manager = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(new NotificationChannel(channelId, "Descargas de música", NotificationManager.IMPORTANCE_LOW));
        android.app.PendingIntent launch = android.app.PendingIntent.getActivity(getApplicationContext(), 0, new Intent(getApplicationContext(), MainActivity.class), android.app.PendingIntent.FLAG_IMMUTABLE | android.app.PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notification = new NotificationCompat.Builder(getApplicationContext(), channelId)
                .setSmallIcon(R.drawable.ic_onda_notification).setContentTitle("ONDA · " + title)
                .setContentText(progress > 0 ? "Descargando · " + progress + "%" : "Preparando descarga…")
                .setProgress(100, progress, progress == 0).setOngoing(true).setOnlyAlertOnce(true).setSilent(true)
                .setContentIntent(launch).addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancelar", WorkManager.getInstance(getApplicationContext()).createCancelPendingIntent(getId()));
        int id = 1000 + (getId().hashCode() & 0x0fffffff);
        return Build.VERSION.SDK_INT >= 29
                ? new ForegroundInfo(id, notification.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                : new ForegroundInfo(id, notification.build());
    }
    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        String key = getInputData().getString("key");
        String generation = getInputData().getString("generation");
        if (key == null || generation == null) return Result.failure();
        JSONObject record = DownloadStore.get(context, key);
        if (record == null || !generation.equals(record.optString("generation")) || "cancelled".equals(record.optString("status"))) return Result.failure();
        try {
            JSONObject track = record.getJSONObject("track");
            title = track.optString("title", "Canción");
            setForegroundAsync(getForegroundInfo()).get();
            if (!DownloadStore.update(context, key, generation, new JSONObject().put("status", "resolving").put("error", JSONObject.NULL).put("bytes", 0).put("progress", 0))) return Result.failure();
            String backend = record.optString("backend");
            SongResolver.Source source = SongResolver.resolveForDownload(track, backend, record.optString("quality", DownloadQuality.HIGH));
            if (!source.verified) {
                try { source = AudioHttp.verify(source); }
                catch (IOException fastProbeFailed) {
                    SongResolver.forgetNetwork(track, backend);
                    source = SongResolver.resolveNetwork(track, backend, true);
                }
            }
            if (isStopped()) return Result.failure();
            // Datos móviles lentos: margen amplio para no matar descargas sanas.
            connection = AudioHttp.open(source.url, "bytes=0-", source.headers, 15000, 30000);
            long expected = AudioTransfer.expectedLength(connection.getResponseCode(), connection.getHeaderField("Content-Range"), connection.getContentLengthLong());
            String contentType = connection.getContentType();
            if (contentType != null && !SongResolver.isAudioMime(contentType) && !AudioHttp.genericMime(contentType)) throw new AudioFailure("download", "AUDIO_INVALID_BODY", "La fuente devolvió una página, no un archivo de audio.");
            // Si un CDN usa octet-stream, exigir igualmente la cabecera del contenedor real.
            String mime = contentType != null && SongResolver.isAudioMime(contentType) ? contentType.split(";")[0].trim() : source.mime;
            String extension = extension(mime);
            partial = new File(DownloadStore.directory(context), DownloadStore.hash(key) + "." + getId() + ".part");
            File target = new File(DownloadStore.directory(context), DownloadStore.hash(key) + "." + extension);
            if (!DownloadStore.update(context, key, generation, new JSONObject().put("status", "downloading").put("totalBytes", Math.max(0, expected)))) return Result.failure();
            long bytes;
            try (InputStream input = connection.getInputStream()) {
                bytes = AudioTransfer.copy(input, partial, expected, mime, this::isStopped, (written, percentage) -> {
                    progress = percentage;
                    try {
                        if (!DownloadStore.update(context, key, generation, new JSONObject().put("bytes", written).put("progress", progress))) throw new AudioFailure("download", "AUDIO_CANCELLED", "Descarga cancelada.");
                    } catch (org.json.JSONException error) { throw new IOException("No se pudo actualizar la descarga."); }
                    setForegroundAsync(getForegroundInfo());
                });
            }
            if (isStopped()) return Result.failure();
            if (!DownloadStore.complete(context, key, generation, partial, target, source.videoId, mime, bytes)) return Result.failure();
            partial = null;
            saveLyricsForOffline(context, key, track, backend);
            return Result.success();
        } catch (Exception error) {
            if (!isStopped()) {
                try {
                    boolean retry = getRunAttemptCount() < 2;
                    AudioFailure failure = AudioFailure.from(error, "download");
                    DownloadStore.update(context, key, generation, new JSONObject().put("status", retry ? "queued" : "failed")
                            .put("errorCode", failure.code).put("errorStage", failure.stage)
                            .put("error", retry ? "Se reintentará automáticamente. " + failure.getMessage() : failure.getMessage()));
                    return retry ? Result.retry() : Result.failure();
                } catch (Exception ignored) { /* error de almacenamiento */ }
            }
            return Result.failure();
        } finally {
            if (connection != null) connection.disconnect();
            if (partial != null) partial.delete();
        }
    }
    @Override public void onStopped() {
        if (connection != null) connection.disconnect();
        String key = getInputData().getString("key"), generation = getInputData().getString("generation");
        if (key == null || generation == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                boolean cancelled = getStopReason() == androidx.work.WorkInfo.STOP_REASON_CANCELLED_BY_APP;
                DownloadStore.update(getApplicationContext(), key, generation, new JSONObject().put("status", cancelled ? "cancelled" : "queued"));
            } else {
                // WorkManager aporta el estado sin llamar a la API 31 en Android 7–11.
                com.google.common.util.concurrent.ListenableFuture<androidx.work.WorkInfo> info = WorkManager.getInstance(getApplicationContext()).getWorkInfoById(getId());
                info.addListener(() -> {
                    try {
                        androidx.work.WorkInfo saved = info.get();
                        boolean cancelled = saved != null && saved.getState() == androidx.work.WorkInfo.State.CANCELLED;
                        DownloadStore.update(getApplicationContext(), key, generation, new JSONObject().put("status", cancelled ? "cancelled" : "queued"));
                    } catch (Exception ignored) { /* reconciliar al reabrir */ }
                }, Runnable::run);
            }
        } catch (Exception ignored) { /* reconciliar en el próximo inicio si falta espacio */ }
    }
    static String extension(String mime) { return AudioFile.extension(mime); }
    /** Guarda la letra junto a la descarga para verla en el auto sin conexión. Nunca hace fallar la descarga. */
    private static void saveLyricsForOffline(android.content.Context context, String key, JSONObject track, String backend) {
        try {
            CarLyrics stored = CarLyrics.load(context, key);
            if (stored != null && !stored.missing) return;
            CarLyrics fetched = CarLyrics.fetch(backend, track);
            if (fetched != null) CarLyrics.save(context, key, fetched);
        } catch (RuntimeException ignored) { /* sin letra: la canción sigue descargada */ }
    }
}
