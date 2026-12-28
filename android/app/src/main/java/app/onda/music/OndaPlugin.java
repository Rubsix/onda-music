package app.onda.music;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.StatFs;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Bridge local, nunca habilitado para navegación remota. No guarda cookies en preferencias. */
@UnstableApi
@CapacitorPlugin(name = "Onda", permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }),
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public final class OndaPlugin extends Plugin {
    private LiviNativeTts liviTts;
    private MediaPlayer liviNeuralPlayer;
    private File liviNeuralFile;
    private PluginCall liviNeuralCall;
    private static final String WORK_TAG = "onda-download";
    private static final String GENERATION_TAG = "onda-generation-";
    /** Veces que una descarga interrumpida se reprograma sola antes de rendirse. */
    private static final int MAX_AUTO_REQUEUE = 3;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Análisis de audio del editor de Mix: aparte de io para no frenar descargas ni sesión. */
    private final ExecutorService analysis = Executors.newFixedThreadPool(2);
    private ListenableFuture<MediaController> controllerFuture;
    private MediaController controller;
    private SecureSessionStore secure;
    private SharedPreferences downloadPrefs;
    private SharedPreferences.OnSharedPreferenceChangeListener downloadListener;
    private SharedPreferences notificationActionPrefs;
    private SharedPreferences.OnSharedPreferenceChangeListener notificationActionListener;
    private boolean visible = true;
    private long sentRevision = -1;
    private boolean authPending;
    private final java.util.concurrent.atomic.AtomicBoolean downloadEventPending = new java.util.concurrent.atomic.AtomicBoolean(false);
    private final java.util.concurrent.atomic.AtomicLong downloadEventVersion = new java.util.concurrent.atomic.AtomicLong();
    @Override public void load() {
        UpdateInstallReceiver.listener = new UpdateInstallReceiver.Listener() {
            @Override public boolean onConfirm(Intent confirm) {
                Activity activity = getActivity();
                if (activity == null || activity.isFinishing()) return false;
                try { activity.startActivity(confirm); return true; } catch (Exception error) { return false; }
            }
            @Override public void onStatus(String status, String message) {
                handler.post(() -> notifyListeners("updateInstallStatus", new JSObject().put("status", status).put("message", message == null ? "" : message)));
            }
        };
        LabMotion.listener = new LabMotion.Listener() {
            @Override public void onCadence(int stepsPerMinute) { notifyListeners("labCadence", new JSObject().put("spm", stepsPerMinute)); }
            @Override public void onGesture(String name) { notifyListeners("labGesture", new JSObject().put("name", name)); }
        };
        secure = new SecureSessionStore(getContext());
        SpotifyLoginActivity.clearAuthData(null);
        downloadPrefs = DownloadStore.prefs(getContext());
        downloadListener = (prefs, key) -> handler.post(this::emitDownloads);
        downloadPrefs.registerOnSharedPreferenceChangeListener(downloadListener);
        notificationActionPrefs = NotificationActionStore.preferences(getContext());
        notificationActionListener = (prefs, key) -> handler.post(this::emitPendingNotificationActions);
        notificationActionPrefs.registerOnSharedPreferenceChangeListener(notificationActionListener);
        handler.post(() -> {
            connect();
            handler.post(tick);
        });
    }
    private void connect() {
        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), OndaPlaybackService.class));
        controllerFuture = new MediaController.Builder(getContext(), token).buildAsync();
        controllerFuture.addListener(() -> {
            try {
                controller = controllerFuture.get();
                controller.addListener(new Player.Listener() {
                    @Override public void onEvents(Player player, Player.Events events) { if (visible) emitState(); }
                });
                emitState();
            } catch (Exception ignored) { /* los métodos resuelven con error explícito */ }
        }, ContextCompat.getMainExecutor(getContext()));
    }
    private interface ServiceAction { void run(OndaPlaybackService service) throws Exception; }
    private void service(PluginCall call, ServiceAction action) {
        handler.post(() -> {
            if (controllerFuture == null || (controller != null && !controller.isConnected())) connect();
            controllerFuture.addListener(() -> {
                try {
                    controllerFuture.get();
                    OndaPlaybackService current = OndaPlaybackService.instance;
                    if (current == null) throw new IllegalStateException();
                    action.run(current);
                    emitState();
                } catch (Exception error) { call.reject("No se pudo completar la operación de audio. Reabre ONDA e inténtalo de nuevo."); }
            }, ContextCompat.getMainExecutor(getContext()));
        });
    }
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (!visible) return;
            emitState();
            handler.postDelayed(this, 500);
        }
    };
    private void emitState() {
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (!visible || service == null) return;
        long revision = service.revision();
        notifyListeners("playerState", service.snapshot(sentRevision != revision));
        sentRevision = revision;
    }
    private void emitDownloads() {
        long version = downloadEventVersion.incrementAndGet();
        if (!visible || !downloadEventPending.compareAndSet(false, true)) return;
        io.execute(() -> {
            JSObject data = downloads();
            handler.post(() -> {
                if (visible) notifyListeners("downloadsChanged", data);
                downloadEventPending.set(false);
                if (visible && version != downloadEventVersion.get()) emitDownloads();
            });
        });
    }
    private JSObject downloads() { return new JSObject().put("downloads", DownloadStore.list(getContext())); }
    private void emitPendingNotificationActions() {
        if (!visible) return;
        org.json.JSONArray actions = NotificationActionStore.list(getContext());
        if (actions.length() > 0) notifyListeners("notificationActionsChanged", new JSObject().put("actions", actions));
    }
    /**
     * Número entero de la llamada. call.getLong() solo acepta Long, y un número de
     * JavaScript como 75000 llega como Integer (o Double): devolvía el valor por defecto
     * y el clip salía siempre desde el segundo 0.
     */
    static long longArg(PluginCall call, String name, long fallback) {
        return PluginArgs.toLong(call.getData().opt(name), fallback);
    }
    @PluginMethod public void getPendingNotificationActions(PluginCall call) {
        call.resolve(new JSObject().put("actions", NotificationActionStore.list(getContext())));
    }
    @PluginMethod public void ackNotificationAction(PluginCall call) {
        long id = longArg(call, "id", 0L);
        io.execute(() -> {
            try { NotificationActionStore.acknowledge(getContext(), id); call.resolve(); }
            catch (Exception error) { call.reject("No se pudo confirmar la acción de notificación."); }
        });
    }
    @PluginMethod public void getState(PluginCall call) { service(call, current -> call.resolve(current.snapshot(true))); }
    @PluginMethod public void share(PluginCall call) {
        String text = call.getString("text", "");
        String url = call.getString("url", "");
        String title = call.getString("title", "ONDA");
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_TITLE, title)
                .putExtra(Intent.EXTRA_TEXT, text + (url == null || url.isEmpty() ? "" : "\n" + url));
        Intent chooser = Intent.createChooser(send, title);
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(chooser);
        call.resolve();
    }
    /** Comparte una imagen PNG (tarjetas de canción o de letra) con el selector del sistema. */
    @PluginMethod public void shareImage(PluginCall call) {
        String base64 = call.getString("base64", "");
        String text = call.getString("text", "");
        String title = call.getString("title", "ONDA");
        if (base64 == null || base64.isEmpty() || base64.length() > 12_000_000) { call.reject("Imagen inválida."); return; }
        io.execute(() -> {
            try {
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                java.io.File dir = new java.io.File(getContext().getCacheDir(), "share");
                if (!dir.exists() && !dir.mkdirs()) throw new java.io.IOException("Sin carpeta temporal");
                java.io.File[] old = dir.listFiles();
                if (old != null) for (java.io.File f : old) if (System.currentTimeMillis() - f.lastModified() > 3_600_000L) f.delete();
                java.io.File file = new java.io.File(dir, "onda-" + System.currentTimeMillis() + ".png");
                try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) { out.write(bytes); }
                android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent send = new Intent(Intent.ACTION_SEND)
                        .setType("image/png")
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .putExtra(Intent.EXTRA_TEXT, text == null ? "" : text)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, title);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getContext().startActivity(chooser);
                call.resolve();
            } catch (Exception error) { call.reject("No se pudo compartir la imagen."); }
        });
    }
    /**
     * Guarda una imagen PNG en la galería (Imágenes/ONDA) con MediaStore. No pide permisos:
     * en Android 9 o anterior responde unsupported y la interfaz abre el menú de compartir.
     */
    @PluginMethod public void saveImage(PluginCall call) {
        String base64 = call.getString("base64", "");
        String rawName = call.getString("fileName", "onda.png");
        if (base64 == null || base64.isEmpty() || base64.length() > 12_000_000) { call.reject("Imagen inválida."); return; }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { JSObject out = new JSObject(); out.put("saved", false); out.put("unsupported", true); call.resolve(out); return; }
        String clean = (rawName == null ? "onda" : rawName).replaceAll("[^A-Za-z0-9._-]+", "-").replaceAll("^-+|-+$", "");
        if (clean.isEmpty()) clean = "onda";
        final String fileName = clean.toLowerCase(java.util.Locale.ROOT).endsWith(".png") ? clean : clean + ".png";
        io.execute(() -> {
            android.content.ContentResolver resolver = getContext().getContentResolver();
            android.content.ContentValues values = new android.content.ContentValues();
            values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, fileName);
            values.put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png");
            values.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/ONDA");
            values.put(android.provider.MediaStore.Images.Media.IS_PENDING, 1);
            Uri uri = null;
            try {
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                uri = resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new java.io.IOException("Sin destino");
                try (java.io.OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new java.io.IOException("Sin destino");
                    out.write(bytes);
                }
                values.clear();
                values.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                JSObject out = new JSObject();
                out.put("saved", true);
                call.resolve(out);
            } catch (Exception error) {
                if (uri != null) { try { resolver.delete(uri, null, null); } catch (Exception ignored) { } }
                call.reject("No se pudo guardar la imagen.");
            }
        });
    }
    @PluginMethod public void setQueue(PluginCall call) {
        service(call, current -> {
            current.setQueue(call.getArray("tracks", new JSArray()), call.getInt("index", 0), longArg(call, "positionMs", 0L), call.getBoolean("play", true), call.getString("backend", ""), call.getString("contextId"));
            call.resolve();
        });
    }
    @PluginMethod public void updateQueue(PluginCall call) {
        service(call, current -> { current.updateQueue(call.getArray("tracks", new JSArray()), call.getInt("index", 0), call.getString("contextId")); call.resolve(); });
    }
    @PluginMethod public void prefetch(PluginCall call) {
        service(call, current -> {
            if (Boolean.TRUE.equals(call.getBoolean("matchOnly", false))) current.prefetchMatches(call.getArray("tracks", new JSArray()), call.getString("backend", ""));
            else current.prefetch(call.getArray("tracks", new JSArray()), call.getString("backend", ""), Boolean.TRUE.equals(call.getBoolean("visible", false)));
            call.resolve();
        });
    }
    /** De estas canciones, las que suenan sin red: descargadas o enteras en la caché. */
    @PluginMethod public void offlineKeys(PluginCall call) {
        JSArray keys = call.getArray("keys", new JSArray());
        Context context = getContext();
        java.util.Set<String> cached = AudioCache.completeSongKeys(context);
        JSArray playable = new JSArray();
        for (int i = 0; i < keys.length(); i++) {
            String key = keys.optString(i, "");
            if (!key.isEmpty() && (cached.contains(key) || DownloadStore.completedFile(context, key) != null)) playable.put(key);
        }
        call.resolve(new JSObject().put("keys", playable));
    }
    @PluginMethod public void control(PluginCall call) {
        service(call, current -> {
            current.control(call.getString("action", ""), call.getDouble("value", 0.0), call.getString("key", ""));
            call.resolve();
        });
    }
    @PluginMethod public void startJamHost(PluginCall call) {
        service(call, current -> {
            current.startJamHost(call.getString("code", ""), call.getString("hostToken", ""), call.getString("backend", ""));
            current.setJamHostUiVisible(visible);
            call.resolve();
        });
    }
    @PluginMethod public void stopJamHost(PluginCall call) {
        service(call, current -> {
            current.stopJamHost(call.getString("code", ""), call.getString("hostToken", ""));
            call.resolve();
        });
    }
    @PluginMethod public void startJamGuest(PluginCall call) {
        service(call, current -> {
            current.startJamGuest(call.getString("code", ""), call.getString("guestToken", ""), call.getString("backend", ""), call.getString("name", ""));
            current.setJamHostUiVisible(visible);
            call.resolve();
        });
    }
    /** Jam del invitado: velocidad de ajuste (nudge, 0.96 a 1.04) y retraso manual (latencyMs). */
    @PluginMethod public void setJamTuning(PluginCall call) {
        service(call, current -> {
            Double nudge = call.getDouble("nudge");
            if (nudge != null) current.setJamNudge(nudge);
            Integer latency = call.getInt("latencyMs");
            if (latency != null) current.setJamLatency(latency);
            call.resolve();
        });
    }
    @PluginMethod public void stopJamGuest(PluginCall call) {
        service(call, current -> {
            current.stopJamGuest(call.getString("code", ""), call.getString("guestToken", ""));
            call.resolve();
        });
    }
    private String appVersion() {
        try {
            android.content.pm.PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return info.versionName == null ? "unknown" : info.versionName;
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) { return "unknown"; }
    }
    @PluginMethod public void downloadUpdate(PluginCall call) {
        String url = call.getString("url", "");
        int versionCode = call.getInt("versionCode", 0);
        String versionName = call.getString("versionName", "");
        String sha256 = call.getString("sha256", "");
        io.execute(() -> {
            try {
                final long[] lastSentAt = { 0L };
                final int[] lastPercent = { -2 };
                AndroidUpdateManager.DownloadResult result = AndroidUpdateManager.download(getContext(), url, versionCode, versionName, sha256, (downloaded, total) -> {
                    int percent = total > 0 ? (int) Math.min(100L, downloaded * 100L / total) : -1;
                    long now = android.os.SystemClock.elapsedRealtime();
                    if (percent != lastPercent[0] || now - lastSentAt[0] >= 180L) {
                        lastPercent[0] = percent; lastSentAt[0] = now;
                        handler.post(() -> notifyListeners("updateDownloadProgress", new JSObject()
                                .put("downloadedBytes", downloaded).put("totalBytes", total).put("progress", percent)));
                    }
                });
                call.resolve(new JSObject().put("alreadyDownloaded", result.alreadyDownloaded));
            } catch (Exception error) {
                String message = error.getMessage();
                call.reject(message == null || message.isEmpty() ? "No se pudo descargar o verificar la actualización." : message);
            }
        });
    }
    /** ¿Puede ONDA actualizarse sola, sin que Android pida confirmación? */
    @PluginMethod public void updateCapabilities(PluginCall call) {
        call.resolve(new JSObject().put("silent", AndroidUpdateManager.canInstallSilently(getContext())));
    }
    @PluginMethod public void installUpdate(PluginCall call) {
        int versionCode = call.getInt("versionCode", 0);
        String versionName = call.getString("versionName", "");
        String sha256 = call.getString("sha256", "");
        Activity activity = getActivity();
        if (activity == null) { call.reject("No se pudo abrir el instalador de Android."); return; }
        activity.runOnUiThread(() -> {
            try {
                boolean permissionRequired = AndroidUpdateManager.install(activity, versionCode, versionName, sha256, Boolean.TRUE.equals(call.getBoolean("classic", false)));
                call.resolve(new JSObject().put("permissionRequired", permissionRequired));
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "No se pudo abrir el instalador de Android." : error.getMessage());
            }
        });
    }
    /** Historial de rechazos de YouTube guardado en el teléfono (sin enlaces ni identidades). */
    @PluginMethod public void audioEvents(PluginCall call) {
        if (call.getBoolean("clear", false)) AudioEvents.clear(getContext());
        try { call.resolve(new JSObject().put("events", new JSArray(AudioEvents.list(getContext()).toString()))); }
        catch (org.json.JSONException broken) { call.resolve(new JSObject().put("events", new JSArray())); }
    }
    @PluginMethod public void checkAudio(PluginCall call) {
        handler.post(() -> {
            JSONObject current = OndaPlaybackService.instance == null ? null : OndaPlaybackService.instance.currentTrackCopy();
            JSONObject selected = current;
            if (selected == null) selected = new JSObject().put("key", "yt:jNQXAC9IVRw").put("videoId", "jNQXAC9IVRw").put("title", "Prueba de audio público");
            JSONObject track = selected;
            JSObject playback = OndaPlaybackService.instance == null ? new JSObject() : OndaPlaybackService.instance.playbackTiming();
            String backend = call.getString("backend", "");
            io.execute(() -> {
                long started = android.os.SystemClock.elapsedRealtime();
                JSObject result = new JSObject().put("androidSdk", Build.VERSION.SDK_INT).put("device", Build.MANUFACTURER + " " + Build.MODEL).put("appVersion", appVersion())
                        .put("test", current == null ? "public-video" : "current-track").put("lastPlayback", playback);
                try {
                    SongResolver.SourceResolution resolution = SongResolver.resolveNetworkWithStatus(track, backend, false);
                    boolean cached = resolution.cacheHit, joinedWarmup = resolution.joinedFlight;
                    SongResolver.Source source = resolution.source;
                    long probeStarted = android.os.SystemClock.elapsedRealtime();
                    try { AudioHttp.verify(source); }
                    catch (IOException fastProbeFailed) {
                        SongResolver.forgetNetwork(track, backend);
                        resolution = SongResolver.resolveNetworkWithStatus(track, backend, true);
                        cached = resolution.cacheHit; joinedWarmup = resolution.joinedFlight;
                        source = resolution.source;
                        probeStarted = android.os.SystemClock.elapsedRealtime();
                        AudioHttp.verify(source);
                    }
                    JSONObject timing = new JSONObject(source.timing).put("probeMs", android.os.SystemClock.elapsedRealtime() - probeStarted);
                    result.put("cacheHit", cached).put("warmupJoin", joinedWarmup).put("resolutionPath", source.resolutionPath).put("searchPath", source.searchPath).put("timing", timing);
                    result.put("ok", true).put("stage", "probe").put("provider", source.provider).put("mime", source.mime).put("videoId", source.videoId)
                            .put("message", "Se abrió y verificó audio desde el teléfono. Esta prueba no comprueba el altavoz ni descarga la canción completa.");
                } catch (Exception error) {
                    AudioFailure failure = AudioFailure.from(error, "extract");
                    result.put("ok", false).put("stage", failure.stage).put("code", failure.code).put("httpStatus", failure.httpStatus).put("message", failure.getMessage())
                            .put("detail", failure.detail);
                }
                result.put("elapsedMs", android.os.SystemClock.elapsedRealtime() - started);
                result.put("lastPlayback", playback);
                call.resolve(result);
            });
        });
    }
    @PluginMethod public void getRadio(PluginCall call) {
        JSObject track = call.getObject("track");
        if (track == null) { call.reject("Canción inválida."); return; }
        String backend = call.getString("backend", "");
        io.execute(() -> {
            try {
                String videoId = SongResolver.resolveVideo(track, SongResolver.validateBackend(backend));
                call.resolve(new JSObject().put("tracks", NativeYoutube.radio(videoId)));
            } catch (Exception error) { call.reject("No hay radio disponible para esta canción ahora."); }
        });
    }
    /** Videos similares a un video concreto (sección Videos): sin re-resolver la canción. */
    @PluginMethod public void getVideoRadio(PluginCall call) {
        String videoId = call.getString("videoId", "");
        if (videoId == null || !videoId.matches("[A-Za-z0-9_-]{11}")) { call.reject("Video inválido."); return; }
        String id = videoId;
        io.execute(() -> {
            try { call.resolve(new JSObject().put("tracks", NativeYoutube.radio(id))); }
            catch (Exception error) { call.reject("No hay videos similares disponibles ahora."); }
        });
    }
    @PluginMethod public void setEqualizer(PluginCall call) {
        service(call, current -> {
            // «normalize» es el refuerzo fijo de +3 dB: antes no llegaba al motor y el interruptor no hacía nada.
            JSObject settings = new JSObject().put("enabled", call.getBoolean("enabled", true)).put("preamp", call.getDouble("preamp", 0.0))
                    .put("normalize", Boolean.TRUE.equals(call.getBoolean("normalize", false))).put("gains", call.getArray("gains", new JSArray()));
            call.resolve(new JSObject().put("supported", current.setEqualizer(settings)));
        });
    }
    @PluginMethod public void setPlaybackParameters(PluginCall call) {
        service(call, current -> {
            current.setPlaybackParameters(call.getDouble("speed", 1.0), call.getDouble("pitchSemitones", 0.0));
            call.resolve();
        });
    }
    @PluginMethod public void setTransientGain(PluginCall call) {
        service(call, current -> {
            current.setTransientGain(call.getDouble("gain", 1.0));
            call.resolve();
        });
    }
    @PluginMethod public void setToneShaping(PluginCall call) {
        service(call, current -> {
            current.setToneShaping(call.getDouble("bassDb", 0.0), call.getDouble("presenceDb", 0.0),
                    call.getDouble("width", 1.0), call.getDouble("balance", 0.0),
                    Boolean.TRUE.equals(call.getBoolean("leveler", false)),
                    call.getDouble("trebleDb", 0.0), call.getDouble("vocalCut", 0.0));
            call.resolve();
        });
    }
    @PluginMethod public void setSpatial8D(PluginCall call) {
        service(call, current -> {
            current.setSpatial8D(Boolean.TRUE.equals(call.getBoolean("enabled", false)),
                    call.getDouble("depth", 0.8), call.getDouble("cycleSeconds", 8.0),
                    call.getDouble("roominess", 0.4),
                    Boolean.TRUE.equals(call.getBoolean("realism", false)));
            current.setSpatial8DMode(call.getInt("mode", Spatial8dAudioProcessor.MODE_ORBIT));
            call.resolve();
        });
    }
    @PluginMethod public void setReverb(PluginCall call) {
        service(call, current -> {
            current.setReverb(call.getInt("type", ReverbAudioProcessor.OFF), call.getDouble("amount", 0.45),
                    call.getDouble("decay", 0.5), call.getDouble("preDelayMs", 0.0),
                    call.getDouble("brightness", 0.5));
            call.resolve();
        });
    }
    @PluginMethod public void setCreativeFx(PluginCall call) {
        service(call, current -> {
            current.setCreativeFx(call.getInt("type", CreativeFxAudioProcessor.OFF), call.getDouble("amount", 0.75));
            call.resolve();
        });
    }
    @PluginMethod public void startMix(PluginCall call) {
        JSObject a = call.getObject("a"), b = call.getObject("b");
        if (a == null || b == null) { call.reject("Elige las dos canciones de la mezcla."); return; }
        JSObject cfg = new JSObject()
                .put("outPointMs", call.getDouble("outPointMs", 0.0))
                .put("inPointMsB", call.getDouble("inPointMsB", 0.0))
                .put("speedB", call.getDouble("speedB", 1.0))
                .put("bpmA", call.getDouble("bpmA", 120.0))
                .put("preRollMs", call.getDouble("preRollMs", 6000.0))
                .put("preview", call.getBoolean("preview", true))
                .put("songSpeedPctA", call.getDouble("songSpeedPctA", 0.0))
                .put("songSpeedPctB", call.getDouble("songSpeedPctB", 0.0))
                .put("backend", call.getString("backend", ""));
        Double duration = call.getDouble("durationMs");
        if (duration != null) cfg.put("durationMs", duration);
        JSObject program = call.getObject("program");
        if (program != null) cfg.put("program", program);
        service(call, current -> { try { current.startMix(a, b, cfg); call.resolve(); } catch (Exception error) { call.reject(error.getMessage()); } });
    }
    /** Cambia la transición de la vista previa en curso sin volver a empezarla. */
    @PluginMethod public void updateMixPreview(PluginCall call) {
        JSObject program = call.getObject("program");
        Double duration = call.getDouble("durationMs");
        if (program == null) { call.reject("Falta la transición."); return; }
        service(call, current -> { current.updateMixPreview(program, duration == null ? -1 : Math.round(duration)); call.resolve(); });
    }
    /** Canciones ocultas por playlist y pospuestas: el servicio las salta. */
    @PluginMethod public void setYouTubeMode(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        service(call, current -> { current.setYouTubeMode(enabled); call.resolve(); });
    }
    /** Ahorro de datos: off | cellular | always. */
    @PluginMethod public void setDataSaver(PluginCall call) {
        DataSaver.setMode(getContext(), call.getString("mode", DataSaver.OFF));
        call.resolve();
    }
    @PluginMethod public void getAudioCacheInfo(PluginCall call) {
        new Thread(() -> {
            JSObject out = new JSObject();
            out.put("usedBytes", AudioCache.usedBytes(getContext()));
            out.put("limitBytes", AudioCache.limitBytes(getContext()));
            out.put("songs", AudioCache.completeSongs(getContext()));
            call.resolve(out);
        }, "onda-cache-info").start();
    }
    /* ---------------- Laboratorio (ONDA Test) ---------------- */
    @PluginMethod public void labAmbient(PluginCall call) {
        String action = call.getString("action", "start");
        float volume = (float) (double) call.getDouble("volume", 0.5);
        if ("get".equals(action)) { /* solo consultar: antes cualquier acción desconocida lo encendía */ }
        else if ("stop".equals(action)) LabAmbient.stop(call.getInt("fadeOutMs", 3_000));
        else if ("volume".equals(action)) LabAmbient.setVolume(volume, call.getInt("rampMs", 800));
        else LabAmbient.start(call.getString("kind", "lluvia"), volume, call.getInt("fadeInMs", 4_000),
                    Math.max(0, call.getInt("durationMin", 0)) * 60_000L, call.getInt("fadeOutMs", 5 * 60_000));
        call.resolve(new JSObject().put("running", LabAmbient.isRunning()).put("kind", LabAmbient.kind()));
    }
    @PluginMethod public void labMotion(PluginCall call) {
        LabMotion motion = LabMotion.get(getContext());
        if (call.hasOption("shake") || call.hasOption("flip") || call.hasOption("running") || call.hasOption("shakeBack") || call.hasOption("wave")) {
            motion.configure(call.getBoolean("shake", motion.shake()), call.getBoolean("flip", motion.flip()), call.getBoolean("running", motion.running()),
                    call.getBoolean("shakeBack", motion.shakeBack()), call.getBoolean("wave", motion.wave()));
        }
        call.resolve(new JSObject().put("shake", motion.shake()).put("flip", motion.flip()).put("running", motion.running())
                .put("shakeBack", motion.shakeBack()).put("wave", motion.wave()).put("hasProximity", motion.hasProximity()));
    }
    @PluginMethod public void labAlarm(PluginCall call) {
        String action = call.getString("action", "get");
        if ("set".equals(action)) {
            JSArray tracks = call.getArray("tracks", new JSArray());
            LabAlarm.set(getContext(), call.getInt("hour", 7), call.getInt("minute", 0), call.getBoolean("repeat", false),
                    tracks.toString(), call.getString("backend", ""), call.getString("greeting", ""),
                    call.getDouble("at", 0.0).longValue());
            LabAlarm.prefs(getContext()).edit().putString("label", call.getString("label", "")).apply();
        } else if ("cancel".equals(action)) LabAlarm.cancel(getContext());
        else if ("test".equals(action)) {
            Intent intent = new Intent(getContext(), LabAlarmReceiver.class).setAction(LabAlarm.ACTION_FIRE);
            getContext().sendBroadcast(intent);
        }
        android.content.SharedPreferences prefs = LabAlarm.prefs(getContext());
        call.resolve(new JSObject().put("enabled", prefs.getBoolean("enabled", false)).put("at", prefs.getLong("at", 0))
                .put("hour", prefs.getInt("hour", 7)).put("minute", prefs.getInt("minute", 0)).put("repeat", prefs.getBoolean("repeat", false))
                .put("label", prefs.getString("label", "")));
    }
    @PluginMethod public void labDevices(PluginCall call) {
        android.content.SharedPreferences prefs = LabDevices.prefs(getContext());
        android.content.SharedPreferences.Editor edit = prefs.edit();
        if (call.hasOption("enabled")) edit.putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        if (call.hasOption("cars")) edit.putString("cars", call.getArray("cars", new JSArray()).toString());
        if (call.hasOption("driveTracks")) edit.putString("driveTracks", call.getArray("driveTracks", new JSArray()).toString());
        if (call.hasOption("backend")) edit.putString("backend", call.getString("backend", ""));
        edit.apply();
        LabDevices.register(getContext());
        JSArray cars;
        try { cars = new JSArray(prefs.getString("cars", "[]")); } catch (Exception error) { cars = new JSArray(); }
        JSArray connected;
        try { connected = new JSArray(LabDevices.connected(getContext()).toString()); } catch (Exception error) { connected = new JSArray(); }
        call.resolve(new JSObject().put("enabled", prefs.getBoolean("enabled", false)).put("cars", cars).put("connected", connected)
                .put("hasDriveMix", prefs.getString("driveTracks", "").length() > 2));
    }
    @PluginMethod public void setAudioCacheLimit(PluginCall call) {
        int mb = call.getInt("mb", AudioCache.DEFAULT_LIMIT_MB);
        new Thread(() -> { AudioCache.setLimitMb(getContext(), mb); call.resolve(); }, "onda-cache-limit").start();
    }
    @PluginMethod public void clearAudioCache(PluginCall call) {
        new Thread(() -> { AudioCache.clear(getContext()); call.resolve(); }, "onda-cache-clear").start();
    }
    @PluginMethod public void setListeningControls(PluginCall call) {
        JSObject controls = call.getObject("controls");
        service(call, current -> { current.setListeningControls(controls); call.resolve(); });
    }
    /** Detiene la vista previa del editor de transiciones y devuelve la cola anterior. */
    @PluginMethod public void stopMixPreview(PluginCall call) {
        service(call, current -> { current.stopMixPreview(); call.resolve(); });
    }
    /** Playlists con Mix y sus transiciones: el servicio las aplica al reproducirlas. */
    @PluginMethod public void setMixConfig(PluginCall call) {
        JSObject config = call.getObject("config");
        service(call, current -> { current.setMixConfig(config); call.resolve(); });
    }
    /** Onda real, BPM, compás y tonalidad (Camelot) del final o el inicio de una canción. */
    @PluginMethod public void analyzeTrack(PluginCall call) {
        JSObject track = call.getObject("track");
        String region = call.getString("region", "end");
        String backend = call.getString("backend", "");
        if (track == null || track.optString("key").isEmpty()) { call.reject("Falta la canción."); return; }
        analysis.execute(() -> {
            try {
                JSONObject result = TrackAnalyzer.analyzeTrack(getContext(), track, region,
                        backend.isEmpty() ? backend : SongResolver.validateBackend(backend));
                call.resolve(JSObject.fromJSONObject(result));
            } catch (Exception error) {
                call.reject("No se pudo analizar el audio de esta canción.");
            }
        });
    }
    /**
     * BPM y tonalidad ya analizados de varias canciones. Solo lee la caché: no pide nada
     * a YouTube, así que la lista del Mix puede mostrarlos sin gastar el presupuesto.
     */
    @PluginMethod public void cachedAnalyses(PluginCall call) {
        JSArray keys = call.getArray("keys");
        analysis.execute(() -> {
            JSArray items = new JSArray();
            try {
                int limit = keys == null ? 0 : Math.min(500, keys.length());
                for (int i = 0; i < limit; i++) {
                    String key = keys.optString(i, "");
                    if (key.isEmpty()) continue;
                    JSONObject hit = TrackAnalyzer.cached(getContext(), key, "start");
                    if (hit == null) hit = TrackAnalyzer.cached(getContext(), key, "end");
                    if (hit == null) continue;
                    items.put(new JSObject().put("key", key).put("bpm", hit.optDouble("bpm", 0))
                            .put("camelot", hit.optString("camelot", "")).put("tone", hit.optString("key", "")));
                }
            } catch (Exception ignored) { /* lo que se haya leído basta */ }
            call.resolve(new JSObject().put("items", items));
        });
    }
    /** Clip para estados (Laboratorio): ¿esta canción ya está entera en el teléfono? */
    @PluginMethod public void clipAvailable(PluginCall call) {
        String key = call.getString("key", "");
        io.execute(() -> call.resolve(new JSObject().put("available", key != null && !key.isEmpty() && ClipMaker.available(getContext(), key))));
    }
    /** Clip para estados: video con la tarjeta (PNG) y el audio de ese tramo; abre el menú de compartir. */
    @PluginMethod public void makeClip(PluginCall call) {
        String key = call.getString("key", "");
        String base64 = call.getString("imageBase64", "");
        if (key == null || key.isEmpty() || base64 == null || base64.isEmpty() || base64.length() > 12_000_000) { call.reject("Clip inválido."); return; }
        byte[] png;
        try { png = android.util.Base64.decode(base64, android.util.Base64.DEFAULT); } catch (IllegalArgumentException error) { call.reject("Imagen inválida."); return; }
        long start = longArg(call, "startMs", 0L), length = longArg(call, "durationMs", 15_000L), song = longArg(call, "songMs", 0L);
        ClipMaker.make(getContext(), key, png, start, length, song, call.getString("text", ""), (error) -> {
            if (error == null) call.resolve(); else call.reject(error);
        });
    }
    /**
     * Letras traducidas (Laboratorio): el teléfono traduce al español (el traductor rechaza
     * muchas IP de servidores). Va por partes y línea a línea (LyricsTranslation). Solo
     * viaja el texto de la letra.
     */
    @PluginMethod public void translateLyrics(PluginCall call) {
        JSArray raw = call.getArray("lines", new JSArray());
        java.util.List<String> lines = new java.util.ArrayList<>();
        for (int i = 0; i < raw.length() && i < 400; i++) {
            String line = raw.optString(i, "").replaceAll("[\\r\\n\\t]+", " ").trim();
            lines.add(line.length() > 300 ? line.substring(0, 300) : line);
        }
        if (lines.isEmpty()) { call.reject("Letra inválida."); return; }
        io.execute(() -> {
            java.util.List<String> out = new java.util.ArrayList<>();
            String source = "";
            try {
                for (java.util.List<String> part : LyricsTranslation.chunks(lines, LyricsTranslation.MAX_QUERY_CHARS)) {
                    LyricsTranslation.Result result;
                    try {
                        result = LyricsTranslation.parsePerLine(translateGet(LyricsTranslation.perLineUrl(part)), part.size());
                    } catch (Exception perLine) {
                        result = LyricsTranslation.parseJoined(translateGet(LyricsTranslation.joinedUrl(part)), part.size());
                    }
                    out.addAll(result.lines);
                    if (source.isEmpty()) source = result.source;
                }
                JSArray translated = new JSArray();
                for (String line : out) translated.put(line);
                call.resolve(new JSObject().put("lines", translated).put("source", source));
            } catch (TranslateBlocked blocked) {
                call.reject("Google no deja traducir desde esta red ahora. Prueba con datos móviles o más tarde.", "blocked");
            } catch (Exception error) {
                call.reject("No se pudo traducir ahora. Revisa la conexión e inténtalo otra vez.", "failed");
            }
        });
    }
    private static final class TranslateBlocked extends java.io.IOException { private static final long serialVersionUID = 1L; }
    /** GET al traductor; 302/403/429 significan que pidió captcha (red marcada). */
    private static String translateGet(String url) throws java.io.IOException {
        java.net.HttpURLConnection connection = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
        try {
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(8_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36");
            int status = connection.getResponseCode();
            if (status == 302 || status == 403 || status == 429) throw new TranslateBlocked();
            if (status != 200) throw new java.io.IOException("HTTP " + status);
            try (java.io.InputStream input = connection.getInputStream(); java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int count, total = 0;
                while ((count = input.read(buffer)) != -1 && total < 1_000_000) { bytes.write(buffer, 0, count); total += count; }
                return bytes.toString("UTF-8");
            }
        } finally {
            connection.disconnect();
        }
    }
    /** Avisos de mensajes del chat: activa con la identidad del chat o desactiva (enabled=false). */
    @PluginMethod public void setChatAlerts(PluginCall call) {
        if (!call.getBoolean("enabled", true)) {
            ChatCheckWorker.disable(getContext());
            call.resolve();
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "chatAlertsPermission");
            return;
        }
        enableChatAlerts(call);
    }
    @PermissionCallback private void chatAlertsPermission(PluginCall call) { enableChatAlerts(call); }
    private void enableChatAlerts(PluginCall call) {
        String id = call.getString("id", ""), token = call.getString("token", "");
        try {
            String backend = SongResolver.validateBackend(call.getString("backend", ""));
            if (id.isEmpty() || id.length() > 100 || token.isEmpty() || token.length() > 200) throw new IllegalArgumentException("Perfil del chat inválido.");
            ChatCheckWorker.enable(getContext(), backend, id, token);
            boolean granted = Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
            call.resolve(new JSObject().put("granted", granted));
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "No se pudieron activar los avisos." : error.getMessage());
        }
    }
    @PluginMethod public void enqueueDownload(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") == PermissionState.PROMPT) {
            requestPermissionForAlias("notifications", call, "downloadsPermission");
            return;
        }
        enqueue(call);
    }
    @PermissionCallback private void downloadsPermission(PluginCall call) { enqueue(call); }
    private JSONObject playlistReference(PluginCall call) throws Exception {
        JSONObject source = call.getObject("playlist");
        if (source == null) return null;
        String id = source.optString("id", "").trim();
        String name = source.optString("name", "").trim();
        if (id.isEmpty() || id.length() > 200 || name.isEmpty() || name.length() > 300) throw new IllegalArgumentException("Playlist inválida.");
        Object imageValue = source.opt("image");
        String image = imageValue instanceof String ? (String) imageValue : "";
        if (image.length() > 2048) image = "";
        int position = Math.max(0, Math.min(1_000_000, source.optInt("position", 0)));
        return new JSONObject().put("id", id).put("name", name).put("image", image.isEmpty() ? JSONObject.NULL : image).put("position", position);
    }
    private static void mergePlaylist(JSONObject record, JSONObject incoming) throws Exception {
        if (incoming == null) return;
        JSONArray current = record.optJSONArray("playlists");
        JSONArray merged = new JSONArray();
        boolean replaced = false;
        if (current != null) for (int i = 0; i < current.length(); i++) {
            JSONObject item = current.optJSONObject(i);
            if (item == null) continue;
            if (incoming.optString("id").equals(item.optString("id"))) {
                merged.put(incoming); replaced = true;
            } else merged.put(item);
        }
        if (!replaced) merged.put(incoming);
        record.put("playlists", merged);
    }
    private void enqueue(PluginCall call) {
        io.execute(() -> {
            try {
                JSONObject track = call.getObject("track");
                if (track == null || track.toString().length() > 8000 || track.optString("key").isEmpty() || track.optString("key").length() > 200 || track.optString("title").isEmpty()) throw new IllegalArgumentException();
                String key = track.getString("key");
                String backend = SongResolver.validateBackend(call.getString("backend", ""));
                String quality = DownloadQuality.normalizeSelectable(call.getString("quality", DownloadQuality.HIGH));
                JSONObject playlist = playlistReference(call);
                String requestedOrigin = "automatic".equals(call.getString("origin", "manual")) ? "automatic" : "manual";
                String rawPriority = call.getString("priority", "normal");
                String requestedPriority = "collection".equals(rawPriority) ? "collection"
                        : "automatic".equals(rawPriority) ? "automatic" : "normal";
                JSONObject existing = DownloadStore.get(getContext(), key);
                if (existing != null) {
                    if (playlist != null) mergePlaylist(existing, playlist);
                    // Los registros anteriores a `origin` eran acciones explícitas del usuario.
                    String currentOrigin = existing.has("origin") ? existing.optString("origin", "manual") : "manual";
                    if (!"automatic".equals(currentOrigin) || "manual".equals(requestedOrigin)) {
                        existing.put("origin", "manual");
                    } else {
                        existing.put("origin", "automatic");
                    }
                    String currentPriority = existing.optString("priority", "normal");
                    String mergedPriority = "collection".equals(currentPriority) || "collection".equals(requestedPriority)
                            ? "collection"
                            : ("manual".equals(currentOrigin) && "automatic".equals(requestedOrigin)
                                ? currentPriority : requestedPriority);
                    existing.put("priority", mergedPriority);
                    DownloadStore.put(getContext(), existing);
                }
                boolean active = existing != null && ("queued".equals(existing.optString("status")) || "resolving".equals(existing.optString("status")) || "downloading".equals(existing.optString("status")));
                boolean completed = DownloadStore.completedFile(getContext(), key) != null;
                if (completed || active) {
                    call.resolve();
                    if (playlist != null) handler.post(this::emitDownloads);
                    return;
                }
                String generation = UUID.randomUUID().toString();
                JSONArray playlists = existing == null || existing.optJSONArray("playlists") == null
                        ? new JSONArray() : new JSONArray(existing.optJSONArray("playlists").toString());
                JSONObject record = new JSONObject().put("key", key).put("track", track).put("backend", backend).put("quality", quality)
                        .put("origin", requestedOrigin).put("priority", requestedPriority).put("generation", generation)
                        .put("playlists", playlists).put("status", "queued").put("bytes", 0).put("totalBytes", 0).put("progress", 0).put("at", System.currentTimeMillis())
                        .put("wifiOnly", call.getBoolean("wifiOnly", false))
                        .put("chargingOnly", call.getBoolean("chargingOnly", false));
                mergePlaylist(record, playlist);
                DownloadStore.put(getContext(), record);
                scheduleDownloadWork(key, generation, record.optBoolean("wifiOnly", false), record.optBoolean("chargingOnly", false), ExistingWorkPolicy.REPLACE, requestedPriority);
                call.resolve(); handler.post(this::emitDownloads);
            } catch (Exception error) { call.reject("No se pudo añadir la descarga. Revisa el servidor HTTPS y el espacio disponible."); }
        });
    }
    /** Programa (o reprograma) una descarga con su misma generación y preferencias. */
    private void scheduleDownloadWork(String key, String generation, boolean wifiOnly, boolean chargingOnly, ExistingWorkPolicy policy, String priority) throws Exception {
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(wifiOnly ? NetworkType.UNMETERED : NetworkType.CONNECTED)
                .setRequiresCharging(chargingOnly)
                .setRequiresStorageNotLow(true).build();
        // Las colecciones manuales tienen prioridad expedited; canciones sueltas y
        // la renovación automática no compiten con un álbum/playlist elegido.
        OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(DownloadWorker.class)
                .setConstraints(constraints)
                .setInputData(new Data.Builder().putString("key", key).putString("generation", generation).build())
                .addTag(WORK_TAG).addTag(GENERATION_TAG + generation)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS);
        if ("collection".equals(priority)) {
            builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        }
        OneTimeWorkRequest request = builder.build();
        WorkManager.getInstance(getContext()).enqueueUniqueWork(DownloadStore.workName(key), policy, request).getResult().get();
    }
    /** Reproduce la voz neural sobre el audio de Media3 sin solicitar audio focus para el MP3. */
    @PluginMethod public void playLiviNeuralAudio(PluginCall call) {
        String encoded = call.getString("base64", "");
        if (encoded.isEmpty() || encoded.length() > 1_500_000) {
            call.reject("El audio neural de Livi está vacío o supera el tamaño permitido.", "INVALID_LIVI_AUDIO");
            return;
        }
        getActivity().runOnUiThread(() -> startLiviNeuralAudio(call, encoded));
    }

    private void startLiviNeuralAudio(PluginCall call, String encoded) {
        stopLiviNeuralAudio();
        File audioFile = null;
        MediaPlayer player = null;
        try {
            byte[] audio = Base64.decode(encoded, Base64.DEFAULT);
            if (audio.length < 256 || audio.length > 1_100_000) {
                call.reject("El audio neural de Livi no es válido.", "INVALID_LIVI_AUDIO");
                return;
            }
            audioFile = File.createTempFile("livi-neural-", ".mp3", getContext().getCacheDir());
            try (FileOutputStream output = new FileOutputStream(audioFile)) {
                output.write(audio);
            }

            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
            player.setVolume(1.0f, 1.0f);
            final MediaPlayer activePlayer = player;
            final File activeFile = audioFile;
            liviNeuralPlayer = activePlayer;
            liviNeuralFile = activeFile;
            liviNeuralCall = call;
            player.setOnPreparedListener(prepared -> {
                if (prepared == liviNeuralPlayer) prepared.start();
            });
            player.setOnCompletionListener(completed -> finishLiviNeuralAudio(completed, true));
            player.setOnErrorListener((failedPlayer, what, extra) -> {
                finishLiviNeuralAudio(failedPlayer, false);
                return true;
            });
            OndaPlaybackService service = OndaPlaybackService.instance;
            if (service != null) service.setLiviSpeechActive(true);
            player.setDataSource(audioFile.getAbsolutePath());
            player.prepareAsync();
        } catch (Exception error) {
            if (player != null && player == liviNeuralPlayer) {
                finishLiviNeuralAudio(player, false);
            } else {
                if (player != null) try { player.release(); } catch (Exception ignored) { /* noop */ }
                if (audioFile != null) audioFile.delete();
                call.reject("No se pudo reproducir la voz neural de Livi.", "LIVI_AUDIO_PLAYBACK_FAILED", error);
            }
        }
    }

    private void finishLiviNeuralAudio(MediaPlayer player, boolean success) {
        if (player != liviNeuralPlayer) return;
        liviNeuralPlayer = null;
        PluginCall call = liviNeuralCall;
        liviNeuralCall = null;
        File audioFile = liviNeuralFile;
        liviNeuralFile = null;
        try {
            player.setOnPreparedListener(null);
            player.setOnCompletionListener(null);
            player.setOnErrorListener(null);
            player.release();
        } catch (Exception ignored) { /* MediaPlayer ya se cerró */ }
        if (audioFile != null) audioFile.delete();
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service != null) service.setLiviSpeechActive(false);
        if (call != null) {
            if (success) call.resolve();
            else call.reject("La reproducción de la voz neural se interrumpió.", "LIVI_AUDIO_PLAYBACK_FAILED");
        }
    }

    private void stopLiviNeuralAudio() {
        MediaPlayer player = liviNeuralPlayer;
        if (player != null) finishLiviNeuralAudio(player, false);
    }

    /** Abre el reconocimiento de voz del sistema para dictar una petición a DJ Livi. */
    @PluginMethod public void recognizeSpeech(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionResult");
            return;
        }
        launchVoiceRecognition(call);
    }

    @PermissionCallback private void microphonePermissionResult(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Permite el micrófono para hablar con DJ Livi.", "MICROPHONE_PERMISSION_DENIED");
            return;
        }
        launchVoiceRecognition(call);
    }

    private void launchVoiceRecognition(PluginCall call) {
        String language = call.getString("language", "es-CO");
        Intent request = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, language)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                .putExtra(RecognizerIntent.EXTRA_PROMPT, "Habla tu petición para DJ Livi");
        try {
            startActivityForResult(call, request, "voiceRecognitionResult");
        } catch (ActivityNotFoundException error) {
            call.reject("No hay un servicio de reconocimiento de voz disponible.", "SPEECH_RECOGNIZER_UNAVAILABLE", error);
        } catch (Exception error) {
            call.reject("No se pudo iniciar el reconocimiento de voz.", "SPEECH_RECOGNIZER_FAILED", error);
        }
    }

    @ActivityCallback private void voiceRecognitionResult(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.resolve(new JSObject().put("transcript", "").put("cancelled", true));
            return;
        }
        java.util.ArrayList<String> matches = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        String transcript = matches == null || matches.isEmpty() ? "" : matches.get(0).trim();
        call.resolve(new JSObject().put("transcript", transcript).put("cancelled", false));
    }

    /** Respaldo de la voz neural: síntesis del sistema sin red, con promesa al terminar. */
    @PluginMethod public void speakLivi(PluginCall call) {
        String text = call.getString("text", "").trim();
        if (text.isEmpty() || text.length() > 600) { call.reject("Texto inválido."); return; }
        String voice = call.getString("voice", "");
        // TextToSpeech crea un Handler interno: debe nacer en el hilo principal (Looper).
        getActivity().runOnUiThread(() -> {
            stopLiviNeuralAudio();
            if (liviTts == null) liviTts = new LiviNativeTts(getContext());
            liviTts.speak(text, voice, ok -> {
                if (ok) call.resolve();
                else call.reject("La voz del sistema no pudo hablar.");
            });
        });
    }
    @PluginMethod public void stopLiviSpeech(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            stopLiviNeuralAudio();
            if (liviTts != null) liviTts.stop();
            call.resolve();
        });
    }

    /** Ahorro de batería: sin exención, Android pausa las descargas al apagar la pantalla. */
    @PluginMethod public void getBatteryOptimizationIgnored(PluginCall call) {
        try {
            JSObject out = new JSObject();
            out.put("ignored", batteryOptimizationIgnored());
            call.resolve(out);
        } catch (Exception error) { call.reject("No se pudo consultar el ahorro de batería."); }
    }
    /** Pide la exención con el diálogo del sistema (o abre los ajustes si el fabricante lo bloquea). */
    @PluginMethod public void requestIgnoreBatteryOptimizations(PluginCall call) {
        try {
            if (batteryOptimizationIgnored()) {
                JSObject out = new JSObject();
                out.put("ignored", true);
                call.resolve(out);
                return;
            }
            Intent request = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, request, "ignoreBatteryResult");
        } catch (Exception error) {
            try {
                // Xiaomi/OPPO y otros rompen el intent directo: caer al listado general.
                startActivityForResult(call, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS), "ignoreBatteryResult");
            } catch (Exception ignored) {
                call.reject("Abre Ajustes > Batería y exime a ONDA del ahorro de batería.");
            }
        }
    }
    @ActivityCallback private void ignoreBatteryResult(PluginCall call, ActivityResult result) {
        JSObject out = new JSObject();
        try { out.put("ignored", batteryOptimizationIgnored()); }
        catch (Exception error) { out.put("ignored", false); }
        call.resolve(out);
    }
    private boolean batteryOptimizationIgnored() {
        if (Build.VERSION.SDK_INT < 23) return true; // Doze no existe antes de Marshmallow
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return power.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    /** Recuperar estados reales después de matar/reabrir la app, incluso si faltó un evento JS. */
    private void reconcile() throws Exception {
        List<WorkInfo> work = WorkManager.getInstance(getContext()).getWorkInfosByTag(WORK_TAG).get();
        Map<String, WorkInfo.State> states = new HashMap<>();
        for (WorkInfo info : work) for (String tag : info.getTags()) if (tag.startsWith(GENERATION_TAG)) states.put(tag.substring(GENERATION_TAG.length()), info.getState());
        JSONArray records = DownloadStore.list(getContext());
        for (int i = 0; i < records.length(); i++) {
            String key = records.getJSONObject(i).optString("key");
            JSONObject record = DownloadStore.get(getContext(), key);
            if (record == null || "completed".equals(record.optString("status")) || "cancelled".equals(record.optString("status"))) continue;
            String generation = record.optString("generation");
            WorkInfo.State state = states.get(generation);
            if (state == WorkInfo.State.CANCELLED) DownloadStore.cancel(getContext(), key);
            else if (state == null || state == WorkInfo.State.FAILED) {
                // Descarga interrumpida (app muerta, reinicio, actualización): en vez de
                // dejarla fallida se reintenta sola cuando haya red. Acotada a 3 intentos
                // automáticos; el reintento manual del usuario vuelve a abrir el cupo.
                int autoRetries = record.optInt("autoRetries", 0);
                if (autoRetries < MAX_AUTO_REQUEUE) {
                    boolean requeued = DownloadStore.update(getContext(), key, generation, new JSONObject()
                            .put("status", "queued").put("autoRetries", autoRetries + 1).put("progress", 0)
                            .put("error", "Se reintentará automáticamente en cuanto haya conexión."));
                    if (requeued) scheduleDownloadWork(key, generation, record.optBoolean("wifiOnly", false), record.optBoolean("chargingOnly", false), ExistingWorkPolicy.KEEP, record.optString("priority", "normal"));
                } else {
                    DownloadStore.update(getContext(), key, generation, new JSONObject().put("status", "failed").put("error", "La descarga se interrumpió. Puedes reintentar."));
                }
            }
            else if ((state == WorkInfo.State.ENQUEUED || state == WorkInfo.State.BLOCKED) && !"queued".equals(record.optString("status"))) DownloadStore.update(getContext(), key, generation, new JSONObject().put("status", "queued"));
        }
    }
    @PluginMethod public void listDownloads(PluginCall call) {
        io.execute(() -> { try { reconcile(); call.resolve(downloads()); } catch (Exception error) { call.reject("No se pudo leer la cola de descargas."); } });
    }
    @PluginMethod public void getDownloadStorage(PluginCall call) {
        try {
            StatFs stats = new StatFs(getContext().getFilesDir().getAbsolutePath());
            long available = Math.max(0, stats.getAvailableBytes());
            long total = Math.max(0, stats.getTotalBytes());
            boolean low = available < 512L * 1024L * 1024L || (total > 0 && available / (double) total < 0.10);
            call.resolve(new JSObject().put("availableBytes", available).put("totalBytes", total).put("low", low));
        } catch (Exception error) { call.reject("No se pudo comprobar el espacio del dispositivo."); }
    }
    @PluginMethod public void cancelDownload(PluginCall call) {
        io.execute(() -> {
            try {
                String key = call.getString("key", "");
                DownloadStore.cancel(getContext(), key);
                WorkManager.getInstance(getContext()).cancelUniqueWork(DownloadStore.workName(key)).getResult().get();
                call.resolve(); handler.post(this::emitDownloads);
            } catch (Exception error) { call.reject("No se pudo cancelar la descarga."); }
        });
    }
    @PluginMethod public void removeDownload(PluginCall call) {
        io.execute(() -> {
            try {
                String key = call.getString("key", "");
                DownloadStore.cancel(getContext(), key);
                WorkManager.getInstance(getContext()).cancelUniqueWork(DownloadStore.workName(key)).getResult().get();
                DownloadStore.remove(getContext(), key);
                call.resolve(); handler.post(this::emitDownloads);
            } catch (Exception error) { call.reject("No se pudo borrar la descarga."); }
        });
    }
    @PluginMethod public void removeDownloadFromPlaylist(PluginCall call) {
        io.execute(() -> {
            try {
                String key = call.getString("key", "");
                String playlistId = call.getString("playlistId", "");
                JSONObject record = DownloadStore.get(getContext(), key);
                if (record != null && !playlistId.isEmpty()) {
                    JSONArray current = record.optJSONArray("playlists");
                    JSONArray remaining = new JSONArray();
                    if (current != null) for (int i = 0; i < current.length(); i++) {
                        JSONObject item = current.optJSONObject(i);
                        if (item != null && !playlistId.equals(item.optString("id"))) remaining.put(item);
                    }
                    record.put("playlists", remaining);
                    DownloadStore.put(getContext(), record);
                }
                call.resolve(); handler.post(this::emitDownloads);
            } catch (Exception error) { call.reject("No se pudo quitar la canción de esa playlist. El archivo se conserva."); }
        });
    }
    @PluginMethod public void exportDownload(PluginCall call) {
        String key = call.getString("key", "");
        File file = DownloadStore.completedFile(getContext(), key);
        JSONObject record = DownloadStore.get(getContext(), key);
        if (file == null || record == null) { call.reject("La canción no está descargada."); return; }
        JSONObject track = record.optJSONObject("track");
        String title = track == null ? "Canción" : track.optString("title", "Canción");
        String mime = record.optString("mime", "audio/mpeg");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime)
                .putExtra(Intent.EXTRA_TITLE, title.replaceAll("[\\\\/:*?\"<>|]", "_") + "." + DownloadWorker.extension(mime));
        try { startActivityForResult(call, intent, "exportResult"); }
        catch (Exception error) { call.reject("No hay selector de documentos disponible en este dispositivo."); }
    }
    @ActivityCallback private void exportResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri destination = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || destination == null) { call.resolve(new JSObject().put("cancelled", true)); return; }
        io.execute(() -> {
            try {
                File file = DownloadStore.completedFile(getContext(), call.getString("key", ""));
                if (file == null) throw new IllegalStateException();
                try (FileInputStream input = new FileInputStream(file); OutputStream output = getContext().getContentResolver().openOutputStream(destination, "w")) {
                    if (output == null) throw new IllegalStateException();
                    byte[] buffer = new byte[64 * 1024]; int count;
                    while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                    output.flush();
                }
                call.resolve(new JSObject().put("cancelled", false));
            } catch (Exception error) { call.reject("No se pudo exportar el archivo a la carpeta elegida."); }
        });
    }
    @PluginMethod public void beginSpotifyLogin(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (authPending) { call.reject("Ya hay una ventana de acceso abierta."); return; }
            authPending = true;
            try { startActivityForResult(call, new Intent(getContext(), SpotifyLoginActivity.class), "spotifyLoginResult"); }
            catch (Exception error) { authPending = false; call.reject("No se pudo abrir el acceso a Spotify."); }
        });
    }
    @ActivityCallback private void spotifyLoginResult(PluginCall call, ActivityResult result) {
        authPending = false;
        if (call == null) return;
        String spDc = result.getData() == null ? null : result.getData().getStringExtra("spDc");
        if (result.getResultCode() != Activity.RESULT_OK || spDc == null) { call.resolve(new JSObject().put("cancelled", true)); return; }
        call.resolve(new JSObject().put("cancelled", false).put("spDc", spDc));
    }
    @PluginMethod public void getSession(PluginCall call) { io.execute(() -> { String value = secure.get(call.getString("backend", "")); call.resolve(new JSObject().put("value", value == null ? JSONObject.NULL : value)); }); }
    @PluginMethod public void setSession(PluginCall call) {
        io.execute(() -> { try { secure.set(call.getString("value"), call.getString("backend", "")); call.resolve(); } catch (Exception error) { call.reject("No se pudo guardar la sesión cifrada. Comprueba el almacenamiento."); } });
    }
    @Override protected void handleOnPause() {
        visible = false;
        handler.removeCallbacks(tick);
        OndaPlaybackService current = OndaPlaybackService.instance;
        if (current != null) current.setJamHostUiVisible(false);
    }
    @Override protected void handleOnResume() {
        visible = true;
        OndaPlaybackService current = OndaPlaybackService.instance;
        if (current != null) current.setJamHostUiVisible(true);
        sentRevision = -1; handler.removeCallbacks(tick); handler.post(tick); handler.post(this::emitDownloads);
        handler.post(this::emitPendingNotificationActions);
    }
    @Override protected void handleOnDestroy() {
        visible = false;
        stopLiviNeuralAudio();
        if (liviTts != null) { liviTts.destroy(); liviTts = null; }
        OndaPlaybackService current = OndaPlaybackService.instance;
        if (current != null) current.setJamHostUiVisible(false);
        handler.removeCallbacksAndMessages(null);
        if (downloadPrefs != null && downloadListener != null) downloadPrefs.unregisterOnSharedPreferenceChangeListener(downloadListener);
        if (notificationActionPrefs != null && notificationActionListener != null) notificationActionPrefs.unregisterOnSharedPreferenceChangeListener(notificationActionListener);
        if (controllerFuture != null) MediaController.releaseFuture(controllerFuture);
        io.shutdown();
    }
}
