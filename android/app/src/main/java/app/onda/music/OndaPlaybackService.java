package app.onda.music;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.audiofx.AudioEffect;
import android.media.audiofx.Equalizer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.RenderersFactory;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.LibraryResult;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaLibraryService.MediaLibrarySession;
import androidx.media3.session.MediaSession;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionError;
import androidx.media3.session.SessionResult;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/** Motor real fuera del WebView: foco de audio, Bluetooth, notificación y cola autónoma. */
@UnstableApi
public final class OndaPlaybackService extends MediaLibraryService {
    private static final String ACTION_NOTIFICATION_SHUFFLE = "app.onda.music.NOTIFICATION_SHUFFLE";
    private static final String ACTION_NOTIFICATION_REPEAT = "app.onda.music.NOTIFICATION_REPEAT";
    private static final String ACTION_NOTIFICATION_NEXT = "app.onda.music.NOTIFICATION_NEXT";
    private static final String ACTION_NOTIFICATION_LIKE = "app.onda.music.NOTIFICATION_LIKE";
    private static final SessionCommand COMMAND_NOTIFICATION_SHUFFLE = new SessionCommand(ACTION_NOTIFICATION_SHUFFLE, android.os.Bundle.EMPTY);
    private static final SessionCommand COMMAND_NOTIFICATION_REPEAT = new SessionCommand(ACTION_NOTIFICATION_REPEAT, android.os.Bundle.EMPTY);
    private static final SessionCommand COMMAND_NOTIFICATION_NEXT = new SessionCommand(ACTION_NOTIFICATION_NEXT, android.os.Bundle.EMPTY);
    private static final SessionCommand COMMAND_NOTIFICATION_LIKE = new SessionCommand(ACTION_NOTIFICATION_LIKE, android.os.Bundle.EMPTY);
    /* Android Auto: alternar entre portada y letra. */
    private static final String ACTION_CAR_LYRICS = "app.onda.music.CAR_LYRICS";
    private static final SessionCommand COMMAND_CAR_LYRICS = new SessionCommand(ACTION_CAR_LYRICS, android.os.Bundle.EMPTY);
    private static final String ANDROID_AUTO_PACKAGE = "com.google.android.projection.gearhead";
    private static final int AUTO_RECENT_LIMIT = 40;
    private static final long JAM_HEARTBEAT_INTERVAL_MS = 1_500L;
    // Match Jam's six-hour server lifetime; MediaSessionService defaults to only 10 minutes after pause.
    private static final long JAM_FOREGROUND_TIMEOUT_MS = 6L * 60L * 60L * 1_000L;
    private static final long DEFAULT_FOREGROUND_TIMEOUT_MS = 10L * 60L * 1_000L;
    private static final long SILENT_READY_RECOVERY_DELAY_MS = 1_800L;
    private static final long SILENT_READY_RESTART_PAUSE_MS = 120L;
    private static final int MAX_SILENT_READY_RECOVERIES_PER_TRACK = 2;
    static OndaPlaybackService instance;

    /** Un widget recién agregado pide el estado actual (si el servicio está vivo). */
    static void requestWidgetRefresh(android.content.Context context) {
        OndaPlaybackService service = instance;
        if (service == null) return;
        service.handler.post(() -> {
            if (service.player != null) OndaWidgetProvider.pushUpdate(service, service.player, service.isTrackLiked(service.currentTrackKey()));
        });
    }
    private MediaLibrarySession session;
    /** Lo que ve la sesión: anterior/siguiente fijos, letra en Android Auto y cola de ONDA. */
    private CarSessionPlayer sessionPlayer;
    private final CarSessionPlayer.Hooks carHooks = new CarSessionPlayer.Hooks() {
        @Override public void next() { try { control("next", 0, ""); } catch (Exception ignored) { /* sin cola */ } }
        @Override public void previous() { try { control("previous", 0, ""); } catch (Exception ignored) { /* sin cola */ } }
        @Nullable @Override public MediaMetadata metadataOverride(@Nullable MediaItem current) {
            if (!carLyricsActive() || current == null || lyricsMetadata == null || !current.mediaId.equals(lyricsMetadataKey)) return null;
            return lyricsMetadata;
        }
        @Override public boolean setQueueFromController(List<MediaItem> items, int startIndex, long startPositionMs) {
            return queueFromCar(items, startIndex, startPositionMs);
        }
    };
    /* Letra en Android Auto (estado en el hilo principal). */
    private int carControllers;
    private boolean carLyrics;
    private String lyricsKey = "";
    @Nullable private CarLyrics lyricsData;
    private boolean lyricsLoading;
    @Nullable private android.graphics.Bitmap lyricsCover;
    private String lyricsShownState = "";
    @Nullable private MediaMetadata lyricsMetadata;
    private String lyricsMetadataKey = "";
    private int lyricsRenderSeq;
    private final ExecutorService lyricsExecutor = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "onda-car-lyrics");
        thread.setDaemon(true);
        return thread;
    });
    private ExoPlayer player;
    private ExoPlayer secondary;
    private PlayerContext playerContext, secondaryContext;
    private SongResolver resolver;
    private SharedPreferences prefs, queuePrefs;
    private int lastSavedIndex = -1;
    private long lastSavedPositionMs = -1;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService radioExecutor = Executors.newSingleThreadExecutor();
    private final ExecutorService persistExecutor = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "onda-queue-persist");
        thread.setPriority(Thread.MIN_PRIORITY);
        return thread;
    });
    private final ExecutorService jamExecutor = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "onda-jam-heartbeat");
        thread.setDaemon(true);
        return thread;
    });
    private final List<JSONObject> queue = new ArrayList<>();
    private final java.util.Set<String> bypassOfflineKeys = java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<>());
    private final Map<ExoPlayer, Effects> effects = new IdentityHashMap<>();
    private long queueRevision, lastSave, sleepAt;
    private long startupAt, startupMs = -1;
    private long silentReadySinceMs;
    private String silentReadyTrackKey;
    private String liviSpeechResumeTrackKey;
    private int silentReadyRecoveries, silentRecoveryToken, liviSpeechActiveCount, liviSpeechResumeToken;
    private boolean recoveringSilentPlayback, resumeAfterLiviSpeech, liviAudioFocusHandlingDisabled;
    private String contextId, playbackError, lastRadioSeed;
    /** Código del último error (p. ej. AUDIO_PROVIDER_BLOCKED): la app ofrece «Escuchar lo guardado». */
    private String playbackErrorCode;
    /** Aviso breve para la app (p. ej. una canción saltada porque no está en YouTube). */
    private String skipNotice; private long skipNoticeAt;
    private String retriedKey, blockedFadeKey, secondaryRetriedKey;
    private float userVolume = 0.8f;
    private float transientGain = 1.0f;
    private float playbackSpeed = 1.0f, pitchSemitones;
    private float tuningTransitionGain = 1.0f;
    private int tuningTransitionToken;
    private int repeatMode;
    private boolean shuffleEnabled, autoplay = true, radioPending, crossfading;
    private float crossfadeSec;
    private int crossfadeCurve = 3; // 3 = potencia constante (sin "hueco" de volumen)
    private int preloadIndex = -1, fadeFrom = -1;
    private long fadeFromPositionMs, fadeDurationMs;
    private boolean crossfadePausedForStall;
    /** Efecto 8D: un procesador por baraja; los dos suenan con el mismo ajuste. */
    private final Spatial8dAudioProcessor spatialDeckA = new Spatial8dAudioProcessor();
    private final Spatial8dAudioProcessor spatialDeckB = new Spatial8dAudioProcessor();
    /* Carácter del sonido (graves, claridad, amplitud, balance, volumen parejo), uno por deck. */
    private final ToneShapingAudioProcessor toneDeckA = new ToneShapingAudioProcessor();
    private final ToneShapingAudioProcessor toneDeckB = new ToneShapingAudioProcessor();
    private float toneBassDb, tonePresenceDb, toneWidth = 1f, toneBalance, toneTrebleDb, toneVocalCut;
    private boolean toneLeveler;
    private final ReverbAudioProcessor reverbDeckA = new ReverbAudioProcessor();
    private final ReverbAudioProcessor reverbDeckB = new ReverbAudioProcessor();
    private int reverbType = ReverbAudioProcessor.OFF;
    private float reverbAmount = 0.45f;
    private float reverbDecay = 0.5f, reverbPreDelayMs, reverbBrightness = 0.5f;
    private final CreativeFxAudioProcessor creativeFxDeckA = new CreativeFxAudioProcessor();
    private final CreativeFxAudioProcessor creativeFxDeckB = new CreativeFxAudioProcessor();
    private int creativeFxType = CreativeFxAudioProcessor.OFF;
    private float creativeFxAmount = 0.75f;
    private boolean spatial8dEnabled;
    private float spatial8dDepth = 0.8f, spatial8dCycle = 8f, spatial8dRoom = 0.4f;
    private boolean spatial8dRealism;
    private int spatial8dMode = Spatial8dAudioProcessor.MODE_ORBIT;
    /** Filtro de agudos por baraja (0 = intacto): el mezclador los cruza durante la transición. */
    /** Mezclador DJ: A sale con curva y B entra con curvas; todo se gobierna desde la vista Mezclador. */
    private boolean mixArmed, mixing, mixPreloaded;
    private long mixOutPointMs, mixDurationMs, mixInPointMsB, mixFadeStartPositionMs, mixFadeDurationMediaMs;
    private double mixSpeedB = 1.0, mixBpmA = 120;
    /**
     * Velocidad de la canción que suena, elegida para ella en el Mix de su playlist
     * («Cambiar velocidad de la canción»); se multiplica por la velocidad global.
     * {@code mixSongSpeedAfter} es la de B, que pasa a ser la actual al terminar la mezcla.
     */
    private double currentSongSpeed = 1.0, mixSongSpeedAfter = 1.0;
    /** Transición en curso (Mix): de qué índice a cuál, con qué programa de capas. */
    private int mixFrom = -1, mixTo = -1;
    private TransitionProgram mixProgram = TransitionProgram.auto();
    private final TransitionProgram.Lanes mixLanes = new TransitionProgram.Lanes();
    private long mixStartedAtRealtime;
    private boolean mixSynced;
    /** Pista para la que ya se decidió (o descartó) la transición de playlist. */
    private int mixCheckedIndex = -1;
    private String mixCheckedKey = "";
    /** Vista previa del editor: la cola del usuario se guarda y vuelve al terminar. */
    private boolean mixPreview;
    private JSONArray previewQueue;
    private int previewIndex;
    private long previewPositionMs;
    private String previewContext, previewBackend;
    private int previewRestoreToken;
    /** Playlists con Mix activado y sus transiciones guardadas (JSON del editor). */
    private JSONObject mixConfig = new JSONObject();
    private final java.util.Set<String> analysisInFlight = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
    private final ExecutorService analysisExecutor = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "onda-track-analysis");
        thread.setPriority(Thread.MIN_PRIORITY);
        return thread;
    });
    /** B arranca un poco antes del punto: compensa lo que tarda en sonar tras play(). */
    private static final long MIX_START_LEAD_MS = 60;
    private JSONObject eq = new JSONObject();
    private boolean eqSupported = true;
    private String jamHostCode, jamHostToken, jamHostBackend;
    private String jamGuestCode, jamGuestToken, jamGuestBackend, jamGuestName;
    private boolean jamHostUiVisible = true, jamHeartbeatInFlight;
    // Solo sube cuando la palanca de aleatorio llega del botón de la notificación; la interfaz
    // lo usa para distinguir ese gesto de los snapshots periódicos y no forzar cambios de modo.
    private int notificationShuffleSeq;
    // Los Handler.postDelayed NO despiertan el teléfono: con la pantalla apagada y la música
    // pausada el CPU duerme y los latidos Jam se detienen. Este wake lock los mantiene vivos.
    private PowerManager.WakeLock jamWakeLock;
    private android.net.wifi.WifiManager.WifiLock jamWifiLock;
    private final Runnable jamHeartbeatTick = new Runnable() {
        @Override public void run() {
            if (jamHostUiVisible) return;
            if (!jamHeartbeatInFlight) {
                if (jamHostCode != null && jamHostToken != null && jamHostBackend != null) sendJamHeartbeat();
                else if (jamGuestCode != null && jamGuestToken != null && jamGuestBackend != null) sendJamGuestTouch();
            }
            if (hasJamSession() && !jamHostUiVisible) {
                updateJamWakeLock(true);
                handler.postDelayed(this, JAM_HEARTBEAT_INTERVAL_MS);
            }
        }
    };
    private final AudioAttributes attributes = new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build();

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        AudioEvents.context = getApplicationContext();
        LabDevices.register(this);
        handler.post(() -> LabMotion.get(this).refresh());
        DataSaver.init(this); // el ahorro de datos se lee de preferencias aunque la UI no esté abierta
        watchNetworkChanges();
        prefs = getSharedPreferences("onda-player", MODE_PRIVATE);
        // La cola (hasta 10.000 canciones en JSON) vive en su propio archivo: SharedPreferences
        // reescribe el archivo completo en cada apply(), y el guardado de posición cada 5 s
        // arrastraba la cola entera al disco.
        queuePrefs = getSharedPreferences("onda-player-queue", MODE_PRIVATE);
        resolver = new SongResolver(this);
        resolver.backend = prefs.getString("backend", "");
        userVolume = prefs.getFloat("volume", 0.8f);
        playbackSpeed = Math.max(0.5f, Math.min(2.0f, prefs.getFloat("playbackSpeed", 1.0f)));
        pitchSemitones = Math.max(-12.0f, Math.min(12.0f, prefs.getFloat("pitchSemitones", 0.0f)));
        repeatMode = prefs.getInt("repeat", 0);
        // El aleatorio nativo NO se restaura de preferencias: la cola persistida ya conserva
        // el orden barajado que eligió la interfaz. Restaurarlo re-barajaba colas en silencio
        // y el snapshot inicial forzaba el modo Aleatorio aunque el usuario no lo hubiera pedido.
        shuffleEnabled = false;
        autoplay = prefs.getBoolean("autoplay", true);
        youtubeRadio = prefs.getBoolean("youtubeMode", false);
        crossfadeSec = prefs.getFloat("crossfade", 0);
        crossfadeCurve = MixCurves.kind(prefs.getInt("crossfadeCurve", 3), 3);
        spatial8dMode = prefs.getInt("spatial8dMode", Spatial8dAudioProcessor.MODE_ORBIT);
        setSpatial8D(prefs.getBoolean("spatial8d", false), prefs.getFloat("spatial8dDepth", 0.8f), prefs.getFloat("spatial8dCycle", 8f), prefs.getFloat("spatial8dRoom", 0.4f),
                prefs.getBoolean("spatial8dRealism", false));
        setReverb(prefs.getInt("reverbType", ReverbAudioProcessor.OFF), prefs.getFloat("reverbAmount", 0.45f),
                prefs.getFloat("reverbDecay", 0.5f), prefs.getFloat("reverbPreDelayMs", 0f),
                prefs.getFloat("reverbBrightness", 0.5f));
        setCreativeFx(prefs.getInt("creativeFxType", CreativeFxAudioProcessor.OFF), prefs.getFloat("creativeFxAmount", 0.75f));
        setToneShaping(prefs.getFloat("toneBassDb", 0f), prefs.getFloat("tonePresenceDb", 0f), prefs.getFloat("toneWidth", 1f),
                prefs.getFloat("toneBalance", 0f), prefs.getBoolean("toneLeveler", false),
                prefs.getFloat("toneTrebleDb", 0f), prefs.getFloat("toneVocalCut", 0f));
        sleepAt = prefs.getLong("sleepAt", 0);
        if (sleepAt > 0 && sleepAt <= System.currentTimeMillis()) sleepAt = 0;
        applySleepPauseAtEnd();
        contextId = prefs.getString("context", null);
        try { mixConfig = new JSONObject(prefs.getString("mixConfig", "{}")); } catch (Exception ignored) { mixConfig = new JSONObject(); }
        try { listeningControls = new JSONObject(prefs.getString("listeningControls", "{}")); } catch (Exception ignored) { listeningControls = new JSONObject(); }
        try { eq = new JSONObject(prefs.getString("eq", "{}")); } catch (Exception ignored) { /* plano */ }
        try {
            AudioEffect.Descriptor[] available = AudioEffect.queryEffects();
            eqSupported = false;
            if (available != null) for (AudioEffect.Descriptor descriptor : available) if (AudioEffect.EFFECT_TYPE_EQUALIZER.equals(descriptor.type)) eqSupported = true;
        } catch (Exception ignored) { eqSupported = false; }
        playerContext = new PlayerContext();
        secondaryContext = new PlayerContext();
        player = buildPlayer(playerContext, true);
        secondary = buildPlayer(secondaryContext, false);
        PendingIntent activity = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        MediaLibrarySession.Callback callback = new MediaLibrarySession.Callback() {
                    @NonNull @Override public MediaSession.ConnectionResult onConnect(@NonNull MediaSession mediaSession, @NonNull MediaSession.ControllerInfo controller) {
                        if (!getPackageName().equals(controller.getPackageName()) && !controller.isTrusted()) return MediaSession.ConnectionResult.reject();
                        SessionCommands commands = MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
                                .add(COMMAND_NOTIFICATION_SHUFFLE).add(COMMAND_NOTIFICATION_REPEAT)
                                .add(COMMAND_NOTIFICATION_NEXT).add(COMMAND_NOTIFICATION_LIKE).add(COMMAND_CAR_LYRICS).build();
                        if (ANDROID_AUTO_PACKAGE.equals(controller.getPackageName())) {
                            carControllers++;
                            handler.post(OndaPlaybackService.this::refreshCarLyrics);
                        }
                        return new MediaSession.ConnectionResult.AcceptedResultBuilder(mediaSession, controller)
                                .setAvailableSessionCommands(commands)
                                .setMediaButtonPreferences(notificationButtonPreferences())
                                .build();
                    }
                    @Override public void onDisconnected(@NonNull MediaSession mediaSession, @NonNull MediaSession.ControllerInfo controller) {
                        if (ANDROID_AUTO_PACKAGE.equals(controller.getPackageName())) {
                            carControllers = Math.max(0, carControllers - 1);
                            handler.post(OndaPlaybackService.this::refreshCarLyrics);
                        }
                    }
                    /* ---- Android Auto: busqueda (tambien por voz) ---- */
                    @NonNull @Override public ListenableFuture<LibraryResult<Void>> onSearch(@NonNull MediaLibrarySession librarySession, @NonNull MediaSession.ControllerInfo browser, @NonNull String query, @Nullable MediaLibraryService.LibraryParams params) {
                        int count = autoSearch(query).size();
                        librarySession.notifySearchResultChanged(browser, query, count, params);
                        return Futures.immediateFuture(LibraryResult.ofVoid());
                    }
                    @NonNull @Override public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetSearchResult(@NonNull MediaLibrarySession librarySession, @NonNull MediaSession.ControllerInfo browser, @NonNull String query, int page, int pageSize, @Nullable MediaLibraryService.LibraryParams params) {
                        List<MediaItem> results = new ArrayList<>();
                        for (JSONObject track : autoSearch(query)) results.add(autoTrackItem(track));
                        return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(results), params));
                    }
                    /* ---- Android Auto: arbol de navegacion ---- */
                    @NonNull @Override public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(@NonNull MediaLibrarySession librarySession, @NonNull MediaSession.ControllerInfo browser, @Nullable MediaLibraryService.LibraryParams params) {
                        return Futures.immediateFuture(LibraryResult.ofItem(autoNode(AUTO_ROOT, "ONDA"), params));
                    }
                    @NonNull @Override public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(@NonNull MediaLibrarySession librarySession, @NonNull MediaSession.ControllerInfo browser, @NonNull String parentId, int page, int pageSize, @Nullable MediaLibraryService.LibraryParams params) {
                        return Futures.immediateFuture(LibraryResult.ofItemList(ImmutableList.copyOf(autoChildren(parentId)), params));
                    }
                    @NonNull @Override public ListenableFuture<LibraryResult<MediaItem>> onGetItem(@NonNull MediaLibrarySession librarySession, @NonNull MediaSession.ControllerInfo browser, @NonNull String mediaId) {
                        MediaItem found = autoFindItem(mediaId);
                        if (found == null) return Futures.immediateFuture(LibraryResult.ofError(SessionError.ERROR_BAD_VALUE));
                        return Futures.immediateFuture(LibraryResult.ofItem(found, null));
                    }
                    @NonNull @Override public ListenableFuture<List<MediaItem>> onAddMediaItems(@NonNull MediaSession mediaSession, @NonNull MediaSession.ControllerInfo controller, @NonNull List<MediaItem> mediaItems) {
                        List<MediaItem> resolved = new ArrayList<>();
                        for (MediaItem requested : mediaItems) resolved.addAll(resolveAutoItems(requested));
                        return Futures.immediateFuture(resolved);
                    }
                    @NonNull @Override public ListenableFuture<SessionResult> onCustomCommand(@NonNull MediaSession mediaSession,
                            @NonNull MediaSession.ControllerInfo controller, @NonNull SessionCommand command, @NonNull android.os.Bundle args) {
                        try {
                            if (ACTION_NOTIFICATION_SHUFFLE.equals(command.customAction)) {
                                notificationShuffleSeq++;
                                control("shuffle", player.getShuffleModeEnabled() ? 0 : 1, "");
                            } else if (ACTION_NOTIFICATION_REPEAT.equals(command.customAction)) {
                                control("repeat", (repeatMode + 1) % 3, "");
                            } else if (ACTION_NOTIFICATION_NEXT.equals(command.customAction)) {
                                control("next", 0, "");
                            } else if (ACTION_NOTIFICATION_LIKE.equals(command.customAction)) {
                                toggleCurrentLikeFromNotification();
                            } else if (ACTION_CAR_LYRICS.equals(command.customAction)) {
                                carLyrics = !carLyrics;
                                prefs.edit().putBoolean("carLyrics", carLyrics).apply();
                                updateMediaButtonPreferences();
                                refreshCarLyrics();
                            } else {
                                return MediaLibrarySession.Callback.super.onCustomCommand(mediaSession, controller, command, args);
                            }
                            return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
                        } catch (Exception error) {
                            return Futures.immediateFuture(new SessionResult(SessionError.ERROR_UNKNOWN));
                        }
                    }
                };
        carLyrics = prefs.getBoolean("carLyrics", false);
        sessionPlayer = new CarSessionPlayer(player, carHooks);
        session = new MediaLibrarySession.Builder(this, sessionPlayer, callback).setSessionActivity(activity)
                .setMediaButtonPreferences(notificationButtonPreferences()).build();
        restoreQueue();
        warmRestored();
        handler.post(tick);
    }
    private ExoPlayer buildPlayer(PlayerContext context, boolean audioFocus) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setUserAgent(AudioHttp.USER_AGENT)
                .setConnectTimeoutMs(15_000).setReadTimeoutMs(20_000).setAllowCrossProtocolRedirects(false);
        // Cada instancia lleva su propio contador; el reproductor entrante también necesita telemetría antes del crossfade.
        // Telemetría + «este enlace abrió bien» (queda verificado y la próxima vez no se prueba).
        http.setTransferListener(new WorkingLinkListener.Fanout(context.metrics, WorkingLinkListener.INSTANCE));
        // Plan B: si la conexión no responde en 1,2 s, se abre otra al mismo enlace.
        DefaultDataSource.Factory plain = new DefaultDataSource.Factory(this, new HedgedDataSource.Factory(http));
        // Caché en disco: lo que ya sonó vuelve a sonar al instante y sin datos.
        CacheDataSource.Factory cached = new CacheDataSource.Factory()
                .setCache(AudioCache.get(this))
                .setUpstreamDataSourceFactory(plain)
                .setCacheKeyFactory(spec -> spec.customData instanceof AudioCache.Tag ? ((AudioCache.Tag) spec.customData).cacheKey : spec.uri.toString())
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
        ResolvingDataSource.Factory data = new ResolvingDataSource.Factory(() -> new SelectiveCacheDataSource(plain.createDataSource(), cached.createDataSource(), context.metrics::mark), spec -> {
            if (!"onda".equals(spec.uri.getScheme())) return spec;
            String key = spec.uri.getLastPathSegment();
            if (key == null) throw new java.io.IOException("Canción inválida.");
            String requestKey = context.metrics.requestKey(key);
            context.metrics.mark(requestKey, "resolverStart");
            if (requestKey != null) context.metrics.buffering(key); // la resolución de la fuente también pertenece al BUFFERING inicial
            boolean downloaded = DownloadStore.completedFile(OndaPlaybackService.this, key) != null;
            if (!downloaded && !bypassOfflineKeys.contains(key)) {
                String full = AudioCache.completeKey(OndaPlaybackService.this, key);
                if (full != null && key.equals(retriedKey)) {
                    // Un reintento no vuelve a confiar en la copia guardada: puede estar dañada.
                    AudioCache.remove(OndaPlaybackService.this, full);
                } else if (full != null) {
                    context.resolutionPaths.put(key, "cache");
                    if (requestKey != null) context.metrics.aliasRequest(full);
                    // Completa en disco: sin buscar la URL ni tocar la red.
                    DataSpec.Builder fromCache = spec.withUri(Uri.parse("https://onda-cache.invalid/" + Uri.encode(key))).buildUpon()
                            .setCustomData(new AudioCache.Tag(full));
                    if (requestKey != null) fromCache.setKey(requestKey);
                    context.metrics.mark(requestKey, "resolverEnd(cache)");
                    return fromCache.build();
                }
            }
            long resolvingStarted = SystemClock.elapsedRealtime();
            SongResolver.SourceResolution sourceResolution;
            // Solo el reproductor audible y en el primer intento arranca sin probe previo; el deck de
            // crossfade se prepara con margen y un reintento ya exige una fuente verificada.
            boolean optimisticStart = context == playerContext && !crossfading && !key.equals(retriedKey);
            try { sourceResolution = resolver.resolveSourceWithStatus(key, key.equals(retriedKey), bypassOfflineKeys.contains(key), optimisticStart); }
            catch (java.io.IOException error) {
                if (requestKey != null) context.metrics.resolutionFailed(key, requestKey, SystemClock.elapsedRealtime() - resolvingStarted);
                throw error;
            }
            SongResolver.Source source = sourceResolution.source;
            context.resolutionPaths.put(key, source.resolutionPath);
            boolean cacheHit = sourceResolution.cacheHit, warmupJoin = sourceResolution.joinedFlight;
            long resolutionCallMs = SystemClock.elapsedRealtime() - resolvingStarted;
            if (SongResolver.probeSkippable(cacheHit || warmupJoin, "offline".equals(source.resolutionPath), source.verified, source.verifiedAtMs, System.currentTimeMillis())) {
                // Verificada hace poco (típico de la precarga): el sonido empieza sin ese viaje extra.
                java.util.Map<String, Long> timing = new java.util.LinkedHashMap<>(source.timing);
                timing.put("playbackProbeSkippedMs", System.currentTimeMillis() - source.verifiedAtMs);
                source = new SongResolver.Source(source, timing, source.resolutionPath);
            } else if (SongResolver.freshLinkSkipsProbe(cacheHit || warmupJoin, "offline".equals(source.resolutionPath), optimisticStart, source.extractedAtMs, System.currentTimeMillis())) {
                // Recién extraído: igual que el arranque optimista, sin conexión de prueba.
                java.util.Map<String, Long> timing = new java.util.LinkedHashMap<>(source.timing);
                timing.put("freshLinkAgeMs", System.currentTimeMillis() - source.extractedAtMs);
                source = new SongResolver.Source(source, timing, source.resolutionPath);
            } else if ((cacheHit || warmupJoin) && !"offline".equals(source.resolutionPath)) {
                long probeStarted = SystemClock.elapsedRealtime();
                try { source = withPlaybackProbe(AudioHttp.verify(source), probeStarted); }
                catch (java.io.IOException staleCachedSource) {
                    java.util.Map<String, Long> failedTiming = new java.util.LinkedHashMap<>(source.timing);
                    failedTiming.put("playbackProbeMs", SystemClock.elapsedRealtime() - probeStarted);
                    if (requestKey != null) {
                        context.metrics.resolved(key, requestKey, resolutionCallMs, source.resolutionPath, source.searchPath, failedTiming, cacheHit, warmupJoin);
                        context.metrics.retry(key, failureCode(staleCachedSource, "probe"));
                        requestKey = context.metrics.requestKey(key);
                    }
                    resolver.forget(key);
                    resolvingStarted = SystemClock.elapsedRealtime();
                    try { sourceResolution = resolver.resolveSourceWithStatus(key, true, bypassOfflineKeys.contains(key)); }
                    catch (java.io.IOException error) {
                        if (requestKey != null) context.metrics.resolutionFailed(key, requestKey, SystemClock.elapsedRealtime() - resolvingStarted);
                        throw error;
                    }
                    source = sourceResolution.source; cacheHit = sourceResolution.cacheHit; warmupJoin = sourceResolution.joinedFlight;
                    context.resolutionPaths.put(key, source.resolutionPath);
                }
            }
            if (requestKey != null) context.metrics.resolved(key, requestKey, SystemClock.elapsedRealtime() - resolvingStarted, source.resolutionPath, source.searchPath,
                    source.timing, cacheHit, warmupJoin);
            Map<String, String> headers = new java.util.LinkedHashMap<>(source.headers);
            headers.putAll(spec.httpRequestHeaders);
            DataSpec.Builder resolved = spec.withUri(Uri.parse(source.url)).buildUpon().setHttpRequestHeaders(headers);
            if (requestKey != null) resolved.setKey(requestKey);
            String cacheKey = "offline".equals(source.resolutionPath) || downloaded || !AudioCache.isEnabled(OndaPlaybackService.this) ? null : AudioCache.cacheKey(key, source.url);
            if (cacheKey != null) {
                resolved.setCustomData(new AudioCache.Tag(cacheKey));
                if (requestKey != null) context.metrics.aliasRequest(cacheKey);
            }
            context.metrics.mark(requestKey, "resolverEnd");
            return resolved.build();
        });
        context.crossfadeGain.setPreampDb(preampTargetDb());
        // Audio pesa poco (~1 MB por minuto): un colchón más largo aguanta túneles y cambios
        // Wi-Fi↔datos sin cortes, y el back buffer hace instantáneo retroceder unos segundos
        // sin volver a pedir bytes (y sin re-resolver una URL que quizá ya venció).
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMsForStreaming(30_000, 120_000, 250, 3000) // arranque: 250 ms de audio bastan (antes 500); tras un corte sigue pidiendo 3 s
                .setBackBuffer(30_000, true)
                .setPrioritizeTimeOverSizeThresholdsForStreaming(true).build();
        RenderersFactory renderers = new DefaultRenderersFactory(this) {
            @Override protected AudioSink buildAudioSink(android.content.Context sinkContext, boolean enableFloatOutput, boolean enableAudioOutputPlaybackParams) {
                boolean primary = context == playerContext;
                AudioProcessor[] chain = primary
                        ? new AudioProcessor[]{ context.pitchShift, toneDeckA, spatialDeckA, reverbDeckA, creativeFxDeckA, context.transitionFx, context.crossfadeGain }
                        : new AudioProcessor[]{ context.pitchShift, toneDeckB, spatialDeckB, reverbDeckB, creativeFxDeckB, context.transitionFx, context.crossfadeGain };
                return new DefaultAudioSink.Builder(sinkContext)
                        .setEnableFloatOutput(enableFloatOutput)
                        .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
                        // Sonic y Rubber Band reciben velocidad/tono en el mismo punto del audio.
                        .setAudioProcessorChain(new TunedAudioProcessorChain(chain, context.pitchShift))
                        .build();
            }
        };
        ExoPlayer result = new ExoPlayer.Builder(this, renderers).setLoadControl(loadControl)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(data).setLoadErrorHandlingPolicy(new DefinitiveFailurePolicy())).build();
        result.setAudioAttributes(attributes, audioFocus);
        result.setPlaybackParameters(tuningFor(context, playbackSpeed));
        result.setHandleAudioBecomingNoisy(true);
        result.setWakeMode(C.WAKE_MODE_NETWORK);
        result.addListener(new Player.Listener() {
            @Override public void onIsPlayingChanged(boolean playing) {
                MediaItem active = result.getCurrentMediaItem();
                if (playing && active != null) context.metrics.playing(active.mediaId);
                boolean audiblePrimary = result == player || (crossfading && result == secondary);
                if (audiblePrimary && playing && startupAt > 0 && startupMs < 0) startupMs = Math.max(0, SystemClock.elapsedRealtime() - startupAt);
                // Si el deck principal se queda sin salida por foco de audio o rebuffer, pausa también el entrante.
                if (result == player && (crossfading || mixing)) {
                    if (playing) resumeCrossfadeAfterStall();
                    else if (result.getPlayWhenReady()) pauseCrossfadeForStall();
                }
            }
            @Override public void onAudioSessionIdChanged(int audioSessionId) { applyEqualizer(result); }
            @Override public void onEvents(@NonNull Player source, @NonNull Player.Events events) {
                if (result == player) OndaWidgetProvider.pushUpdate(OndaPlaybackService.this, player, isTrackLiked(currentTrackKey()));
            }
            @Override public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                String itemKey = item == null ? "" : item.mediaId;
                String previousKey = context.activeMediaId;
                if (!previousKey.isEmpty() && !previousKey.equals(itemKey)) {
                    bypassOfflineKeys.remove(previousKey);
                    context.resolutionPaths.remove(previousKey);
                }
                context.activeMediaId = itemKey;
                if (result != player) {
                    // El MediaItem entrante se instrumenta al prepararlo; no debe resetearse al llegar el callback.
                    if (itemKey.equals(context.preparedTransitionKey)) context.preparedTransitionKey = null;
                    context.metrics.beginIfDifferent(itemKey);
                    return;
                }
                // El archivo terminó antes de lo que anunciaba su duración (o el pulso llegó
                // tarde) y el deck viejo saltó solo a la canción entrante: esa canción ya
                // suena en el otro deck desde hace segundos. Cancelar aquí la cortaba y la
                // reiniciaba desde 0 (el «tirón» entre canciones); se completa el fundido.
                if (crossfading && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
                        && result.getCurrentMediaItemIndex() == preloadIndex) {
                    finishCrossfade();
                    return;
                }
                invalidateSilentPlaybackRecovery();
                if (resumeAfterLiviSpeech) {
                    liviSpeechResumeTrackKey = itemKey;
                }
                boolean alreadyPrepared = itemKey.equals(context.preparedTransitionKey);
                context.preparedTransitionKey = null;
                startupAt = SystemClock.elapsedRealtime(); startupMs = -1; resolver.lastSource = null;
                if (!alreadyPrepared) context.metrics.begin(itemKey);
                cancelCrossfade();
                if (!mixPreview) applySongSpeed(songSpeedFor(contextId, itemKey));
                if (sleepAt == SLEEP_END_OF_TRACK && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) { player.pause(); sleepAt = 0; applySleepPauseAtEnd(); save(false); }
                retriedKey = null; blockedFadeKey = null;
                playbackError = null;
                // Al avanzar solo (o desde la notificación) se saltan ocultas y pospuestas.
                if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED
                        && shouldSkipTrack(listeningControls, contextId, itemKey, isExplicitInQueue(itemKey), System.currentTimeMillis())
                        && player.hasNextMediaItem()) {
                    handler.post(() -> { if (player != null && itemKey.equals(currentTrackKey()) && player.hasNextMediaItem()) player.seekToNextMediaItem(); });
                }
                updateMediaButtonPreferences();
                rememberAutoRecent();
                refreshCarLyrics();
                save(false);
            }
            @Override public void onPlaybackStateChanged(int state) {
                MediaItem active = result.getCurrentMediaItem();
                if (active != null) {
                    if (state == Player.STATE_BUFFERING) context.metrics.buffering(active.mediaId);
                    if (state == Player.STATE_READY) context.metrics.ready(active.mediaId, result.isPlaying());
                }
                if (result != player) return;
                if (state == Player.STATE_READY && player.getPlayWhenReady()) warmNext();
            }
            @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (result != player) return;
                if (!playWhenReady && reason != Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS && resumeAfterLiviSpeech) {
                    clearLiviSpeechResume();
                }
                if (!playWhenReady && !recoveringSilentPlayback) invalidateSilentPlaybackRecovery();
                // Temporizador «fin de la canción»: Media3 pausó en el borde
                // del item (END_OF_MEDIA_ITEM) → apagar el temporizador. Una
                // pausa manual NO lo toca.
                if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM && sleepAt == SLEEP_END_OF_TRACK) {
                    sleepAt = 0;
                    applySleepPauseAtEnd();
                    save(false);
                }
                if (playWhenReady) {
                    // El pulso en pausa va a 1 Hz: al reanudar vuelve de inmediato al ritmo rápido.
                    handler.removeCallbacks(tick);
                    handler.post(tick);
                    resumeCrossfadeAfterStall();
                } else if ((crossfading || mixing) && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS) {
                    // Una notificación/llamada puede robar foco de audio brevemente. Conserva el fade y su posición.
                    pauseCrossfadeForStall();
                } else {
                    cancelCrossfade();
                }
            }
            @Override public void onPositionDiscontinuity(@NonNull Player.PositionInfo oldPosition, @NonNull Player.PositionInfo newPosition, int reason) {
                if (result == player && reason == Player.DISCONTINUITY_REASON_SEEK) cancelCrossfade();
            }
            @Override public void onPlayerError(@NonNull PlaybackException error) {
                if (result != player) {
                    MediaItem failedItem = result.getCurrentMediaItem();
                    if (failedItem != null && "offline".equals(context.resolutionPaths.get(failedItem.mediaId))
                            && bypassOfflineKeys.add(failedItem.mediaId)) {
                        // Si el archivo local está dañado o el decodificador lo rechaza, prueba el stream antes de cancelar el crossfade.
                        secondaryRetriedKey = failedItem.mediaId;
                        context.metrics.retry(failedItem.mediaId, "offline-file");
                        result.prepare();
                        return;
                    }
                    if (preloadIndex >= 0 && preloadIndex < queue.size()) {
                        String failedKey = queue.get(preloadIndex).optString("key");
                        if (!failedKey.isEmpty() && !failedKey.equals(secondaryRetriedKey)) {
                            // La pista entrante no debe quedar bloqueada por el primer fallo transitorio de Media3.
                            secondaryRetriedKey = failedKey;
                            context.metrics.retry(failedKey, failureCode(error, "crossfade"));
                            resolver.forget(failedKey);
                            secondary.prepare();
                            return;
                        }
                        if (!failedKey.isEmpty()) blockedFadeKey = failedKey;
                    }
                    cancelCrossfade(); return;
                }
                cancelCrossfade();
                MediaItem item = player.getCurrentMediaItem();
                boolean expired = false;
                for (Throwable cause : AudioFailure.chain(error)) {
                    if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                        int status = ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
                        expired = expired || status == 403 || status == 410;
                    }
                }
                if (item != null && "offline".equals(playerContext.resolutionPaths.get(item.mediaId))
                        && bypassOfflineKeys.add(item.mediaId)) {
                    // Una descarga que parece completa pero no se puede abrir no debe dejar la canción en silencio.
                    retriedKey = item.mediaId;
                    context.metrics.retry(item.mediaId, "offline-file");
                    player.prepare();
                    return;
                }
                PlaybackMetrics.Snapshot startupMetrics = item == null ? null : context.metrics.snapshotData(item.mediaId);
                boolean startupPending = startupMetrics != null && startupMetrics.readyMs == null;
                // «No está en YouTube» es definitivo: repetir la búsqueda eran otros ~4 s en silencio.
                boolean notFound = AudioFailure.isNotFound(error);
                // La restricción de edad es de ese video: ni un reintento ni otra ruta la cambian.
                boolean ageRestricted = AudioFailure.isAgeRestricted(error);
                // YouTube rechazando la red tampoco cambia en un reintento inmediato.
                boolean blocked = SongResolver.isProviderBlocked(error);
                if ((expired || startupPending) && !notFound && !ageRestricted && !blocked && item != null && !item.mediaId.equals(retriedKey)) {
                    // Cualquier fallo antes del primer audio recibe una re-resolución limpia; cubre URL vencida y cortes breves de red.
                    retriedKey = item.mediaId;
                    context.metrics.retry(item.mediaId, failureCode(error, "playback"));
                    resolver.forget(item.mediaId);
                    // Un 403 puede venir de la identidad y no del enlace: reutilizarla repetiría el fallo.
                    if (expired) ExtractorDownloader.forgetVisitors();
                    player.prepare();
                    return;
                }
                AudioFailure failure = AudioFailure.from(error, "playback");
                for (Throwable nested : AudioFailure.chain(error)) {
                    if (nested instanceof HttpDataSource.InvalidResponseCodeException) failure = AudioFailure.http(((HttpDataSource.InvalidResponseCodeException) nested).responseCode, "playback");
                }
                if (blocked && skipToSavedSong(item == null ? null : item.mediaId)) return;
                if (labAlarmSkipFailed(notFound, ageRestricted, item == null ? null : item.mediaId)) return;
                playbackError = failure.getMessage();
                playbackErrorCode = blocked ? "AUDIO_PROVIDER_BLOCKED" : failure.code;
                player.pause();
            }
        });
        applyQueueModes(result);
        result.setVolume(effectiveVolume());
        return result;
    }
    private static SongResolver.Source withPlaybackProbe(SongResolver.Source source, long probeStarted) {
        java.util.Map<String, Long> timing = new java.util.LinkedHashMap<>(source.timing);
        timing.put("playbackProbeMs", SystemClock.elapsedRealtime() - probeStarted);
        return new SongResolver.Source(source, timing, source.resolutionPath, source.searchPath);
    }
    private static String failureCode(Throwable error, String stage) {
        for (Throwable cause : AudioFailure.chain(error)) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException)
                return "AUDIO_HTTP_" + ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
            if (cause instanceof AudioFailure) return ((AudioFailure) cause).code;
        }
        return AudioFailure.from(error, stage).code;
    }
    private static int toNativeRepeat(int value) { return value == 1 ? Player.REPEAT_MODE_ALL : value == 2 ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF; }
    private List<CommandButton> notificationButtonPreferences() {
        int shuffleIcon = player != null && player.getShuffleModeEnabled() ? CommandButton.ICON_SHUFFLE_ON : CommandButton.ICON_SHUFFLE_OFF;
        String shuffleLabel = player != null && player.getShuffleModeEnabled() ? getString(R.string.notification_shuffle_off) : getString(R.string.notification_shuffle_on);
        CommandButton shuffle = new CommandButton.Builder(shuffleIcon).setDisplayName(shuffleLabel)
                .setSessionCommand(COMMAND_NOTIFICATION_SHUFFLE)
                // Android 13+ system controls ignore secondary slots; overflow fills slots 4/5.
                .setSlots(new int[] { CommandButton.SLOT_OVERFLOW, CommandButton.SLOT_BACK_SECONDARY }).build();
        int repeatIcon = repeatMode == 2 ? CommandButton.ICON_REPEAT_ONE : repeatMode == 1 ? CommandButton.ICON_REPEAT_ALL : CommandButton.ICON_REPEAT_OFF;
        String repeatLabel = repeatMode == 2 ? getString(R.string.notification_repeat_off)
                : repeatMode == 1 ? getString(R.string.notification_repeat_one) : getString(R.string.notification_repeat_all);
        CommandButton repeat = new CommandButton.Builder(repeatIcon).setDisplayName(repeatLabel)
                .setSessionCommand(COMMAND_NOTIFICATION_REPEAT)
                .setSlots(new int[] { CommandButton.SLOT_OVERFLOW, CommandButton.SLOT_FORWARD_SECONDARY }).build();
        // Anterior/siguiente nativos están siempre disponibles (CarSessionPlayer): así los
        // botones no cambian de sitio en Android Auto ni en la notificación, haya o no
        // internet o una canción siguiente en la cola.
        boolean liked = isTrackLiked(currentTrackKey());
        CommandButton like = new CommandButton.Builder(liked ? CommandButton.ICON_HEART_FILLED : CommandButton.ICON_HEART_UNFILLED)
                .setDisplayName(getString(liked ? R.string.notification_unlike : R.string.notification_like))
                .setSessionCommand(COMMAND_NOTIFICATION_LIKE).setSlots(new int[] { CommandButton.SLOT_OVERFLOW }).build();
        CommandButton lyrics = new CommandButton.Builder(carLyrics ? CommandButton.ICON_SUBTITLES : CommandButton.ICON_SUBTITLES_OFF)
                .setDisplayName(carLyrics ? "Ver portada" : "Ver letra")
                .setSessionCommand(COMMAND_CAR_LYRICS).setSlots(new int[] { CommandButton.SLOT_OVERFLOW }).build();
        // Siempre los mismos cuatro y en el mismo orden: solo cambia el icono.
        return java.util.Arrays.asList(shuffle, repeat, like, lyrics);
    }
    private void updateMediaButtonPreferences() {
        if (session != null) session.setMediaButtonPreferences(notificationButtonPreferences());
    }
    private String currentTrackKey() {
        MediaItem item = player == null ? null : player.getCurrentMediaItem();
        return item == null ? "" : item.mediaId;
    }
    private static String likedPreferenceKey(String trackKey) { return "liked." + DownloadStore.hash(trackKey); }
    private boolean isTrackLiked(String trackKey) {
        return trackKey != null && !trackKey.isEmpty() && prefs.getBoolean(likedPreferenceKey(trackKey), false);
    }
    private void setTrackLiked(String trackKey, boolean liked) {
        if (trackKey == null || trackKey.isEmpty()) return;
        prefs.edit().putBoolean(likedPreferenceKey(trackKey), liked).apply();
        if (trackKey.equals(currentTrackKey())) updateMediaButtonPreferences();
    }
    private void toggleCurrentLikeFromNotification() throws Exception {
        JSONObject track = currentTrackCopy();
        if (track == null) throw new IllegalStateException("No hay canción activa.");
        String trackKey = track.optString("key");
        if (trackKey.isEmpty()) throw new IllegalStateException("Canción activa inválida.");
        boolean liked = !isTrackLiked(trackKey);
        // Guardar la intención antes del cambio visual para poder sincronizar Spotify/local likes al volver a ONDA.
        NotificationActionStore.enqueueLike(this, track, liked);
        setTrackLiked(trackKey, liked);
    }
    private MediaItem item(JSONObject track) {
        String key = track.optString("key");
        resolver.tracks.put(key, track);
        Bundle extras = new Bundle(); extras.putString("track", track.toString());
        if (track.optBoolean("explicit", false)) extras.putLong(androidx.media3.session.MediaConstants.EXTRAS_KEY_IS_EXPLICIT, 1L);
        // «Adivina la canción» (Laboratorio): ni la notificación ni el widget revelan cuál suena.
        boolean blind = isBlindContext(contextId);
        String title = blind ? "Canción misteriosa" : track.optString("title");
        MediaMetadata.Builder metadata = new MediaMetadata.Builder().setTitle(title).setDisplayTitle(title)
                .setArtist(blind ? "Adivina la canción" : SongResolver.artist(track)).setExtras(extras);
        // Con la duración en los metadatos, Android Auto muestra la barra de progreso desde el primer segundo.
        long durationMs = track.optLong("durationMs", 0);
        if (durationMs > 0) metadata.setDurationMs(durationMs);
        JSONObject album = track.optJSONObject("album");
        if (!blind && album != null && !album.optString("name").isEmpty()) metadata.setAlbumTitle(album.optString("name"));
        String image = track.optString("image");
        if (!blind && image.startsWith("https://")) metadata.setArtworkUri(Uri.parse(image));
        return new MediaItem.Builder().setMediaId(key).setUri(new Uri.Builder().scheme("onda").authority("track").appendPath(key).build())
                .setMediaMetadata(metadata.build()).build();
    }
    private List<MediaItem> items(List<JSONObject> tracks) {
        List<MediaItem> result = new ArrayList<>();
        for (JSONObject track : tracks) result.add(item(track));
        return result;
    }

    /* ---------------- Android Auto: letra en la portada ---------------- */
    private boolean carLyricsActive() { return carLyrics && carControllers > 0; }

    /** Al cambiar de canción, activar/desactivar el modo letra o conectarse Android Auto. */
    private void refreshCarLyrics() {
        if (!carLyricsActive()) {
            lyricsKey = ""; lyricsData = null; lyricsLoading = false; lyricsCover = null; lyricsShownState = "";
            if (lyricsMetadata != null) {
                lyricsMetadata = null; lyricsMetadataKey = "";
                if (sessionPlayer != null) sessionPlayer.dispatchMetadataChanged();
            }
            return;
        }
        JSONObject track = currentTrackCopy();
        String key = track == null ? "" : track.optString("key");
        if (key.equals(lyricsKey)) { lyricsShownState = ""; carLyricsTick(); return; }
        lyricsKey = key; lyricsData = null; lyricsCover = null; lyricsShownState = "";
        if (track == null) return;
        lyricsLoading = true;
        String backend = resolver.backend;
        carLyricsTick();
        lyricsExecutor.execute(() -> {
            CarLyrics stored = CarLyrics.load(this, key);
            CarLyrics result = stored;
            if (stored == null || stored.shouldRetry(System.currentTimeMillis())) {
                CarLyrics fetched = CarLyrics.fetch(backend, track);
                if (fetched != null) { CarLyrics.save(this, key, fetched); result = fetched; }
            }
            android.graphics.Bitmap cover = CarLyricsArt.loadCover(track.optString("image"));
            CarLyrics finalResult = result;
            handler.post(() -> {
                if (!key.equals(lyricsKey)) return;
                lyricsData = finalResult; lyricsCover = cover; lyricsLoading = false; lyricsShownState = "";
                carLyricsTick();
            });
        });
    }

    private boolean hasInternet() {
        try {
            android.net.ConnectivityManager manager = (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            android.net.Network network = manager == null ? null : manager.getActiveNetwork();
            android.net.NetworkCapabilities caps = network == null ? null : manager.getNetworkCapabilities(network);
            return caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (RuntimeException error) { return true; }
    }

    /** Cada tic: si cambió el verso, redibuja la portada con letra. */
    private void carLyricsTick() {
        if (!carLyricsActive() || lyricsKey.isEmpty() || player == null) return;
        MediaItem item = player.getCurrentMediaItem();
        if (item == null || !lyricsKey.equals(item.mediaId)) return;
        long position = Math.max(0, player.getCurrentPosition());
        long duration = player.getDuration() == C.TIME_UNSET ? 0 : player.getDuration();
        CarLyrics lyrics = lyricsData;
        String state;
        String previous = null, current = null, next = null, status = null;
        if (lyricsLoading) {
            state = "loading"; status = "Buscando la letra…";
        } else if (lyrics == null || lyrics.isEmpty()) {
            state = "none";
            status = lyrics == null && !hasInternet() ? "Letra no disponible sin conexión" : "Letra no disponible";
        } else {
            int index = lyrics.indexAt(position, duration);
            state = "line:" + index;
            if (index < 0) { current = "♪"; next = lyrics.words[0]; }
            else {
                current = lyrics.words[index];
                if (index > 0) previous = lyrics.words[index - 1];
                if (index + 1 < lyrics.words.length) next = lyrics.words[index + 1];
            }
        }
        if (state.equals(lyricsShownState)) return;
        lyricsShownState = state;
        int seq = ++lyricsRenderSeq;
        String key = lyricsKey;
        MediaMetadata base = item.mediaMetadata;
        String title = base.title == null ? "" : base.title.toString();
        String artist = base.artist == null ? "" : base.artist.toString();
        android.graphics.Bitmap cover = lyricsCover;
        String fPrevious = previous, fCurrent = current, fNext = next, fStatus = status;
        lyricsExecutor.execute(() -> {
            byte[] art = CarLyricsArt.render(cover, fPrevious, fCurrent, fNext, fStatus, title, artist);
            handler.post(() -> {
                if (seq != lyricsRenderSeq || !key.equals(lyricsKey) || !carLyricsActive()) return;
                lyricsMetadata = base.buildUpon().setArtworkData(art, MediaMetadata.PICTURE_TYPE_FRONT_COVER).setArtworkUri(null).build();
                lyricsMetadataKey = key;
                if (sessionPlayer != null) sessionPlayer.dispatchMetadataChanged();
            });
        });
    }

    /* ---------------- Android Auto: navegacion ---------------- */
    private static final String AUTO_ROOT = "onda.root";
    private static final String AUTO_QUEUE = "onda.queue";
    private static final String AUTO_DOWNLOADS = "onda.downloads";
    private static final String AUTO_TRACK_PREFIX = "onda.track.";
    private static final String AUTO_RECENT = "onda.recent";
    private static final String AUTO_SHUFFLE_DOWNLOADS = "onda.shuffle.downloads";

    private MediaItem autoNode(String id, String title) {
        return new MediaItem.Builder().setMediaId(id)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title).setIsBrowsable(true).setIsPlayable(false)
                        .setFolderType(MediaMetadata.FOLDER_TYPE_MIXED).build())
                .build();
    }
    private MediaItem autoTrackItem(JSONObject track) {
        String image = track.optString("image");
        Bundle extras = new Bundle();
        // Icono de «descargada» en Android Auto: se sabe qué suena sin conexión.
        if (DownloadStore.completedFile(this, track.optString("key")) != null)
            extras.putLong(androidx.media3.session.MediaConstants.EXTRAS_KEY_DOWNLOAD_STATUS, 2L);
        if (track.optBoolean("explicit", false)) extras.putLong(androidx.media3.session.MediaConstants.EXTRAS_KEY_IS_EXPLICIT, 1L);
        MediaMetadata.Builder metadata = new MediaMetadata.Builder().setTitle(track.optString("title"))
                .setArtist(SongResolver.artist(track))
                .setArtworkUri(image.startsWith("https://") ? Uri.parse(image) : null)
                .setIsBrowsable(false).setIsPlayable(true).setExtras(extras);
        long durationMs = track.optLong("durationMs", 0);
        if (durationMs > 0) metadata.setDurationMs(durationMs);
        return new MediaItem.Builder().setMediaId(AUTO_TRACK_PREFIX + track.optString("key")).setMediaMetadata(metadata.build()).build();
    }
    private MediaItem autoShuffleItem(int count) {
        return new MediaItem.Builder().setMediaId(AUTO_SHUFFLE_DOWNLOADS)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle("Aleatorio: tus descargas")
                        .setArtist(count + (count == 1 ? " canción · funciona sin conexión" : " canciones · funciona sin conexión"))
                        .setIsBrowsable(false).setIsPlayable(true).build())
                .build();
    }
    private List<JSONObject> completedDownloads() {
        List<JSONObject> out = new ArrayList<>();
        JSONArray records = DownloadStore.list(this);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.optJSONObject(i);
            if (record == null || !"completed".equals(record.optString("status"))) continue;
            JSONObject track = record.optJSONObject("track");
            if (track != null && !track.optString("key").isEmpty()) out.add(track);
        }
        return out;
    }
    private List<JSONObject> autoRecent() {
        List<JSONObject> out = new ArrayList<>();
        try {
            JSONArray stored = new JSONArray(prefs.getString("autoRecent", "[]"));
            for (int i = 0; i < stored.length(); i++) {
                JSONObject track = stored.optJSONObject(i);
                if (track != null && !track.optString("key").isEmpty()) out.add(track);
            }
        } catch (Exception ignored) { /* lista dañada: empieza de cero */ }
        return out;
    }
    /** «Escuchado recientemente» de Android Auto: las últimas canciones que sonaron, sin duplicados. */
    private void rememberAutoRecent() {
        JSONObject current = currentTrackCopy();
        if (current == null || isUntrackedContext(contextId)) return;
        String key = current.optString("key");
        JSONArray next = new JSONArray();
        next.put(current);
        for (JSONObject track : autoRecent()) {
            if (next.length() >= AUTO_RECENT_LIMIT) break;
            if (!key.equals(track.optString("key"))) next.put(track);
        }
        prefs.edit().putString("autoRecent", next.toString()).apply();
    }
    static boolean isBlindContext(String context) {
        return context != null && context.startsWith("lab:guess");
    }
    private static boolean isUntrackedContext(String context) {
        return context != null && (context.startsWith("home-blind-duel:") || isBlindContext(context) || context.startsWith("wrapped:")
                || "mix-preview".equals(context) || "explore".equals(context));
    }
    private static String normalizeForSearch(String value) {
        String plain = java.text.Normalizer.normalize(value == null ? "" : value, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}+", "");
        return plain.toLowerCase(Locale.ROOT).trim();
    }
    /** Busca en lo que hay en el teléfono (descargas, recientes, cola): funciona sin conexión. */
    private List<JSONObject> autoSearch(String query) {
        String needle = normalizeForSearch(query);
        java.util.LinkedHashMap<String, JSONObject> found = new java.util.LinkedHashMap<>();
        List<JSONObject> pool = new ArrayList<>(completedDownloads());
        pool.addAll(autoRecent());
        pool.addAll(queue);
        for (JSONObject track : pool) {
            String key = track.optString("key");
            if (key.isEmpty() || found.containsKey(key)) continue;
            String haystack = normalizeForSearch(track.optString("title") + " " + SongResolver.artist(track));
            JSONObject album = track.optJSONObject("album");
            if (album != null) haystack += " " + normalizeForSearch(album.optString("name"));
            if (needle.isEmpty() || haystack.contains(needle)) found.put(key, track);
            if (found.size() >= 100) break;
        }
        return new ArrayList<>(found.values());
    }
    private List<MediaItem> autoChildren(String parentId) {
        List<MediaItem> out = new ArrayList<>();
        if (AUTO_ROOT.equals(parentId)) {
            if (!queue.isEmpty()) out.add(autoNode(AUTO_QUEUE, "Cola actual"));
            if (!autoRecent().isEmpty()) out.add(autoNode(AUTO_RECENT, "Escuchado recientemente"));
            out.add(autoNode(AUTO_DOWNLOADS, "Descargas"));
            return out;
        }
        if (AUTO_RECENT.equals(parentId)) {
            for (JSONObject track : autoRecent()) out.add(autoTrackItem(track));
            return out;
        }
        if (AUTO_QUEUE.equals(parentId)) {
            for (JSONObject track : queue) out.add(autoTrackItem(track));
            return out;
        }
        if (AUTO_DOWNLOADS.equals(parentId)) {
            List<JSONObject> downloads = completedDownloads();
            if (downloads.size() > 1) out.add(autoShuffleItem(downloads.size()));
            for (JSONObject track : downloads) out.add(autoTrackItem(track));
        }
        return out;
    }
    @Nullable private JSONObject findTrackJson(String key) {
        for (JSONObject track : queue) if (key.equals(track.optString("key"))) return track;
        for (JSONObject track : autoRecent()) if (key.equals(track.optString("key"))) return track;
        JSONArray records = DownloadStore.list(this);
        for (int i = 0; i < records.length(); i++) {
            JSONObject record = records.optJSONObject(i);
            if (record == null) continue;
            JSONObject track = record.optJSONObject("track");
            if (track != null && key.equals(track.optString("key"))) return track;
        }
        return null;
    }
    @Nullable private MediaItem autoFindItem(String mediaId) {
        if (AUTO_ROOT.equals(mediaId)) return autoNode(AUTO_ROOT, "ONDA");
        if (AUTO_QUEUE.equals(mediaId)) return autoNode(AUTO_QUEUE, "Cola actual");
        if (AUTO_DOWNLOADS.equals(mediaId)) return autoNode(AUTO_DOWNLOADS, "Descargas");
        if (AUTO_RECENT.equals(mediaId)) return autoNode(AUTO_RECENT, "Escuchado recientemente");
        if (AUTO_SHUFFLE_DOWNLOADS.equals(mediaId)) return autoShuffleItem(completedDownloads().size());
        if (mediaId.startsWith(AUTO_TRACK_PREFIX)) {
            JSONObject track = findTrackJson(mediaId.substring(AUTO_TRACK_PREFIX.length()));
            if (track != null) return autoTrackItem(track);
        }
        return null;
    }
    /**
     * Lo que pide Android Auto: una canción (por mediaId), «Aleatorio: tus descargas» o una
     * búsqueda por voz («Ok Google, pon … en ONDA»). Sin consulta, suena lo descargado.
     */
    private List<MediaItem> resolveAutoItems(MediaItem requested) {
        String mediaId = requested == null ? "" : requested.mediaId;
        List<JSONObject> tracks = null;
        if (AUTO_SHUFFLE_DOWNLOADS.equals(mediaId)) {
            tracks = completedDownloads();
            Collections.shuffle(tracks);
        } else if (mediaId.isEmpty() && requested != null && requested.requestMetadata.searchQuery != null) {
            tracks = autoSearch(requested.requestMetadata.searchQuery);
            if (requested.requestMetadata.searchQuery.trim().isEmpty() || tracks.isEmpty()) {
                List<JSONObject> fallback = completedDownloads();
                if (fallback.isEmpty()) fallback = autoRecent();
                Collections.shuffle(fallback);
                if (tracks.isEmpty()) tracks = fallback;
            }
        }
        if (tracks == null) return Collections.singletonList(resolveAutoItem(requested));
        List<MediaItem> out = new ArrayList<>();
        for (JSONObject track : tracks) out.add(item(track));
        return out;
    }
    /** Carga en la cola de ONDA lo que Android Auto mandó a reproducir (si son canciones de ONDA). */
    private boolean queueFromCar(List<MediaItem> items, int startIndex, long startPositionMs) {
        if (items == null || items.isEmpty()) return false;
        JSONArray tracks = new JSONArray();
        for (MediaItem item : items) {
            Bundle extras = item.mediaMetadata.extras;
            String json = extras == null ? null : extras.getString("track");
            if (json == null) return false;
            try { tracks.put(new JSONObject(json)); } catch (Exception error) { return false; }
        }
        try {
            setQueue(tracks, Math.max(0, startIndex), Math.max(0, startPositionMs), false, "", "auto");
            return true;
        } catch (Exception error) {
            return false;
        }
    }
    /** Android Auto elige por mediaId: se reconstruye el MediaItem reproducible como hace la app. */
    private MediaItem resolveAutoItem(MediaItem requested) {
        String mediaId = requested == null ? "" : requested.mediaId;
        if (!mediaId.startsWith(AUTO_TRACK_PREFIX)) return requested;
        JSONObject track = findTrackJson(mediaId.substring(AUTO_TRACK_PREFIX.length()));
        return track == null ? requested : item(track);
    }
    private List<JSONObject> parseTracks(JSONArray tracks) throws Exception {
        List<JSONObject> result = new ArrayList<>();
        if (tracks.length() > 10_000) throw new IllegalArgumentException("La cola no puede superar 10.000 canciones.");
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject track = tracks.getJSONObject(i);
            if (track.optString("key").isEmpty() || track.optString("key").length() > 200 || track.optString("title").isEmpty()) throw new IllegalArgumentException("Canción inválida.");
            // El JSArray llega recién creado desde el puente: copiarlo (toString + parse) duplicaba
            // el trabajo en el hilo principal para listas de miles de canciones.
            result.add(track);
        }
        return result;
    }
    void setQueue(JSONArray tracks, int index, long position, boolean play, String backend, String context) throws Exception {
        List<JSONObject> next = parseTracks(tracks);
        if (next.isEmpty()) throw new IllegalArgumentException("La cola está vacía.");
        if (!play) clearLiviSpeechResume();
        invalidateSilentPlaybackRecovery();
        // Los archivos descargados no necesitan servidor ni conexión.
        if (!backend.isEmpty()) resolver.backend = SongResolver.validateBackend(backend);
        cancelCrossfade();
        if (!"mix-preview".equals(context)) { mixPreview = false; previewQueue = null; cancelPreviewRestore(); }
        mixCheckedIndex = -1;
        int safeIndex = Math.max(0, Math.min(index, next.size() - 1));
        SongResolver.prioritizePendingWarmup(next.get(safeIndex), resolver.backend);
        queue.clear(); queue.addAll(next);
        queueRevision++;
        contextId = context; lastRadioSeed = null; playbackError = null; retriedKey = null; labAlarmSkips = 0;
        applyQueueModes(player);
        String selectedKey = next.get(safeIndex).optString("key");
        startupAt = SystemClock.elapsedRealtime(); startupMs = -1;
        playerContext.metrics.begin(selectedKey);
        playerContext.preparedTransitionKey = selectedKey;
        player.setMediaItems(items(queue), safeIndex, Math.max(0, position));
        player.prepare();
        player.setPlayWhenReady(play);
        save(true);
    }
    void updateQueue(JSONArray tracks, int index, String context) throws Exception {
        List<JSONObject> next = parseTracks(tracks);
        if (next.isEmpty()) return;
        invalidateSilentPlaybackRecovery();
        cancelCrossfade();
        index = Math.max(0, Math.min(index, next.size() - 1));
        MediaItem current = player.getCurrentMediaItem();
        boolean same = current != null && current.mediaId.equals(next.get(index).optString("key"));
        boolean playing = player.getPlayWhenReady();
        boolean ended = player.getPlaybackState() == Player.STATE_ENDED && playing;
        long position = player.getCurrentPosition();
        queue.clear(); queue.addAll(next); queueRevision++; contextId = context; lastRadioSeed = null;
        applyQueueModes(player);
        List<MediaItem> desired = items(next);
        if (same) {
            // Mantener el elemento activo (y su buffer) al reordenar/insertar/quitar el resto.
            int active = player.getCurrentMediaItemIndex();
            if (active != 0) player.moveMediaItem(active, 0);
            if (player.getMediaItemCount() > 1) player.removeMediaItems(1, player.getMediaItemCount());
            if (index > 0) player.addMediaItems(0, desired.subList(0, index));
            if (index + 1 < desired.size()) player.addMediaItems(desired.subList(index + 1, desired.size()));
        } else {
            player.setMediaItems(desired, index, position);
            player.prepare(); player.setPlayWhenReady(playing);
        }
        if (same && ended && index + 1 < next.size()) {
            player.seekToDefaultPosition(index + 1);
            player.prepare();
            player.play();
        }
        save(true);
    }
    void control(String action, double value) { control(action, value, ""); }
    void control(String action, double value, String trackKey) {
        boolean outputStalledOnPlay = action.equals("play") && player != null && player.getPlayWhenReady() &&
                player.getPlaybackState() == Player.STATE_READY && !player.isPlaying() && liviSpeechActiveCount == 0 &&
                !crossfading && !mixing;
        String stalledTrackKey = outputStalledOnPlay ? currentTrackKey() : "";
        invalidateSilentPlaybackRecovery();
        if (action.equals("sleep") || action.equals("play") || action.equals("pause")) cancelSleepFade();
        if (!action.equals("crossfade") && !action.equals("volume") && !action.equals("sleep") && !action.equals("autoplay")
                && !action.equals("shuffle") && !action.equals("setLiked")) cancelCrossfade();
        switch (action) {
            case "play":
                playbackError = null;
                if (player.getPlaybackState() == Player.STATE_ENDED) player.seekToDefaultPosition(0);
                if (player.getPlaybackState() == Player.STATE_IDLE && player.getCurrentMediaItem() != null) {
                    // Reanudar un MediaItem ya preparado no vuelve a resolver ni abrir su fuente.
                    String key = player.getCurrentMediaItem().mediaId;
                    startupAt = SystemClock.elapsedRealtime(); startupMs = -1; playerContext.metrics.begin(key);
                }
                if (player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
                if (outputStalledOnPlay && !stalledTrackKey.isEmpty()) restartSilentReadyPlayback(stalledTrackKey);
                else player.play();
                break;
            case "pause": clearLiviSpeechResume(); player.pause(); break;
            case "next": if (player.hasNextMediaItem()) player.seekToNextMediaItem(); else maybeRadio(); break;
            case "previous":
                if (player.getCurrentPosition() > 3000 || !player.hasPreviousMediaItem()) player.seekTo(0);
                else player.seekToPreviousMediaItem();
                break;
            case "seek": player.seekTo(Math.max(0, (long) value)); break;
            case "volume": userVolume = (float) Math.max(0, Math.min(1, value)); applyVolumes(); break;
            case "shuffle": shuffleEnabled = value != 0; applyQueueModes(player); updateMediaButtonPreferences(); break;
            case "repeat": repeatMode = Math.max(0, Math.min(2, (int) value)); applyQueueModes(player); updateMediaButtonPreferences(); break;
            case "setLiked": setTrackLiked(trackKey, value != 0); break;
            case "sleep":
                if (value == SLEEP_END_OF_TRACK) cancelCrossfade();
                sleepAt = value == SLEEP_END_OF_TRACK ? SLEEP_END_OF_TRACK : (value > System.currentTimeMillis() ? (long) value : 0);
                applySleepPauseAtEnd();
                break;
            case "crossfade": crossfadeSec = (float) Math.max(0, Math.min(12, value)); if (crossfadeSec == 0) cancelCrossfade(); break;
            case "crossfadeCurve": crossfadeCurve = MixCurves.kind((int) value, 3); break;
            case "autoplay": autoplay = value != 0; break;
            case "retry":
                MediaItem item = player.getCurrentMediaItem();
                if (item != null) {
                    resolver.forget(item.mediaId, true);
                    startupAt = SystemClock.elapsedRealtime(); startupMs = -1; playerContext.metrics.begin(item.mediaId);
                }
                playbackError = null; retriedKey = null; player.prepare(); player.play(); break;
            case "clearQueue":
                // Se borraron (p. ej. de Descargas) todas las canciones que quedaban en la cola.
                clearLiviSpeechResume();
                player.pause();
                player.clearMediaItems();
                queue.clear(); queueRevision++;
                contextId = null; lastRadioSeed = null; playbackError = null; retriedKey = null;
                mixPreview = false; previewQueue = null; cancelPreviewRestore();
                save(true);
                break;
            default: throw new IllegalArgumentException("Control no válido.");
        }
        save(false);
    }
    JSONObject currentTrackCopy() {
        int index = player.getCurrentMediaItemIndex();
        if (index < 0 || index >= queue.size()) return null;
        try { return new JSONObject(queue.get(index).toString()); } catch (Exception ignored) { return null; }
    }
    void prefetch(JSONArray tracks, String backend) throws Exception { prefetch(tracks, backend, false); }
    void prefetch(JSONArray tracks, String backend, boolean visible) throws Exception {
        if (tracks.length() > 8) throw new IllegalArgumentException("Demasiadas precargas.");
        String origin = backend.isEmpty() ? resolver.backend : SongResolver.validateBackend(backend);
        java.util.List<JSONObject> batch = new java.util.ArrayList<>();
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject track = tracks.getJSONObject(i);
            if (track.toString().length() > 8000 || track.optString("key").isEmpty() || track.optString("title").isEmpty()) continue;
            if (DownloadStore.completedFile(this, track.optString("key")) != null) continue;
            if (visible) batch.add(new JSONObject(track.toString()));
            else SongResolver.prefetch(new JSONObject(track.toString()), origin);
        }
        // Filas visibles: solo se busca cuál es el video (ver SongResolver.prefetchVisible).
        if (!batch.isEmpty()) SongResolver.prefetchVisible(batch, origin);
    }
    /**
     * Solo la búsqueda/coincidencia (sin extraer ni tocar audio) para resultados más abajo en
     * la lista: es el paso lento y el que decide la canción correcta; queda guardado en
     * VideoMatchStore, así que al tocarla solo falta extraer el stream.
     */
    void prefetchMatches(JSONArray tracks, String backend) throws Exception {
        if (tracks.length() > 5) throw new IllegalArgumentException("Demasiadas precargas.");
        String origin = backend.isEmpty() ? resolver.backend : SongResolver.validateBackend(backend);
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject track = tracks.getJSONObject(i);
            if (track.toString().length() > 8000 || track.optString("key").isEmpty() || track.optString("title").isEmpty()) continue;
            if (DownloadStore.completedFile(this, track.optString("key")) != null) continue;
            SongResolver.prefetchMatch(new JSONObject(track.toString()), origin);
        }
    }
    /** Tras restaurar la sesión, el primer play no puede esperar: resuelve la actual y las vecinas. */
    private void warmRestored() {
        int index = player.getCurrentMediaItemIndex();
        if (index < 0 || index >= queue.size()) return;
        JSONObject track = queue.get(index);
        if (DownloadStore.completedFile(this, track.optString("key")) == null) {
            SongResolver.prefetch(track, resolver.backend);
            // La primera canción al abrir la app: también su principio a disco, para que el
            // primer play suene desde el teléfono en vez de esperar la conexión.
            AudioHeadPrefetch.upcoming(this, track, resolver.backend);
        }
        warmNext();
    }

    private android.net.ConnectivityManager.NetworkCallback networkCallback;
    /** Al pasar de Wi-Fi a datos (o al revés) los enlaces guardados se descartan: van atados a la red. */
    private void watchNetworkChanges() {
        try {
            android.net.ConnectivityManager manager = (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (manager == null) return;
            networkCallback = new android.net.ConnectivityManager.NetworkCallback() {
                private android.net.Network current;
                @Override public void onAvailable(@NonNull android.net.Network network) {
                    android.net.Network previous = current;
                    current = network;
                    if (previous != null && !previous.equals(network)) SongResolver.forgetAllSources();
                }
            };
            manager.registerDefaultNetworkCallback(networkCallback);
        } catch (RuntimeException ignored) { networkCallback = null; /* sin permiso: se queda el TTL normal */ }
    }
    /**
     * Cuántas de las siguientes canciones de la cola tienen su enlace preparado. Con la anterior
     * son 3 precargas: antes eran 4 siguientes (5 en total) y acercaban el bloqueo de YouTube.
     */
    static final int UPCOMING_LINKS = 2;
    private void warmNext() {
        int index = player.getCurrentMediaItemIndex();
        if (index < 0) return;
        // Retroceder tampoco debe esperar: precarga la pista anterior.
        if (index > 0) {
            JSONObject prev = queue.get(index - 1);
            if (DownloadStore.completedFile(this, prev.optString("key")) == null) SongResolver.prefetch(prev, resolver.backend);
        }
        // Las DOS siguientes que van a sonar de verdad (respeta repetir/aleatorio) consiguen su
        // enlace y bajan el principio del audio a disco, así el cambio no espera a la red. Con sus
        // enlaces guardados (~5 h) la música sigue unos minutos aunque YouTube bloquee la red.
        int step = index;
        for (int ahead = 0; ahead < UPCOMING_LINKS; ahead++) {
            step = ahead == 0 ? player.getNextMediaItemIndex()
                    : player.getCurrentTimeline().getNextWindowIndex(step, player.getRepeatMode(), player.getShuffleModeEnabled());
            if (step < 0 || step >= queue.size() || step == index) break;
            JSONObject track = queue.get(step);
            if (DownloadStore.completedFile(this, track.optString("key")) != null) continue;
            SongResolver.prefetch(track, resolver.backend);
            if (ahead < 2) AudioHeadPrefetch.upcoming(this, track, resolver.backend);
        }
    }
    JSObject playbackTiming() {
        MediaItem active = player.getCurrentMediaItem();
        JSObject result = playerContext.metrics.snapshot(active == null ? null : active.mediaId);
        result.put("startupCallbackMs", startupMs < 0 ? JSONObject.NULL : startupMs);
        return result;
    }
    long revision() { return queueRevision; }
    private void clearLiviSpeechResume() {
        resumeAfterLiviSpeech = false;
        liviSpeechResumeTrackKey = null;
        liviSpeechResumeToken++;
        if (liviSpeechActiveCount == 0) setLiviAudioFocusHandlingDisabled(false);
    }
    private void setLiviAudioFocusHandlingDisabled(boolean disabled) {
        if (player == null || liviAudioFocusHandlingDisabled == disabled) return;
        // Livi already ducks the media volume itself. Letting Media3 keep owning
        // focus here makes some Android TTS engines pause the music completely.
        player.setAudioAttributes(attributes, !disabled);
        liviAudioFocusHandlingDisabled = disabled;
    }
    private void scheduleLiviSpeechResume() {
        if (liviSpeechActiveCount > 0 || player == null) return;
        final ExoPlayer target = player;
        final String expectedTrackKey = liviSpeechResumeTrackKey;
        final int token = ++liviSpeechResumeToken;
        // Give the TTS engine a moment to release its transient focus before Media3 takes it back.
        handler.postDelayed(() -> {
            if (token != liviSpeechResumeToken || liviSpeechActiveCount > 0) return;
            if (target != player) {
                liviAudioFocusHandlingDisabled = false;
                clearLiviSpeechResume();
                return;
            }
            setLiviAudioFocusHandlingDisabled(false);
            if (!resumeAfterLiviSpeech) return; // The user paused while the voice was speaking.
            if (expectedTrackKey == null || expectedTrackKey.isEmpty() ||
                    !expectedTrackKey.equals(currentTrackKey()) || target.getCurrentMediaItem() == null ||
                    target.getPlaybackState() == Player.STATE_ENDED || sleepFading) {
                clearLiviSpeechResume();
                return;
            }
            if (!target.getPlayWhenReady()) {
                if (target.getPlaybackState() == Player.STATE_IDLE) target.prepare();
                target.play();
            }
            clearLiviSpeechResume();
        }, 200L);
    }
    void setLiviSpeechActive(boolean active) {
        handler.post(() -> {
            if (active) {
                if (liviSpeechActiveCount == 0) {
                    // Keep the music player's focus manager from pausing for a
                    // transient TTS focus request; Livi's normal volume duck stays active.
                    liviSpeechResumeToken++;
                    String trackKey = currentTrackKey();
                    if (!resumeAfterLiviSpeech && player != null && player.getPlayWhenReady() &&
                            player.getPlaybackState() != Player.STATE_ENDED && !trackKey.isEmpty()) {
                        resumeAfterLiviSpeech = true;
                        liviSpeechResumeTrackKey = trackKey;
                    }
                    setLiviAudioFocusHandlingDisabled(true);
                }
                liviSpeechActiveCount++;
                resetSilentReadyObservation();
                return;
            }
            liviSpeechActiveCount = Math.max(0, liviSpeechActiveCount - 1);
            if (liviSpeechActiveCount == 0) scheduleLiviSpeechResume();
        });
    }
    JSObject snapshot(boolean includeQueue) {
        JSObject state = new JSObject();
        if (includeQueue) state.put("queue", new JSONArray(queue));
        long duration = player.getDuration();
        state.put("queueIndex", Math.max(0, player.getCurrentMediaItemIndex()));
        state.put("paused", !player.getPlayWhenReady() || player.getPlaybackState() == Player.STATE_ENDED);
        state.put("playing", player.isPlaying());
        state.put("buffering", player.getPlaybackState() == Player.STATE_BUFFERING);
        state.put("positionMs", Math.max(0, player.getCurrentPosition()));
        state.put("durationMs", duration == C.TIME_UNSET ? 0 : Math.max(0, duration));
        state.put("volume", userVolume); state.put("repeatMode", repeatMode);
        state.put("shuffleEnabled", player.getShuffleModeEnabled()); state.put("liked", isTrackLiked(currentTrackKey()));
        state.put("shuffleSeq", notificationShuffleSeq);
        state.put("sleepAt", sleepAt != 0 ? sleepAt : JSONObject.NULL);
        state.put("crossfadeSec", crossfadeSec); state.put("crossfading", crossfading);
        state.put("mixing", mixArmed || mixing);
        // «Transición en directo»: suenan las dos y cuál es la que entra.
        state.put("mixLive", mixing);
        state.put("mixIncomingIndex", mixing ? mixTo : -1);
        state.put("spatial8dEnabled", spatial8dEnabled);
        state.put("spatial8dDepth", (double) spatial8dDepth);
        state.put("spatial8dCycle", (double) spatial8dCycle);
        state.put("spatial8dRoom", (double) spatial8dRoom);
        state.put("playbackSpeed", playbackSpeed); state.put("pitchSemitones", pitchSemitones);
        state.put("error", playbackError == null ? JSONObject.NULL : playbackError);
        state.put("errorCode", playbackError == null || playbackErrorCode == null ? JSONObject.NULL : playbackErrorCode);
        state.put("notice", skipNotice == null ? JSONObject.NULL : skipNotice); state.put("noticeAt", skipNoticeAt);
        state.put("contextId", contextId == null ? JSONObject.NULL : contextId);
        return state;
    }
    void startJamHost(String code, String token, String backend) throws IOException {
        String normalizedCode = code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
        if (!normalizedCode.matches("[A-Z0-9]{4,12}") || token == null || !token.matches("[A-Za-z0-9_-]{24,128}")) {
            throw new IOException("Sesión Jam inválida.");
        }
        String normalizedBackend = SongResolver.validateBackend(backend == null ? "" : backend.trim());
        jamGuestCode = null; jamGuestToken = null; jamGuestBackend = null; jamGuestName = null;
        jamHostCode = normalizedCode;
        jamHostToken = token;
        jamHostBackend = normalizedBackend;
        scheduleJamHeartbeat();
    }
    void stopJamHost(String code, String token) {
        if (code == null || token == null || !code.equals(jamHostCode) || !token.equals(jamHostToken)) return;
        clearJamHost(code, token);
    }
    void startJamGuest(String code, String token, String backend, String name) throws IOException {
        String normalizedCode = code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
        if (!normalizedCode.matches("[A-Z0-9]{4,12}") || token == null || !token.matches("[A-Za-z0-9_-]{24,128}")) {
            throw new IOException("Sesión Jam inválida.");
        }
        String normalizedBackend = SongResolver.validateBackend(backend == null ? "" : backend.trim());
        String normalizedName = name == null ? "" : name.trim();
        jamHostCode = null; jamHostToken = null; jamHostBackend = null;
        jamGuestCode = normalizedCode;
        jamGuestToken = token;
        jamGuestBackend = normalizedBackend;
        jamGuestName = normalizedName.isEmpty() ? "Invitado" : normalizedName.substring(0, Math.min(40, normalizedName.length()));
        scheduleJamHeartbeat();
    }
    void stopJamGuest(String code, String token) {
        if (code == null || token == null || !code.equals(jamGuestCode) || !token.equals(jamGuestToken)) return;
        clearJamGuest(code, token);
    }
    void setJamHostUiVisible(boolean visible) {
        jamHostUiVisible = visible;
        scheduleJamHeartbeat();
    }
    private boolean hasJamSession() {
        return (jamHostCode != null && jamHostToken != null && jamHostBackend != null)
                || (jamGuestCode != null && jamGuestToken != null && jamGuestBackend != null);
    }
    private void scheduleJamHeartbeat() {
        boolean jamActive = hasJamSession();
        // Keep the MediaSessionService foreground and its media notification alive while a
        // Jam is paused/backgrounded, instead of letting Media3 demote it after 10 minutes.
        setForegroundServiceTimeoutMs(jamActive ? JAM_FOREGROUND_TIMEOUT_MS : DEFAULT_FOREGROUND_TIMEOUT_MS);
        updateJamWakeLock(jamActive && !jamHostUiVisible);
        if (session != null) triggerNotificationUpdate();
        handler.removeCallbacks(jamHeartbeatTick);
        if (!jamHostUiVisible && jamActive) handler.post(jamHeartbeatTick);
    }
    @android.annotation.SuppressLint("WakelockTimeout") // El límite de 6 h actúa como salvaguarda; se libera antes de forma explícita.
    private void updateJamWakeLock(boolean needed) {
        if (needed) {
            if (jamWakeLock == null) {
                PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
                if (power == null) return;
                jamWakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "onda:jam");
                jamWakeLock.setReferenceCounted(false);
            }
            if (!jamWakeLock.isHeld()) jamWakeLock.acquire(JAM_FOREGROUND_TIMEOUT_MS);
            if (jamWifiLock == null) {
                android.net.wifi.WifiManager wifi = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                if (wifi != null) {
                    jamWifiLock = wifi.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "onda:jam");
                    jamWifiLock.setReferenceCounted(false);
                }
            }
            if (jamWifiLock != null && !jamWifiLock.isHeld()) jamWifiLock.acquire();
        } else {
            if (jamWakeLock != null && jamWakeLock.isHeld()) jamWakeLock.release();
            if (jamWifiLock != null && jamWifiLock.isHeld()) jamWifiLock.release();
        }
    }
    private boolean isCurrentJamHost(String code, String token) {
        return code != null && token != null && code.equals(jamHostCode) && token.equals(jamHostToken);
    }
    private boolean isCurrentJamGuest(String code, String token) {
        return code != null && token != null && code.equals(jamGuestCode) && token.equals(jamGuestToken);
    }
    private void clearJamHost(String expectedCode, String expectedToken) {
        if (!isCurrentJamHost(expectedCode, expectedToken)) return;
        jamHostCode = null;
        jamHostToken = null;
        jamHostBackend = null;
        scheduleJamHeartbeat();
    }
    private void clearJamGuest(String expectedCode, String expectedToken) {
        if (!isCurrentJamGuest(expectedCode, expectedToken)) return;
        jamGuestCode = null;
        jamGuestToken = null;
        jamGuestBackend = null;
        jamGuestName = null;
        setJamNudge(1.0);
        jamClock.reset();
        scheduleJamHeartbeat();
    }
    JSONObject jamHeartbeatPayload(String code, String token) throws JSONException {
        int currentIndex = player == null ? 0 : Math.max(0, player.getCurrentMediaItemIndex());
        if (!queue.isEmpty()) currentIndex = Math.min(currentIndex, queue.size() - 1);
        else currentIndex = 0;
        int start = Math.max(0, currentIndex - 10);
        JSONArray currentQueue = new JSONArray();
        for (int i = start; i < Math.min(queue.size(), start + 60); i++) {
            currentQueue.put(new JSONObject(queue.get(i).toString()));
        }
        JSONObject track = queue.isEmpty() ? null : new JSONObject(queue.get(currentIndex).toString());
        boolean paused = player == null || !player.getPlayWhenReady() || player.getPlaybackState() == Player.STATE_ENDED;
        long positionMs = player == null ? 0 : Math.max(0, player.getCurrentPosition());
        return new JSONObject()
                .put("action", "heartbeat")
                .put("code", code)
                .put("hostToken", token)
                .put("track", track == null ? JSONObject.NULL : track)
                .put("positionMs", positionMs)
                .put("positionAt", jamClock.ready() ? System.currentTimeMillis() + jamClock.offset() : 0)
                .put("paused", paused)
                .put("queue", currentQueue)
                .put("queueIndex", Math.min(10, currentIndex));
    }
    private void sendJamHeartbeat() {
        if (jamHostCode == null || jamHostToken == null || jamHostBackend == null || jamHostUiVisible || jamHeartbeatInFlight) return;
        final String code = jamHostCode;
        final String token = jamHostToken;
        final String backend = jamHostBackend;
        final String payload;
        try { payload = jamHeartbeatPayload(code, token).toString(); }
        catch (JSONException error) { return; }
        jamHeartbeatInFlight = true;
        try {
            jamExecutor.execute(() -> {
                int status = postJamHeartbeat(backend, payload, jamClock);
                handler.post(() -> {
                    jamHeartbeatInFlight = false;
                    if (status == 404) clearJamHost(code, token);
                });
            });
        } catch (RejectedExecutionException ignored) {
            jamHeartbeatInFlight = false;
        }
    }
    private void sendJamGuestTouch() {
        if (jamGuestCode == null || jamGuestToken == null || jamGuestBackend == null || jamHostUiVisible || jamHeartbeatInFlight) return;
        final String code = jamGuestCode;
        final String token = jamGuestToken;
        final String backend = jamGuestBackend;
        final String payload;
        try {
            payload = new JSONObject().put("action", "touch").put("code", code).put("guestToken", token).toString();
        } catch (JSONException error) {
            return;
        }
        jamHeartbeatInFlight = true;
        try {
            jamExecutor.execute(() -> {
                JSONObject response = postJamGuestTouch(backend, payload, jamClock);
                handler.post(() -> {
                    jamHeartbeatInFlight = false;
                    if (!isCurrentJamGuest(code, token) || jamHostUiVisible || response == null) return;
                    if (!response.optBoolean("ok")) {
                        String reason = response.optString("reason");
                        // El servidor olvida al invitado tras ~30 s sin sondeo (reposo del
                        // teléfono, red caída). Reunirse nativamente con el código guardado
                        // en lugar de abandonar el Jam en segundo plano.
                        if ("unknown_guest".equals(reason)) { rejoinJamGuest(code); return; }
                        if ("not_found".equals(reason) || "ended".equals(reason)) clearJamGuest(code, token);
                        return;
                    }
                    JSONObject state = response.optJSONObject("state");
                    if (state == null) return;
                    try { applyJamGuestState(state, code, backend); }
                    catch (Exception ignored) { /* se corrige en el siguiente heartbeat */ }
                });
            });
        } catch (RejectedExecutionException ignored) {
            jamHeartbeatInFlight = false;
        }
    }
    /** Vuelve a entrar a la sala con el código guardado cuando el servidor olvidó el token del invitado. */
    private void rejoinJamGuest(String expectedCode) {
        final String backend = jamGuestBackend;
        final String name = jamGuestName;
        final String oldToken = jamGuestToken;
        if (!expectedCode.equals(jamGuestCode) || backend == null || name == null || oldToken == null) return;
        final String payload;
        try {
            payload = new JSONObject().put("action", "join").put("code", expectedCode).put("name", name).toString();
        } catch (JSONException error) {
            return;
        }
        jamHeartbeatInFlight = true;
        try {
            jamExecutor.execute(() -> {
                JSONObject response = postJamGuestTouch(backend, payload, jamClock);
                handler.post(() -> {
                    jamHeartbeatInFlight = false;
                    if (!expectedCode.equals(jamGuestCode) || !backend.equals(jamGuestBackend) || jamHostUiVisible) return;
                    if (response == null) return; // fallo transitorio: el siguiente sondeo lo reintenta
                    if (!response.optBoolean("ok")) {
                        String reason = response.optString("reason");
                        if ("not_found".equals(reason) || "ended".equals(reason)) clearJamGuest(expectedCode, oldToken);
                        return;
                    }
                    String newToken = response.optString("guestToken", "");
                    if (newToken.isEmpty()) return;
                    jamGuestToken = newToken;
                    JSONObject state = response.optJSONObject("state");
                    if (state != null) {
                        try { applyJamGuestState(state, expectedCode, backend); }
                        catch (Exception ignored) { /* se corrige en el siguiente heartbeat */ }
                    }
                });
            });
        } catch (RejectedExecutionException ignored) {
            jamHeartbeatInFlight = false;
        }
    }
    private static JSONObject postJamGuestTouch(String backend, String payload, JamSync.Clock clock) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(backend + "/api/jam").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(5_000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("User-Agent", "ONDA-Android");
            connection.setRequestProperty("X-Onda-Native", "1");
            connection.setRequestProperty("Origin", "https://onda.local");
            byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
            long sentAt = System.currentTimeMillis();
            try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            int status = connection.getResponseCode();
            long receivedAt = System.currentTimeMillis();
            InputStream response = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String responseText = readJamResponse(response);
            if (responseText.isEmpty()) return null;
            JSONObject body = new JSONObject(responseText);
            clock.add(sentAt, receivedAt, body.optLong("serverTime", 0));
            return body;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
    private void applyJamGuestState(JSONObject state, String code, String backend) throws Exception {
        JSONObject track = state.optJSONObject("track");
        if (track == null || track.optString("key").isEmpty()) return;
        String trackKey = track.optString("key");
        JSONArray tracks = state.optJSONArray("queue");
        if (tracks == null) tracks = new JSONArray();
        int index = Math.max(0, Math.min(state.optInt("queueIndex", 0), Math.max(0, tracks.length() - 1)));
        if (tracks.length() == 0) {
            tracks.put(new JSONObject(track.toString()));
            index = 0;
        } else if (!trackKey.equals(tracks.optJSONObject(index) == null ? "" : tracks.optJSONObject(index).optString("key"))) {
            int found = -1;
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject queued = tracks.optJSONObject(i);
                if (queued != null && trackKey.equals(queued.optString("key"))) { found = i; break; }
            }
            if (found >= 0) index = found;
            else if (tracks.length() < 60) { tracks.put(new JSONObject(track.toString())); index = tracks.length() - 1; }
            else tracks.put(index, new JSONObject(track.toString()));
        }
        boolean paused = state.optBoolean("paused", true);
        long serverNow = System.currentTimeMillis() + jamClock.offset();
        long positionAt = state.optLong("positionAt", state.optLong("beatAt", serverNow));
        long duration = track.optLong("durationMs", 0);
        long position = JamSync.targetPosition(state.optLong("positionMs", 0), positionAt, paused, serverNow, jamLatencyMs, duration);
        MediaItem current = player.getCurrentMediaItem();
        long now = SystemClock.elapsedRealtime();
        if (current == null || !trackKey.equals(current.mediaId)) {
            // Compensa lo que tarda en cargar: arrancar ya adelantado evita un salto después.
            setJamNudge(1.0);
            setQueue(tracks, index, position + (paused ? 0 : JAM_LOAD_LEAD_MS), !paused, backend, "jam:" + code);
            jamSeekTrackKey = trackKey;
            jamLastSeekAt = now;
            return;
        }
        boolean queueMatches = tracks.length() == queue.size();
        if (queueMatches) {
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject incoming = tracks.optJSONObject(i);
                if (incoming == null || !incoming.optString("key").equals(queue.get(i).optString("key"))) {
                    queueMatches = false;
                    break;
                }
            }
        }
        if (!queueMatches || player.getCurrentMediaItemIndex() != index) updateQueue(tracks, index, "jam:" + code);
        if (!trackKey.equals(jamSeekTrackKey)) { jamSeekTrackKey = trackKey; jamLastSeekAt = 0; }
        // Mientras carga, la posición no avanza: corregir ahí causaba un bucle de recargas.
        double plan = JamSync.plan(player.getCurrentPosition(), position, player.getPlaybackState() == Player.STATE_READY, paused, jamLastSeekAt, now);
        if (plan == JamSync.SEEK) {
            setJamNudge(1.0);
            player.seekTo(position + JAM_SEEK_LEAD_MS);
            jamLastSeekAt = now;
        } else {
            setJamNudge(plan);
        }
        if (paused) player.pause();
        else if (!player.getPlayWhenReady() || player.getPlaybackState() == Player.STATE_ENDED) player.play();
    }
    private String jamSeekTrackKey = "";
    private long jamLastSeekAt;
    private static final long JAM_LOAD_LEAD_MS = 600L, JAM_SEEK_LEAD_MS = 250L;

    private static int postJamHeartbeat(String backend, String payload, JamSync.Clock clock) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(backend + "/api/jam").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(5_000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("User-Agent", "ONDA-Android");
            connection.setRequestProperty("X-Onda-Native", "1");
            connection.setRequestProperty("Origin", "https://onda.local");
            byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
            long sentAt = System.currentTimeMillis();
            try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            int status = connection.getResponseCode();
            long receivedAt = System.currentTimeMillis();
            InputStream response = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String responseText = readJamResponse(response);
            if (status >= 200 && status < 300) {
                try {
                    JSONObject body = new JSONObject(responseText);
                    clock.add(sentAt, receivedAt, body.optLong("serverTime", 0));
                    return body.optBoolean("ok") ? status : -1;
                }
                catch (JSONException ignored) { return -1; }
            }
            if ((status == 404 || status == 410) && isJamSessionUnavailable(responseText)) return 404;
            return -1;
        } catch (Exception ignored) {
            return -1;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
    private static String readJamResponse(InputStream input) {
        if (input == null) return "";
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count, total = 0;
            while ((count = stream.read(buffer)) != -1 && total < 256 * 1024) {
                int write = Math.min(count, 256 * 1024 - total);
                output.write(buffer, 0, write);
                total += write;
            }
            return output.toString(StandardCharsets.UTF_8.name());
        } catch (IOException ignored) {
            return "";
        }
    }
    private static boolean isJamSessionUnavailable(String response) {
        try {
            JSONObject body = new JSONObject(response);
            String reason = body.optString("reason");
            return !body.optBoolean("ok", true) && ("not_found".equals(reason) || "host_changed".equals(reason) || "ended".equals(reason));
        } catch (JSONException ignored) {
            return false;
        }
    }
    /* ------------------------- Efecto 8D ------------------------- */

    void setSpatial8D(boolean enabledValue, double depthValue, double cycleSecondsValue, double roominessValue) {
        setSpatial8D(enabledValue, depthValue, cycleSecondsValue, roominessValue, false);
    }

    void setSpatial8D(boolean enabledValue, double depthValue, double cycleSecondsValue, double roominessValue, boolean realismValue) {
        spatial8dEnabled = enabledValue;
        spatial8dRealism = realismValue;
        spatial8dDepth = (float) Math.max(0, Math.min(1, depthValue));
        spatial8dCycle = (float) Math.max(Spatial8dAudioProcessor.MIN_CYCLE_SECONDS, Math.min(Spatial8dAudioProcessor.MAX_CYCLE_SECONDS, cycleSecondsValue));
        spatial8dRoom = (float) Math.max(0, Math.min(1, roominessValue));
        applySpatial8DAudio();
        if (prefs != null) {
            prefs.edit().putBoolean("spatial8d", spatial8dEnabled)
                    .putFloat("spatial8dDepth", spatial8dDepth)
                    .putFloat("spatial8dCycle", spatial8dCycle)
                    .putFloat("spatial8dRoom", spatial8dRoom)
                    .putBoolean("spatial8dRealism", spatial8dRealism).apply();
        }
    }

    void setToneShaping(double bassDb, double presenceDb, double width, double balance, boolean leveler) {
        setToneShaping(bassDb, presenceDb, width, balance, leveler, toneTrebleDb, toneVocalCut);
    }

    void setToneShaping(double bassDb, double presenceDb, double width, double balance, boolean leveler, double trebleDb, double vocalCut) {
        toneTrebleDb = (float) Math.max(0, Math.min(ToneShapingAudioProcessor.MAX_TREBLE_DB, Double.isFinite(trebleDb) ? trebleDb : 0));
        toneVocalCut = (float) Math.max(0, Math.min(1, Double.isFinite(vocalCut) ? vocalCut : 0));
        toneBassDb = (float) Math.max(0, Math.min(ToneShapingAudioProcessor.MAX_BASS_DB, Double.isFinite(bassDb) ? bassDb : 0));
        tonePresenceDb = (float) Math.max(0, Math.min(ToneShapingAudioProcessor.MAX_PRESENCE_DB, Double.isFinite(presenceDb) ? presenceDb : 0));
        toneWidth = (float) Math.max(0, Math.min(ToneShapingAudioProcessor.MAX_WIDTH, Double.isFinite(width) ? width : 1));
        toneBalance = (float) Math.max(-1, Math.min(1, Double.isFinite(balance) ? balance : 0));
        toneLeveler = leveler;
        toneDeckA.update(toneBassDb, tonePresenceDb, toneWidth, toneBalance, toneLeveler, toneTrebleDb, toneVocalCut);
        toneDeckB.update(toneBassDb, tonePresenceDb, toneWidth, toneBalance, toneLeveler, toneTrebleDb, toneVocalCut);
        if (prefs != null) {
            prefs.edit().putFloat("toneBassDb", toneBassDb).putFloat("tonePresenceDb", tonePresenceDb)
                    .putFloat("toneWidth", toneWidth).putFloat("toneBalance", toneBalance)
                    .putBoolean("toneLeveler", toneLeveler)
                    .putFloat("toneTrebleDb", toneTrebleDb).putFloat("toneVocalCut", toneVocalCut).apply();
        }
    }

    /** El paneo/ambiente 8D y el Reverb principal se procesan en secuencia y pueden combinarse. */
    void setSpatial8DMode(int mode) {
        spatial8dMode = mode == Spatial8dAudioProcessor.MODE_PENDULUM ? mode : Spatial8dAudioProcessor.MODE_ORBIT;
        applySpatial8DAudio();
        if (prefs != null) prefs.edit().putInt("spatial8dMode", spatial8dMode).apply();
    }

    private void applySpatial8DAudio() {
        spatialDeckA.setMode(spatial8dMode);
        spatialDeckB.setMode(spatial8dMode);
        spatialDeckA.update(spatial8dEnabled, spatial8dDepth, spatial8dCycle, spatial8dRoom, spatial8dRealism);
        spatialDeckB.update(spatial8dEnabled, spatial8dDepth, spatial8dCycle, spatial8dRoom, spatial8dRealism);
    }

    void setReverb(int type, double amount) {
        setReverb(type, amount, reverbDecay, reverbPreDelayMs, reverbBrightness);
    }

    void setReverb(int type, double amount, double decayValue, double preDelayMsValue, double brightnessValue) {
        reverbType = Math.max(ReverbAudioProcessor.OFF, Math.min(ReverbAudioProcessor.MAX_TYPE, type));
        reverbAmount = (float) Math.max(0, Math.min(1, Double.isFinite(amount) ? amount : 0.45));
        reverbDecay = (float) Math.max(0, Math.min(1, Double.isFinite(decayValue) ? decayValue : 0.5));
        reverbPreDelayMs = (float) Math.max(0, Math.min(100, Double.isFinite(preDelayMsValue) ? preDelayMsValue : 0));
        reverbBrightness = (float) Math.max(0, Math.min(1, Double.isFinite(brightnessValue) ? brightnessValue : 0.5));
        reverbDeckA.update(reverbType, reverbAmount, reverbDecay, reverbPreDelayMs, reverbBrightness);
        reverbDeckB.update(reverbType, reverbAmount, reverbDecay, reverbPreDelayMs, reverbBrightness);
        applySpatial8DAudio();
        if (prefs != null) prefs.edit().putInt("reverbType", reverbType)
                .putFloat("reverbAmount", reverbAmount).putFloat("reverbDecay", reverbDecay)
                .putFloat("reverbPreDelayMs", reverbPreDelayMs).putFloat("reverbBrightness", reverbBrightness)
                .putBoolean("spatial8dRealism", spatial8dRealism).apply();
    }

    void setCreativeFx(int type, double amount) {
        creativeFxType = Math.max(CreativeFxAudioProcessor.OFF, Math.min(CreativeFxAudioProcessor.MAX_TYPE, type));
        creativeFxAmount = (float) Math.max(0, Math.min(1, amount));
        creativeFxDeckA.update(creativeFxType, creativeFxAmount);
        creativeFxDeckB.update(creativeFxType, creativeFxAmount);
        if (prefs != null) prefs.edit().putInt("creativeFxType", creativeFxType).putFloat("creativeFxAmount", creativeFxAmount).apply();
    }

    /* --------------------------- Mezclador DJ --------------------------- */

    /**
     * Arma una sesión de mezcla: arma la cola [A, B], coloca A unos segundos antes del punto
     * de salida y, al llegar, dispara el fundido con las curvas elegidas. Al terminar, B sigue
     * sonando como canción actual (misma promoción de barajas del fundido automático).
     */
    void startMix(JSONObject a, JSONObject b, JSONObject cfg) throws Exception {
        if (mixing) throw new IllegalStateException("Ya hay una mezcla en curso.");
        cancelPreviewRestore();
        boolean preview = cfg.optBoolean("preview", true);
        if (preview && previewQueue == null && !queue.isEmpty()) {
            // Guarda lo que sonaba: al terminar la vista previa vuelve, en pausa, al mismo punto.
            previewQueue = new JSONArray();
            for (JSONObject track : queue) previewQueue.put(track);
            previewIndex = player.getCurrentMediaItemIndex();
            previewPositionMs = Math.max(0, player.getCurrentPosition());
            previewContext = contextId;
            previewBackend = resolver.backend;
        }
        long outPoint = Math.max(1000, Math.round(cfg.optDouble("outPointMs", 0)));
        long preRoll = Math.max(2000, Math.min(cfg.optLong("preRollMs", 6000), outPoint));
        JSONArray tracks = new JSONArray().put(a).put(b);
        String backend = cfg.optString("backend", "");
        mixArmed = false; mixing = false;
        setQueue(tracks, 0, Math.max(0, outPoint - preRoll), true, backend, preview ? "mix-preview" : "mix");
        TransitionProgram program = TransitionProgram.fromJson(cfg.optJSONObject("program"));
        double bpmA = cfg.optDouble("bpmA", 120);
        long duration = cfg.has("durationMs") ? Math.max(500, Math.round(cfg.optDouble("durationMs", 4000)))
                : TransitionProgram.durationMs(program.bars, bpmA);
        // Velocidad de cada canción entera en el Mix (la hoja «Cambiar velocidad» la escucha así).
        double songA = TransitionProgram.songSpeed(cfg.optDouble("songSpeedPctA", 0));
        currentSongSpeed = -1; // fuerza aplicarla aunque coincida
        applySongSpeed(songA);
        armMix(0, 1, outPoint, Math.max(0, Math.round(cfg.optDouble("inPointMsB", 0))), duration,
                Math.max(0.5, Math.min(2.0, cfg.optDouble("speedB", 1.0))), program, bpmA * songA);
        mixSongSpeedAfter = TransitionProgram.songSpeed(cfg.optDouble("songSpeedPctB", 0));
        mixPreview = preview;
        mixCheckedIndex = 0;
        mixCheckedKey = a.optString("key");
    }

    /**
     * El editor cambió la transición mientras se escucha: las capas nuevas suenan desde el
     * siguiente latido, sin reiniciar la vista previa. La posición y el bucle siguen como estaban.
     */
    void updateMixPreview(JSONObject programJson, long durationMs) {
        if (!mixPreview || (!mixArmed && !mixing)) return;
        TransitionProgram program = TransitionProgram.fromJson(programJson);
        if (mixing && durationMs > 0) {
            // Conserva el punto de la transición en que vamos al cambiar su duración.
            long position = player.getCurrentPosition();
            double p = MixCurves.mediaProgress(mixFadeStartPositionMs, position, mixFadeDurationMediaMs);
            mixFadeDurationMediaMs = Math.max(500, durationMs);
            mixFadeStartPositionMs = position - Math.round(p * mixFadeDurationMediaMs);
        }
        if (durationMs > 0) mixDurationMs = Math.max(500, durationMs);
        mixProgram = program;
        applyMixLanes(mixing ? MixCurves.mediaProgress(mixFadeStartPositionMs, player.getCurrentPosition(), mixFadeDurationMediaMs) : 0, mixing);
    }

    /** Detiene la vista previa del editor y devuelve la cola anterior. */
    void stopMixPreview() {
        if (!mixPreview && previewQueue == null) return;
        if (mixArmed || mixing) cancelCrossfade();
        restorePreviewQueue();
    }

    private void armMix(int from, int to, long outMs, long inMs, long durationMs, double speedB, TransitionProgram program, double bpmA) {
        mixFrom = from; mixTo = to;
        mixOutPointMs = outMs;
        mixInPointMsB = Math.max(0, inMs);
        mixDurationMs = Math.max(500, durationMs);
        mixSpeedB = speedB;
        mixProgram = program;
        mixBpmA = bpmA > 0 ? bpmA : 120;
        mixArmed = true; mixing = false; mixPreloaded = false; mixSynced = false;
        playerContext.transitionFx.neutral();
        applyMixLanes(0, false);
    }

    /* ======================= Mix de playlist (automático) ======================= */

    /** Modo YouTube: solo con él encendido el autoplay mezcla radio de YouTube. */
    private volatile boolean youtubeRadio;
    void setYouTubeMode(boolean enabled) {
        youtubeRadio = enabled;
        prefs.edit().putBoolean("youtubeMode", enabled).apply();
    }

    /** Ocultas por playlist y pospuestas (snooze), como en Spotify. */
    private JSONObject listeningControls = new JSONObject();
    void setListeningControls(JSONObject controls) {
        listeningControls = controls == null ? new JSONObject() : controls;
        prefs.edit().putString("listeningControls", listeningControls.toString()).apply();
    }

    /** ¿Hay que saltar esta canción? Oculta en la playlist que suena, o pospuesta. */
    private boolean isExplicitInQueue(String key) {
        for (JSONObject track : queue) if (key.equals(track.optString("key"))) return track.optBoolean("explicit", false);
        return false;
    }

    /** ¿Hay que saltar esta canción? Explícita con el filtro activo, oculta en la playlist que suena, o pospuesta. */
    static boolean shouldSkipTrack(JSONObject controls, String contextId, String key, boolean explicit, long nowMs) {
        if (controls == null || key == null || key.isEmpty()) return false;
        if (explicit && controls.has("allowExplicit") && !controls.optBoolean("allowExplicit", true)) return true;
        JSONObject snoozed = controls.optJSONObject("snoozed");
        JSONObject entry = snoozed == null ? null : snoozed.optJSONObject(key);
        if (entry != null && entry.optLong("until", 0) > nowMs) return true;
        JSONObject hidden = controls.optJSONObject("hidden");
        JSONArray keys = hidden == null || contextId == null ? null : hidden.optJSONArray(contextId);
        if (keys == null) return false;
        for (int i = 0; i < keys.length(); i++) if (key.equals(keys.optString(i))) return true;
        return false;
    }

    void setMixConfig(JSONObject config) {
        mixConfig = config == null ? new JSONObject() : config;
        prefs.edit().putString("mixConfig", mixConfig.toString()).apply();
        mixCheckedIndex = -1; // reevalúa la transición de la pista actual con la nueva configuración
        if (!mixPreview && !mixArmed && !mixing && player != null) applySongSpeed(songSpeedFor(contextId, currentTrackKey()));
    }

    /** Velocidad elegida para la canción en el Mix de la playlist (1 = la original). */
    double songSpeedFor(String playlistId, String key) {
        JSONObject playlist = mixPlaylist(playlistId);
        JSONObject speeds = playlist == null ? null : playlist.optJSONObject("speeds");
        if (speeds == null || key == null || key.isEmpty()) return 1.0;
        return TransitionProgram.songSpeed(speeds.optDouble(key, 0));
    }

    /** Cambia la velocidad de la canción actual (sin tocar la global) si es distinta. */
    private void applySongSpeed(double speed) {
        double next = speed > 0 ? speed : 1.0;
        if (Math.abs(next - currentSongSpeed) < 1e-6) return;
        currentSongSpeed = next;
        if (player != null) player.setPlaybackParameters(tuningFor(playerContext, deckSpeed()));
    }

    /** Velocidad real del deck principal: la global por la de la canción en el Mix. */
    private double deckSpeed() { return playbackSpeed * currentSongSpeed * jamNudge; }

    /* Jam: el invitado acelera o frena un poco (hasta un 4 %) para alcanzar al anfitrión sin saltos. */
    private double jamNudge = 1.0;
    private int jamLatencyMs;
    private final JamSync.Clock jamClock = new JamSync.Clock();
    void setJamNudge(double rate) {
        double next = Double.isFinite(rate) ? Math.max(1 - JamSync.NUDGE_MAX, Math.min(1 + JamSync.NUDGE_MAX, rate)) : 1.0;
        if (Math.abs(next - jamNudge) < 0.0005) return;
        jamNudge = next;
        if (player != null) player.setPlaybackParameters(tuningFor(playerContext, deckSpeed()));
    }
    void setJamLatency(int latencyMs) { jamLatencyMs = JamSync.clampLatency(latencyMs); }

    private JSONObject mixPlaylist(String playlistId) {
        // Sesiones de DJ Livi: con «Mezcla DJ» encendida se enlazan a tempo como un set.
        if (playlistId != null && playlistId.startsWith("djlivi:")) {
            JSONObject dj = mixConfig.optJSONObject("dj");
            return dj == null || dj.optBoolean("enabled", true) ? (dj == null ? new JSONObject() : dj) : null;
        }
        JSONObject playlists = mixConfig.optJSONObject("playlists");
        JSONObject playlist = playlists == null || playlistId == null ? null : playlists.optJSONObject(playlistId);
        return playlist != null && playlist.optBoolean("enabled") ? playlist : null;
    }

    static String transitionPairKey(String fromKey, String toKey) { return fromKey + ">" + toKey; }

    /** Arma la transición de la pista actual a la siguiente si la playlist tiene Mix. */
    private void maybeArmPlaylistTransition() {
        if (mixPreview || repeatMode == 2 || queue.size() < 2) return;
        JSONObject playlist = mixPlaylist(contextId);
        if (playlist == null) return;
        int index = player.getCurrentMediaItemIndex();
        int next = index + 1 < queue.size() ? index + 1 : repeatMode == 1 ? 0 : -1;
        if (next < 0 || index < 0 || index >= queue.size()) return;
        JSONObject a = queue.get(index), b = queue.get(next);
        String keyA = a.optString("key"), keyB = b.optString("key");
        if (index == mixCheckedIndex && keyA.equals(mixCheckedKey)) return;
        long trackDuration = player.getDuration();
        if (trackDuration == C.TIME_UNSET || trackDuration < 30_000) return;
        JSONObject analysisA = TrackAnalyzer.cached(this, keyA, "end");
        JSONObject analysisB = TrackAnalyzer.cached(this, keyB, "start");
        if (analysisA == null) requestAnalysis(a, "end");
        if (analysisB == null) requestAnalysis(b, "start");
        JSONObject transitions = playlist.optJSONObject("transitions");
        TransitionProgram program = TransitionProgram.fromJson(transitions == null ? null : transitions.optJSONObject(transitionPairKey(keyA, keyB)));
        double bpmA = analysisA != null ? analysisA.optDouble("bpm", 0) : 0;
        double bpmB = analysisB != null ? analysisB.optDouble("bpm", 0) : 0;
        long duration = TransitionProgram.durationMs(program.bars, bpmA > 0 ? bpmA : 120);
        long position = player.getCurrentPosition();
        // Espera el análisis mientras quede margen; sin él, igual mezcla con valores seguros.
        if ((analysisA == null || analysisB == null) && trackDuration - position > duration + 25_000) return;
        mixCheckedIndex = index; mixCheckedKey = keyA;
        long outMs = program.outMs >= 0 ? program.outMs : autoOutPoint(analysisA, trackDuration, duration, bpmA);
        long inMs = (program.inMs >= 0 ? program.inMs : analysisB != null ? analysisB.optLong("downbeatMs", 0) : 0) + program.nudgeMs;
        if (outMs <= position + 1500 || outMs + 500 > trackDuration) return; // ya es tarde: fin normal
        // Beatmatching (con A a la velocidad elegida para ella) o la velocidad a mano del editor.
        double songA = songSpeedFor(contextId, keyA), songB = songSpeedFor(contextId, keyB);
        applySongSpeed(songA);
        double speedB = program.speedWithSongs(bpmA, bpmB, songA, songB);
        armMix(index, next, outMs, inMs, duration, speedB, program, bpmA * songA);
        mixSongSpeedAfter = songB;
        mixPreview = false;
    }

    /** Último inicio de compás desde el que la transición entera cabe antes del final. */
    static long autoOutPoint(JSONObject analysis, long trackDurationMs, long transitionMs, double bpm) {
        long latest = trackDurationMs - transitionMs - 250;
        if (analysis == null || !(bpm > 0)) return Math.max(0, latest);
        double barMs = 4 * 60_000.0 / bpm;
        long downbeat = analysis.optLong("downbeatMs", 0);
        long bars = (long) Math.floor((latest - downbeat) / barMs);
        return bars < 0 ? Math.max(0, latest) : downbeat + Math.round(bars * barMs);
    }

    private void requestAnalysis(JSONObject track, String region) {
        String key = track.optString("key");
        if (key.isEmpty() || !analysisInFlight.add(region + "|" + key)) return;
        String backend = resolver.backend;
        try {
            analysisExecutor.execute(() -> {
                try { TrackAnalyzer.analyzeTrack(this, track, region, backend); }
                catch (Exception ignored) { /* sin análisis: la transición usa valores seguros */ }
                finally { analysisInFlight.remove(region + "|" + key); }
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
            analysisInFlight.remove(region + "|" + key);
        }
    }

    /* =============================== Motor =============================== */

    /** Latido de la mezcla: precarga B en silencio, la arranca en el compás y aplica las capas. */
    private void mixTick() {
        if (!mixArmed || crossfading || queue.size() < 2) return;
        int index = player.getCurrentMediaItemIndex();
        long position = player.getCurrentPosition();
        if (!mixing) {
            if (index != mixFrom) { disarmMix(); return; }
            long remaining = mixOutPointMs - position;
            if (!mixPreloaded && remaining <= 12_000 && remaining > 150 && mixTo < player.getMediaItemCount()) {
                mixPreloaded = true;
                List<MediaItem> items = new ArrayList<>(player.getMediaItemCount());
                for (int i = 0; i < player.getMediaItemCount(); i++) items.add(player.getMediaItemAt(i));
                MediaItem incoming = items.get(mixTo);
                secondaryContext.metrics.begin(incoming.mediaId);
                secondaryContext.preparedTransitionKey = incoming.mediaId;
                secondary.setMediaItems(items, mixTo, mixInPointMsB);
                secondary.setVolume(0);
                secondaryContext.crossfadeGain.setGain(0f);
                secondary.setPlaybackParameters(tuningFor(secondaryContext, mixSpeedB * playbackSpeed));
                applyMixLanes(0, false);
                secondary.prepare();
            }
            // El usuario saltó más allá del punto de salida: deja que la canción termine normal.
            if (!mixPreloaded && remaining < -1500) { disarmMix(); return; }
            if (mixPreloaded && position >= mixOutPointMs - MIX_START_LEAD_MS && secondary.getPlaybackState() == Player.STATE_READY) {
                mixing = true;
                mixFadeStartPositionMs = position;
                mixFadeDurationMediaMs = mixDurationMs;
                mixStartedAtRealtime = SystemClock.elapsedRealtime();
                startupAt = SystemClock.elapsedRealtime(); startupMs = -1;
                secondaryContext.metrics.promote(queue.get(mixTo).optString("key"));
                secondary.play();
                // Bucle de A: repite sus primeros pulsos mientras entra B.
                if (mixProgram.loopBeats > 0) playerContext.transitionFx.setLoop(TransitionProgram.loopMs(mixProgram.loopBeats, mixBpmA));
            }
            return;
        }
        if (index != mixFrom) { finishMix(true); return; } // el usuario adelantó manualmente
        double p = MixCurves.mediaProgress(mixFadeStartPositionMs, position, mixFadeDurationMediaMs);
        if (!mixSynced && SystemClock.elapsedRealtime() - mixStartedAtRealtime > 450) syncIncomingBeat(position, p);
        applyMixLanes(p, true);
        long trackLeft = player.getDuration() == C.TIME_UNSET ? Long.MAX_VALUE : player.getDuration() - position;
        if (p >= 0.995 || trackLeft <= 150) finishMix(false);
    }

    /**
     * Una sola corrección de fase: si B arrancó desfasada del compás de A más de 25 ms,
     * se reubica mientras aún suena baja. Así los bombos de las dos coinciden.
     */
    private void syncIncomingBeat(long positionA, double progress) {
        mixSynced = true;
        if (progress > 0.3 || secondary.getPlaybackState() != Player.STATE_READY) return;
        long expectedB = mixInPointMsB + Math.round((positionA - mixOutPointMs) * mixSpeedB);
        long errorMs = secondary.getCurrentPosition() - expectedB;
        if (Math.abs(errorMs) > 25 && Math.abs(errorMs) < 2000) secondary.seekTo(Math.max(0, expectedB + 30));
    }

    /** Aplica volumen, EQ, filtros y eco del programa en el progreso p. */
    private void applyMixLanes(double p, boolean audible) {
        TransitionProgram.Lanes lanes = mixProgram.at(p, mixLanes);
        int echoDelay = (int) Math.round(lanes.echoBeats * 60_000.0 / mixBpmA); // ¾ o ½ pulso
        TransitionFxAudioProcessor out = playerContext.transitionFx, in = secondaryContext.transitionFx;
        out.setBands(lanes.lowA, lanes.midA, lanes.highA);
        out.setFilters(lanes.lowpassA, lanes.highpassA);
        out.setEcho(lanes.echoSendA, lanes.dryA, echoDelay);
        out.setReverb(lanes.reverbSendA);
        in.setBands(lanes.lowB, lanes.midB, lanes.highB);
        in.setFilters(lanes.lowpassB, lanes.highpassB);
        in.setEcho(0, 1, echoDelay);
        in.setReverb(0);
        if (!audible) return;
        float volume = effectiveVolume();
        double norm = TransitionProgram.powerNormalization(lanes.gainA, lanes.gainB);
        playerContext.crossfadeGain.setGain((float) (lanes.gainA * norm));
        secondaryContext.crossfadeGain.setGain((float) (lanes.gainB * norm));
        player.setVolume(volume);
        secondary.setVolume(volume);
    }

    /** Gains are ramped per sample by each deck's audio-thread processor. */
    private void applyFadeGains(float gainOut, float gainIn, float volume) {
        float peakSafe = (float) MixCurves.peakNormalization(gainOut, gainIn);
        playerContext.crossfadeGain.setGain(gainOut * peakSafe);
        secondaryContext.crossfadeGain.setGain(gainIn * peakSafe);
        player.setVolume(volume);
        secondary.setVolume(volume);
    }

    private void disarmMix() {
        mixArmed = false; mixing = false; mixPreloaded = false;
        playerContext.transitionFx.neutral(); secondaryContext.transitionFx.neutral();
        if (secondary != null && secondary.getMediaItemCount() > 0 && !crossfading) {
            secondary.pause(); secondary.stop(); secondary.clearMediaItems();
        }
        if (mixPreview) restorePreviewQueue();
    }

    /** Fin de la mezcla: consolida B como canción actual y devuelve el tempo al ajuste global. */
    private void finishMix(boolean userAdvanced) {
        mixArmed = false; mixing = false; mixPreloaded = false;
        playerContext.transitionFx.neutral(); secondaryContext.transitionFx.neutral();
        if (!userAdvanced && player.getPlayWhenReady()) {
            preloadIndex = mixTo;
            finishCrossfade();
        } else {
            if (secondary != null) { secondary.pause(); secondary.stop(); secondary.clearMediaItems(); }
            if (player != null) player.setVolume(effectiveVolume() * tuningTransitionGain);
        }
        // B vuelve a su tempo (el original o el elegido para ella en el Mix) sin fundido:
        // Media3 drena el búfer antes del cambio.
        currentSongSpeed = !userAdvanced ? mixSongSpeedAfter : 1.0;
        if (userAdvanced && !mixPreview && player != null) currentSongSpeed = songSpeedFor(contextId, currentTrackKey());
        if (player != null) player.setPlaybackParameters(tuningFor(playerContext, deckSpeed()));
        mixCheckedIndex = -1;
        save(false);
        if (mixPreview) schedulePreviewRestore(userAdvanced ? 0 : 3500);
    }

    private void schedulePreviewRestore(long delayMs) {
        int token = ++previewRestoreToken;
        handler.postDelayed(() -> { if (token == previewRestoreToken) restorePreviewQueue(); }, delayMs);
    }

    private void cancelPreviewRestore() { previewRestoreToken++; }

    private void restorePreviewQueue() {
        cancelPreviewRestore();
        mixPreview = false;
        JSONArray saved = previewQueue;
        previewQueue = null;
        if (saved == null || saved.length() == 0) { if (player != null) player.pause(); return; }
        try {
            setQueue(saved, previewIndex, previewPositionMs, false, previewBackend == null ? "" : previewBackend, previewContext);
            applySongSpeed(songSpeedFor(contextId, currentTrackKey()));
        } catch (Exception ignored) {
            if (player != null) player.pause();
        }
    }

    private static final long SLEEP_END_OF_TRACK = -1L;
    private boolean sleepFading;
    private int sleepFadeGeneration;

    /** «Fin de la canción» exacto: ExoPlayer pausa justo en el borde del item
        (sin dejar sonar un instante la siguiente). Se re-aplica a ambas decks
        porque finishCrossfade() las intercambia. */
    private void applySleepPauseAtEnd() {
        boolean atEnd = sleepAt == SLEEP_END_OF_TRACK;
        if (player != null) player.setPauseAtEndOfMediaItems(atEnd);
        if (secondary != null) secondary.setPauseAtEndOfMediaItems(atEnd);
    }

    /** Cancela un fundido de apagado reemplazado por una acción explícita. */
    private void cancelSleepFade() {
        sleepFadeGeneration++;
        if (!sleepFading) return;
        sleepFading = false;
        if (player != null) player.setVolume(effectiveVolume() * tuningTransitionGain);
    }

    /** Al dormir: 8 s de fundido antes de pausar (sin corte seco) y se restaura el volumen. */
    private void beginSleepFade() {
        if (player == null) return;
        if (!player.isPlaying()) { sleepAt = 0; save(false); return; }
        sleepFading = true;
        final int generation = ++sleepFadeGeneration;
        cancelCrossfade();
        final float base = effectiveVolume() * tuningTransitionGain;
        final int steps = 10;
        for (int i = 1; i <= steps; i++) {
            final int step = i;
            handler.postDelayed(() -> {
                if (player == null || !sleepFading || generation != sleepFadeGeneration) return;
                if (step < steps) player.setVolume(base * (1f - (float) step / steps));
                else {
                    player.pause();
                    player.setVolume(effectiveVolume() * tuningTransitionGain);
                    sleepFading = false;
                    sleepAt = 0;
                    save(false);
                }
            }, step * 800L);
        }
    }
    private void resetSilentReadyObservation() {
        silentReadyTrackKey = null;
        silentReadySinceMs = 0;
        silentReadyRecoveries = 0;
    }
    private void invalidateSilentPlaybackRecovery() {
        silentRecoveryToken++;
        recoveringSilentPlayback = false;
        resetSilentReadyObservation();
    }
    /**
     * Media3 can retain playWhenReady=true while the output is no longer playing
     * (for example after an audio-focus handoff). Re-issue play after a brief,
     * bounded pause so focus is acquired again without changing track/position.
     */
    private void monitorSilentReadyPlayback(long now) {
        if (player == null || recoveringSilentPlayback) return;
        if (liviSpeechActiveCount > 0 || crossfading || mixing || sleepFading ||
                !player.getPlayWhenReady() || player.getPlaybackState() != Player.STATE_READY || player.isPlaying()) {
            resetSilentReadyObservation();
            return;
        }
        MediaItem active = player.getCurrentMediaItem();
        if (active == null || active.mediaId.isEmpty()) {
            resetSilentReadyObservation();
            return;
        }
        String trackKey = active.mediaId;
        if (!trackKey.equals(silentReadyTrackKey)) {
            silentReadyTrackKey = trackKey;
            silentReadySinceMs = now;
            silentReadyRecoveries = 0;
            return;
        }
        if (silentReadySinceMs == 0) {
            silentReadySinceMs = now;
            return;
        }
        if (silentReadyRecoveries >= MAX_SILENT_READY_RECOVERIES_PER_TRACK ||
                now - silentReadySinceMs < SILENT_READY_RECOVERY_DELAY_MS) return;
        restartSilentReadyPlayback(trackKey);
    }
    private void restartSilentReadyPlayback(String expectedTrackKey) {
        if (player == null || liviSpeechActiveCount > 0 || recoveringSilentPlayback) return;
        final ExoPlayer target = player;
        final int token = ++silentRecoveryToken;
        silentReadyRecoveries++;
        recoveringSilentPlayback = true;
        target.pause();
        handler.postDelayed(() -> {
            if (token != silentRecoveryToken) return;
            recoveringSilentPlayback = false;
            if (target != player || !expectedTrackKey.equals(currentTrackKey()) ||
                    target.getPlayWhenReady() || target.getPlaybackState() != Player.STATE_READY ||
                    liviSpeechActiveCount > 0 || crossfading || mixing || sleepFading) return;
            target.play();
            silentReadyTrackKey = expectedTrackKey;
            silentReadySinceMs = SystemClock.elapsedRealtime();
        }, SILENT_READY_RESTART_PAUSE_MS);
    }
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (player == null) return;
            long now = System.currentTimeMillis();
            if (sleepAt > 0 && now >= sleepAt && !sleepFading) { sleepAt = 0; beginSleepFade(); }
            if (sleepAt == SLEEP_END_OF_TRACK && player.getPlaybackState() == Player.STATE_ENDED) { sleepAt = 0; applySleepPauseAtEnd(); save(false); }
            if (player.isPlaying() && !sleepFading) {
                crossfadeTick();
                mixTick();
                maybeRadio();
            }
            monitorSilentReadyPlayback(SystemClock.elapsedRealtime());
            carLyricsTick();
            if (now - lastSave >= 5000) {
                // En pausa la posición no cambia: no reescribir el archivo de preferencias en vano.
                if (player.getCurrentMediaItemIndex() != lastSavedIndex || player.getCurrentPosition() != lastSavedPositionMs) save(false);
                lastSave = now;
            }
            // Los fundidos necesitan pasos suaves; reproduciendo basta 100 ms para armar el
            // crossfade a tiempo. En pausa nada de eso corre: 1 s alcanza para el temporizador
            // y evita despertar el hilo principal 10 veces por segundo (batería).
            long delay = crossfading || mixing || mixArmed ? 20
                    : player.getPlayWhenReady() || recoveringSilentPlayback ? 100 : 1000;
            handler.postDelayed(this, delay);
        }
    };
    private void pauseCrossfadeForStall() {
        if (!crossfading && !mixing) return;
        if (crossfadePausedForStall) return;
        crossfadePausedForStall = true;
        if (secondary != null && secondary.getPlayWhenReady()) secondary.pause();
    }
    private void resumeCrossfadeAfterStall() {
        if (!crossfading && !mixing) return;
        crossfadePausedForStall = false;
        if (secondary != null && !secondary.getPlayWhenReady()) secondary.play();
    }
    private void crossfadeTick() {
        if (sleepFading) return;
        // Temporizador «fin de la canción»: no armar fundidos nuevos (la
        // siguiente pista entraba sonando por el crossfade y luego quedaba
        // pausada a medias). La pista actual termina limpia y se pausa.
        if (sleepAt == SLEEP_END_OF_TRACK) return;
        // Invitado de un Jam: el anfitrión decide cuándo cambia la canción. Un fundido
        // propio adelantaba la siguiente y el latido siguiente la devolvía atrás.
        if (jamGuestCode != null && contextId != null && contextId.startsWith("jam:")) return;
        if (!mixArmed && !mixing && !crossfading) maybeArmPlaylistTransition();
        if (mixArmed || mixing) return;
        if (crossfadeSec <= 0 || repeatMode == 2 || queue.size() < 2 || player.getDuration() == C.TIME_UNSET) return;
        int index = player.getCurrentMediaItemIndex();
        int next = index + 1 < queue.size() ? index + 1 : repeatMode == 1 ? 0 : -1;
        if (next < 0 || queue.get(next).optString("key").equals(blockedFadeKey)) return;
        long remaining = player.getDuration() - player.getCurrentPosition();
        if (!crossfading && preloadIndex != next && remaining <= crossfadeSec * 1000 * playbackSpeed + 20_000 && remaining > 200) {
            preloadIndex = next;
            secondaryRetriedKey = null;
            List<MediaItem> preloadItems = new ArrayList<>(player.getMediaItemCount());
            for (int itemIndex = 0; itemIndex < player.getMediaItemCount(); itemIndex++) preloadItems.add(player.getMediaItemAt(itemIndex));
            MediaItem incoming = preloadItems.get(next);
            secondaryContext.metrics.begin(incoming.mediaId);
            secondaryContext.preparedTransitionKey = incoming.mediaId;
            // Prepara el timeline completo antes del fundido; no inserta cientos de temas mientras ya suena.
            secondary.setMediaItems(preloadItems, next, 0);
            secondary.setVolume(0);
            secondaryContext.crossfadeGain.setGain(0f);
            secondary.prepare();
        }
        boolean sleepBeforeFadeEnds = sleepAt > 0 && sleepAt - System.currentTimeMillis() <= remaining + 9_000;
        if (!crossfading && !sleepBeforeFadeEnds && preloadIndex == next && remaining <= crossfadeSec * 1000 * playbackSpeed && remaining > 200 && secondary.getPlaybackState() == Player.STATE_READY && player.getDuration() > crossfadeSec * 2000 * playbackSpeed) {
            crossfading = true; fadeFrom = index; fadeFromPositionMs = player.getCurrentPosition(); fadeDurationMs = Math.max(1, remaining - CROSSFADE_END_MARGIN_MS); crossfadePausedForStall = false;
            startupAt = SystemClock.elapsedRealtime(); startupMs = -1;
            secondaryContext.metrics.promote(queue.get(next).optString("key"));
            secondary.play();
        }
        if (!crossfading) return;
        if (index != fadeFrom) { cancelCrossfade(); return; }
        double ratio = MixCurves.mediaProgress(fadeFromPositionMs, player.getCurrentPosition(), fadeDurationMs);
        float volume = effectiveVolume();
        // El avance usa el reloj de medios (no el reloj de pared), así una notificación,
        // rebuffer o pantalla apagada no deja correr el fade por delante del audio.
        float gainOut = (float) MixCurves.evalDown(crossfadeCurve, ratio);
        float gainIn = (float) MixCurves.eval(crossfadeCurve, ratio);
        applyFadeGains(gainOut, gainIn, volume);
        if (ratio >= 0.98 || remaining <= 150) finishCrossfade();
    }
    /** El fundido termina un poco antes del final anunciado: la duración de la cabecera puede pasarse. */
    static final long CROSSFADE_END_MARGIN_MS = 400;
    private void finishCrossfade() {
        boolean sleepAtTrackEnd = sleepAt == SLEEP_END_OF_TRACK;
        int target = preloadIndex;
        if (target < 0 || target >= queue.size()) { cancelCrossfade(); return; }
        ExoPlayer old = player;
        ExoPlayer incoming = secondary;
        // El reproductor entrante ya recibió la cola completa antes de empezar el fundido.
        applyQueueModes(incoming);
        old.setAudioAttributes(attributes, false);
        PlayerContext oldContext = playerContext;
        player = incoming; secondary = old;
        playerContext = secondaryContext; secondaryContext = oldContext;
        playerContext.crossfadeGain.setGain(1f);
        secondaryContext.crossfadeGain.setGain(0f);
        if (startupMs < 0 && player.isPlaying() && startupAt > 0) startupMs = Math.max(0, SystemClock.elapsedRealtime() - startupAt);
        crossfading = false; preloadIndex = -1; fadeFrom = -1; secondaryRetriedKey = null; crossfadePausedForStall = false;
        player.setAudioAttributes(attributes, true);
        player.setVolume(effectiveVolume() * tuningTransitionGain);
        CarSessionPlayer previousSessionPlayer = sessionPlayer;
        sessionPlayer = new CarSessionPlayer(player, carHooks);
        session.setPlayer(sessionPlayer);
        if (previousSessionPlayer != null) previousSessionPlayer.detach();
        secondary.pause(); secondary.stop(); secondary.clearMediaItems();
        playbackError = null;
        if (sleepAtTrackEnd) {
            sleepAt = 0;
            player.pause();
        }
        applySleepPauseAtEnd();
        // El deck nuevo ya estaba en su canción y no avisa de cambio: notificación,
        // recientes y letras del coche se ponen al día aquí.
        updateMediaButtonPreferences();
        rememberAutoRecent();
        refreshCarLyrics();
        save(false);
    }
    void cancelCrossfade() {
        crossfading = false; preloadIndex = -1; fadeFrom = -1; secondaryRetriedKey = null; crossfadePausedForStall = false;
        mixArmed = false; mixing = false; mixPreloaded = false;
        if (playerContext != null) playerContext.transitionFx.neutral();
        if (secondaryContext != null) secondaryContext.transitionFx.neutral();
        if (playerContext != null) playerContext.crossfadeGain.setGain(1f);
        if (secondaryContext != null) secondaryContext.crossfadeGain.setGain(0f);
        if (secondary != null) { secondary.pause(); secondary.stop(); secondary.clearMediaItems(); }
        if (player != null) player.setVolume(effectiveVolume() * tuningTransitionGain);
    }
    /** Margen anti-clipping mientras el velocímetro (velocidad/tono) altera la señal. */
    private static final float TUNING_HEADROOM = 0.85f;
    private boolean tuningActive() { return playbackSpeed != 1.0f || pitchSemitones != 0 || Math.abs(currentSongSpeed - 1.0) > 1e-6; }
    private float effectiveVolume() {
        double adjusted = userVolume * transientGain * (tuningActive() ? TUNING_HEADROOM : 1.0f);
        return (float) Math.max(0, Math.min(1, adjusted));
    }
    private void applyVolumes() {
        if (!crossfading) player.setVolume(effectiveVolume() * tuningTransitionGain);
    }
    /**
     * Velocidad y tono de un deck. ExoPlayer recibe los valores reales; la cadena
     * {@link TunedAudioProcessorChain} los reparte entre Sonic (remuestreo) y Rubber Band
     * (tono restante, formantes preservados) en el mismo punto del audio.
     */
    private PlaybackParameters tuningFor(PlayerContext deck, double speed) {
        return new PlaybackParameters((float) speed, (float) Math.pow(2, pitchSemitones / 12.0));
    }
    private void applyTuningNow() {
        if (player != null) player.setPlaybackParameters(tuningFor(playerContext, deckSpeed()));
        // Durante una mezcla B conserva el tempo igualado al de A.
        double secondarySpeed = mixArmed || mixing ? mixSpeedB * playbackSpeed : playbackSpeed;
        if (secondary != null) secondary.setPlaybackParameters(tuningFor(secondaryContext, secondarySpeed));
    }
    private void applyTuningSoftly() {
        if (player == null) return;
        int transitionToken = ++tuningTransitionToken;
        float targetVolume = effectiveVolume();
        if (!player.isPlaying() || crossfading || targetVolume <= 0.001f) {
            tuningTransitionGain = 1.0f;
            applyTuningNow();
            if (!crossfading) player.setVolume(targetVolume);
            return;
        }

        // Sonic y Rubber Band reinician sus búferes al cambiar velocidad/tono. Un fundido
        // con curva suave oculta mejor el transitorio de esa única actualización sin
        // acoplar velocidad y tono; no cambia el algoritmo DSP durante la reproducción.
        float currentVolume = player.getVolume();
        float startGain = Math.max(0.0f, Math.min(1.0f, currentVolume / targetVolume));
        long startedAt = SystemClock.elapsedRealtime();
        // settle cubre el búfer de AudioTrack (~250 ms): el cambio de Sonic y Rubber Band
        // se oye cuando ese audio sale por el altavoz, no cuando se aplica.
        final long fadeOutMs = 100, settleMs = 280, fadeInMs = 220;
        handler.post(new Runnable() {
            private boolean parametersApplied;
            @Override public void run() {
                if (transitionToken != tuningTransitionToken || player == null) return;
                if (crossfading) {
                    tuningTransitionGain = 1.0f;
                    applyTuningNow();
                    return;
                }

                long elapsed = SystemClock.elapsedRealtime() - startedAt;
                if (elapsed < fadeOutMs) {
                    float fadeProgress = Math.min(1.0f, elapsed / (float) fadeOutMs);
                    tuningTransitionGain = startGain * (float) Math.cos(fadeProgress * Math.PI / 2.0);
                    player.setVolume(effectiveVolume() * tuningTransitionGain);
                    handler.postDelayed(this, 16);
                    return;
                }
                if (!parametersApplied) {
                    tuningTransitionGain = 0.0f;
                    player.setVolume(0.0f);
                    applyTuningNow();
                    parametersApplied = true;
                }
                if (elapsed < fadeOutMs + settleMs) {
                    handler.postDelayed(this, 16);
                    return;
                }

                float fadeProgress = Math.min(1.0f, (elapsed - fadeOutMs - settleMs) / (float) fadeInMs);
                float progress = (float) Math.sin(fadeProgress * Math.PI / 2.0);
                tuningTransitionGain = progress;
                player.setVolume(effectiveVolume() * tuningTransitionGain);
                if (progress < 1.0f) {
                    handler.postDelayed(this, 16);
                } else {
                    tuningTransitionGain = 1.0f;
                    player.setVolume(effectiveVolume());
                }
            }
        });
    }
    void setTransientGain(double gain) {
        if (!Double.isFinite(gain)) return;
        transientGain = (float) Math.max(0.0, Math.min(1.0, gain));
        applyVolumes();
    }
    void setPlaybackParameters(double speedValue, double pitchValue) {
        if (!Double.isFinite(speedValue) || !Double.isFinite(pitchValue)) throw new IllegalArgumentException("Ajuste de reproducción inválido.");
        float nextSpeed = (float) Math.max(0.5, Math.min(2.0, speedValue));
        float nextPitch = (float) Math.max(-12.0, Math.min(12.0, pitchValue));
        // La transición de Mix se mide en tiempo de la canción (compases): no se reescala.
        playbackSpeed = nextSpeed;
        pitchSemitones = nextPitch;
        applyTuningSoftly();
        if (prefs != null) prefs.edit().putFloat("playbackSpeed", playbackSpeed).putFloat("pitchSemitones", pitchSemitones).apply();
    }
    boolean setEqualizer(JSONObject settings) {
        eq = settings;
        prefs.edit().putString("eq", settings.toString()).apply();
        applyPreampToDecks();
        applyEqualizer(player); applyEqualizer(secondary); applyVolumes();
        return eqSupported;
    }

    private float preampTargetDb() {
        if (!eq.optBoolean("enabled", true)) return 0f;
        double preamp = eq.optDouble("preamp", 0.0) + (eq.optBoolean("normalize", false) ? 3.0 : 0.0);
        return (float) Math.max(-12.0, Math.min(12.0, preamp));
    }

    private void applyPreampToDecks() {
        float preampDb = preampTargetDb();
        if (playerContext != null) playerContext.crossfadeGain.setPreampDb(preampDb);
        if (secondaryContext != null) secondaryContext.crossfadeGain.setPreampDb(preampDb);
    }
    private static final class PlayerContext {
        final PlaybackMetrics metrics = new PlaybackMetrics();
        final CrossfadeGainAudioProcessor crossfadeGain = new CrossfadeGainAudioProcessor();
        /** Tono por deck: cada reproductor puede ir a otra velocidad durante una mezcla. */
        final PitchShiftAudioProcessor pitchShift = new PitchShiftAudioProcessor();
        /** EQ de 3 bandas, filtros y eco de las transiciones de Mix (sigue al reproductor). */
        final TransitionFxAudioProcessor transitionFx = new TransitionFxAudioProcessor();
        String preparedTransitionKey;
        volatile String activeMediaId = "";
        final java.util.concurrent.ConcurrentHashMap<String, String> resolutionPaths = new java.util.concurrent.ConcurrentHashMap<>();
    }
    private static final class Effects {
        int sessionId;
        Equalizer equalizer;
        void release() {
            if (equalizer != null) equalizer.release();
        }
    }
    private void applyEqualizer(ExoPlayer target) {
        if (target == null || !eqSupported) return;
        int id = target.getAudioSessionId();
        if (id == C.AUDIO_SESSION_ID_UNSET || id == 0) return;
        Effects current = effects.get(target);
        try {
            if (current == null || current.sessionId != id) {
                if (current != null) current.release();
                current = new Effects(); current.sessionId = id;
                current.equalizer = new Equalizer(0, id);
                effects.put(target, current);
            }
            boolean enabled = eq.optBoolean("enabled", true);
            JSONArray gains = eq.optJSONArray("gains");
            double[] frequencies = { 60, 230, 910, 3600, 14000 };
            short[] range = current.equalizer.getBandLevelRange();
            for (short band = 0; band < current.equalizer.getNumberOfBands(); band++) {
                double frequency = current.equalizer.getCenterFreq(band) / 1000.0;
                int left = 0;
                while (left < 3 && frequency > frequencies[left + 1]) left++;
                double ratio = Math.max(0, Math.min(1, (Math.log(Math.max(1, frequency)) - Math.log(frequencies[left])) / (Math.log(frequencies[left + 1]) - Math.log(frequencies[left]))));
                double a = gains == null ? 0 : gains.optDouble(left, 0), b = gains == null ? 0 : gains.optDouble(left + 1, 0);
                short gain = (short) Math.max(range[0], Math.min(range[1], (a + (b - a) * ratio) * 100));
                current.equalizer.setBandLevel(band, gain);
            }
            current.equalizer.setEnabled(enabled);
        } catch (Exception ignored) { eqSupported = false; /* mantener audio sin efectos */ }
    }
    private void maybeRadio() {
        String context = contextId == null ? "" : contextId;
        // El Wrapped tiene una cola cerrada (por ejemplo, su TOP 30): no debe
        // añadir recomendaciones al final aunque Autoplay esté activado.
        if (context.startsWith("wrapped:")) return;
        // Laboratorio: el juego y «Lista a la medida» terminan donde terminan (la lista dura lo pedido).
        if (context.startsWith("lab:guess") || context.startsWith("lab:fit") || context.startsWith("lab:genre")) return;
        // Vistas previas de Explorar: cada deslizamiento cambia la cola; no pedir radio.
        if (context.equals("explore")) return;
        if (!autoplay || repeatMode != 0 || radioPending || queue.isEmpty() || resolver.backend.isEmpty() || player.getCurrentMediaItemIndex() < queue.size() - 3) return;
        JSONObject seed = queue.get(queue.size() - 1);
        String key = seed.optString("key");
        if (key.equals(lastRadioSeed)) return;
        lastRadioSeed = key; radioPending = true;
        long revision = queueRevision;
        String backend = resolver.backend;
        // Sección Videos: continuar con videos similares al que suena (mix RD del
        // propio video), nunca con la radio musical de YouTube Music.
        boolean videoRadio = (context.startsWith("videoradio:") || context.endsWith(":videos")) && seed.optString("videoId").matches("[A-Za-z0-9_-]{11}");
        boolean youtubeMode = youtubeRadio;
        // Semillas de Spotify: las últimas 3 canciones de la cola con id de Spotify
        // (si la primera no tiene radio, se prueba la siguiente y el autoplay no se corta).
        List<String> spotifySeeds = new ArrayList<>();
        for (int i = queue.size() - 1; i >= 0 && spotifySeeds.size() < 3; i--) {
            String id = queue.get(i).optString("spotifyId");
            if (!id.isEmpty() && !RadioSources.isYouTubeOnly(queue.get(i)) && !spotifySeeds.contains(id)) spotifySeeds.add(id);
        }
        List<JSONObject> queueSnapshot = new ArrayList<>(queue);
        radioExecutor.execute(() -> {
            JSONArray recommendations = new JSONArray();
            if (videoRadio) {
                try { recommendations = NativeYoutube.radio(seed.optString("videoId")); } catch (Exception unavailable) { /* offline: respetar la cola */ }
            } else {
                // Spotify primero (se puede guardar en la biblioteca). YouTube solo con
                // el Modo YouTube encendido, intercalado y sin repetir canciones.
                JSONArray spotify = new JSONArray();
                String session = spotifySeeds.isEmpty() ? null : new SecureSessionStore(this).get(backend);
                for (String spotifyId : spotifySeeds) {
                    try { spotify = RadioSources.spotifyRadio(backend, spotifyId, session); }
                    catch (Exception ignored) { /* sin radio para esta semilla */ }
                    if (spotify.length() > 0) break;
                }
                JSONArray youtube = new JSONArray();
                if (youtubeMode) {
                    try {
                        String videoId = SongResolver.resolveVideo(seed, backend);
                        JSONArray raw = SongResolver.json(backend + "/api/yt/radio?v=" + videoId).optJSONArray("tracks");
                        if (raw != null) youtube = raw;
                        if (youtube.length() == 0) youtube = NativeYoutube.radio(videoId);
                    } catch (Exception ignored) {
                        try { youtube = NativeYoutube.radio(SongResolver.resolveVideo(seed, backend)); } catch (Exception unavailable) { /* offline: respetar la cola */ }
                    }
                }
                boolean youtubeSeed = youtubeMode && RadioSources.isYouTubeOnly(seed);
                recommendations = RadioSources.merge(youtubeSeed ? new JSONArray() : spotify, youtube, youtubeMode, queueSnapshot);
            }
            JSONArray result = recommendations;
            handler.post(() -> {
                radioPending = false;
                if (revision != queueRevision || !autoplay || player == null) return;
                List<MediaItem> added = new ArrayList<>();
                java.util.Set<String> seen = new java.util.HashSet<>();
                for (JSONObject track : queue) seen.add(track.optString("key"));
                int oldSize = queue.size();
                for (int i = 0; i < result.length(); i++) {
                    JSONObject track = result.optJSONObject(i);
                    if (track == null || track.optString("key").isEmpty() || !seen.add(track.optString("key"))) continue;
                    queue.add(track); added.add(item(track));
                }
                if (added.isEmpty()) return;
                queueRevision++;
                boolean ended = player.getPlaybackState() == Player.STATE_ENDED && player.getPlayWhenReady();
                player.addMediaItems(added);
                if (ended) { player.seekToDefaultPosition(oldSize); player.prepare(); player.play(); }
                save(true);
            });
        });
    }
    private void restoreQueue() {
        try {
            String stored = queuePrefs.getString("queue", null);
            if (stored == null && prefs.contains("queue")) {
                // Migración única desde el archivo de preferencias general.
                stored = prefs.getString("queue", "[]");
                queuePrefs.edit().putString("queue", stored).apply();
                prefs.edit().remove("queue").apply();
            }
            JSONArray tracks = new JSONArray(stored == null ? "[]" : stored);
            if (tracks.length() > 0) {
                queue.addAll(parseTracks(tracks)); queueRevision++;
                player.setMediaItems(items(queue), Math.min(queue.size() - 1, Math.max(0, prefs.getInt("index", 0))), Math.max(0, prefs.getLong("position", 0)));
                // Restaurar en pausa. No arrancar audio sin una acción del usuario.
                player.setPlayWhenReady(false);
            }
        } catch (Exception ignored) { queue.clear(); }
    }
    private void save(boolean includeQueue) {
        if (player == null || prefs == null) return;
        lastSavedIndex = Math.max(0, player.getCurrentMediaItemIndex());
        lastSavedPositionMs = Math.max(0, player.getCurrentPosition());
        SharedPreferences.Editor edit = prefs.edit().putInt("index", lastSavedIndex).putLong("position", lastSavedPositionMs)
                .putFloat("volume", userVolume).putFloat("playbackSpeed", playbackSpeed).putFloat("pitchSemitones", pitchSemitones)
                .putInt("repeat", repeatMode).putFloat("crossfade", crossfadeSec).putInt("crossfadeCurve", crossfadeCurve).putBoolean("autoplay", autoplay)
                .putLong("sleepAt", sleepAt).putString("backend", resolver.backend).putString("context", contextId)
                // La clave vieja dejaba el aleatorio nativo encendido entre arranques; se elimina.
                .remove("shuffleEnabled");
        edit.apply();
        if (includeQueue && queuePrefs != null) {
            // Serializar hasta 10.000 canciones en el hilo principal retrasaba el play justo
            // después de setQueue. Las pistas de la cola son copias de solo lectura; un único
            // hilo mantiene el orden (siempre gana el último guardado).
            final List<JSONObject> snapshot = new ArrayList<>(queue);
            final SharedPreferences target = queuePrefs;
            try { persistExecutor.execute(() -> target.edit().putString("queue", new JSONArray(snapshot).toString()).apply()); }
            catch (RejectedExecutionException stopped) { target.edit().putString("queue", new JSONArray(snapshot).toString()).apply(); }
        }
    }
    /** Botones del widget de pantalla de inicio: anterior / reproducir-pausar / siguiente. */
    @Override public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (action != null && action.startsWith("app.onda.music.action.LAB_")) {
            handleLabAction(action);
            return START_NOT_STICKY;
        }
        if (action != null && action.startsWith("app.onda.music.action.WIDGET_")) {
            if (player != null) {
                if (OndaWidgetProvider.ACTION_PREV.equals(action)) player.seekToPrevious();
                else if (OndaWidgetProvider.ACTION_TOGGLE.equals(action)) { if (player.isPlaying()) player.pause(); else player.play(); }
                else if (OndaWidgetProvider.ACTION_NEXT.equals(action)) player.seekToNext();
                else if (OndaWidgetProvider.ACTION_LIKE.equals(action)) {
                    try { toggleCurrentLikeFromNotification(); } catch (Exception ignored) { /* like remoto no crítico */ }
                }
                OndaWidgetProvider.pushUpdate(this, player, isTrackLiked(currentTrackKey()));
            }
            return START_STICKY;
        }
        return super.onStartCommand(intent, flags, startId);
    }
    /* ---------------- Laboratorio (ONDA Test) ---------------- */
    boolean labIsPlaying() { return player != null && player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_IDLE && player.getPlaybackState() != Player.STATE_ENDED; }
    boolean labHasQueue() { return player != null && !queue.isEmpty(); }
    private int labAlarmGeneration;
    /** Generación del despertador que está sonando (0 = ninguno). */
    private int labAlarmRinging;
    private int labAlarmSkips;
    private long labLastSkipAt;
    private android.media.Ringtone labAlarmTone;
    private LiviNativeTts labTts;

    /**
     * Despertador: una canción que no se puede reproducir NO puede dejarlo en silencio
     * (pasó con «Buenos Días» de un mix de búsqueda). Salta a la siguiente de la cola.
     */
    /**
     * Salta la canción que falló en vez de parar la música: en el despertador y las listas del
     * Laboratorio cualquier fallo, y en cualquier cola una canción que no está en YouTube (como hace
     * Spotify con las no disponibles). Antes la música se detenía con un error tras ~7 s de silencio.
     */
    private boolean labAlarmSkipFailed(boolean notFound, boolean ageRestricted, String failedKey) {
        if (player == null) return false;
        boolean alarm = labAlarmRinging != 0 && labAlarmRinging == labAlarmGeneration;
        // Las listas del Laboratorio (enfoque, dormir, clima, manejar…) salen de búsquedas: una
        // canción sin audio no debe parar la música, se salta como en el despertador.
        if (!alarm && !labSkipContext(contextId) && !notFound && !ageRestricted) return false;
        // Solo cuenta fallos SEGUIDOS: si la última sonó un rato, se empieza de cero.
        long now = SystemClock.elapsedRealtime();
        if (now - labLastSkipAt > 60_000L) labAlarmSkips = 0;
        if (labAlarmSkips >= 8 || !player.hasNextMediaItem()) return false;
        labAlarmSkips++;
        labLastSkipAt = now;
        playbackError = null;
        if (notFound || ageRestricted) {
            JSONObject failed = failedKey == null ? null : resolver.tracks.get(failedKey);
            String title = failed == null ? "" : failed.optString("title", "");
            skipNotice = (title.isEmpty() ? "Una canción" : "«" + title + "»") + (ageRestricted ? " pide confirmar la edad en YouTube: sigue la siguiente." : " no está en YouTube: sigue la siguiente.");
            skipNoticeAt = System.currentTimeMillis();
        }
        player.seekToNextMediaItem();
        player.prepare();
        player.setPlayWhenReady(true);
        return true;
    }

    static boolean labSkipContext(String context) { return context != null && context.startsWith("lab:"); }

    private void applyQueueModes(@Nullable ExoPlayer target) {
        if (target == null) return;
        boolean fixed = QueueModes.fixedOrderContext(contextId);
        target.setRepeatMode(fixed ? Player.REPEAT_MODE_OFF : toNativeRepeat(repeatMode));
        target.setShuffleModeEnabled(!fixed && shuffleEnabled);
    }

    private int savedSkips; private long savedSkipAt;
    /**
     * YouTube rechaza la red un rato: en vez de quedar en silencio, la música sigue con la siguiente
     * canción de la cola que ya está en el teléfono (descargada, entera en la caché o con su enlace
     * ya conseguido), que suena sin pedirle nada a YouTube. Si no hay ninguna, queda el aviso.
     */
    private boolean skipToSavedSong(@Nullable String failedKey) {
        // Solo si la música iba a sonar: una cola puesta en pausa (p. ej. al volver de un juego) no arranca otra canción.
        if (player == null || !player.getPlayWhenReady()) return false;
        long now = SystemClock.elapsedRealtime();
        if (now - savedSkipAt > 60_000L) savedSkips = 0;
        if (savedSkips >= 20) return false;
        androidx.media3.common.Timeline timeline = player.getCurrentTimeline();
        int start = player.getCurrentMediaItemIndex();
        if (timeline.isEmpty() || start < 0 || start >= timeline.getWindowCount()) return false;
        java.util.Set<String> cachedSongs = AudioCache.completeSongKeys(this);
        int repeat = player.getRepeatMode() == Player.REPEAT_MODE_OFF ? Player.REPEAT_MODE_OFF : Player.REPEAT_MODE_ALL;
        boolean shuffle = player.getShuffleModeEnabled();
        String backend = resolver.backend;
        int target = OfflinePlayable.next(start, index -> timeline.getNextWindowIndex(index, repeat, shuffle), index -> {
            String key = player.getMediaItemAt(index).mediaId;
            if (key.equals(failedKey)) return false;
            if (cachedSongs.contains(key) || DownloadStore.completedFile(this, key) != null) return true;
            // Con el enlace ya conseguido también suena: el bloqueo es al pedir enlaces, no al bajar audio.
            JSONObject track = resolver.tracks.get(key);
            return track != null && SongResolver.isCached(track, backend);
        }, OfflinePlayable.SCAN_LIMIT);
        if (target < 0) return false;
        savedSkips++;
        savedSkipAt = now;
        playbackError = null;
        JSONObject next = resolver.tracks.get(player.getMediaItemAt(target).mediaId);
        String title = next == null ? "" : next.optString("title", "");
        skipNotice = "YouTube está rechazando tu red un rato: suena " + (title.isEmpty() ? "una canción" : "«" + title + "»") + ", que ya tienes guardada.";
        skipNoticeAt = System.currentTimeMillis();
        SongResolver.diag("bloqueo: salto a una canción guardada (" + (target - start) + " posiciones)");
        player.seekTo(target, 0);
        player.prepare();
        player.setPlayWhenReady(true);
        return true;
    }

    /** Si a los 20 s no suena música (sin internet, cola vacía, todo falló), suena el tono de alarma del teléfono. */
    private void labAlarmEnsureSound(int generation) {
        if (generation != labAlarmGeneration || labAlarmRinging != generation) return;
        if (player != null && player.isPlaying()) { labAlarmStopTone(); return; }
        if (labAlarmTone != null && labAlarmTone.isPlaying()) return;
        try {
            android.net.Uri uri = android.media.RingtoneManager.getActualDefaultRingtoneUri(this, android.media.RingtoneManager.TYPE_ALARM);
            if (uri == null) uri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE);
            labAlarmTone = android.media.RingtoneManager.getRingtone(this, uri);
            if (labAlarmTone == null) return;
            labAlarmTone.setAudioAttributes(new android.media.AudioAttributes.Builder()
                    .setUsage(android.media.AudioAttributes.USAGE_ALARM)
                    .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            if (android.os.Build.VERSION.SDK_INT >= 28) labAlarmTone.setLooping(true);
            labAlarmTone.play();
        } catch (RuntimeException ignored) { /* sin tono disponible */ }
    }
    private void labAlarmStopTone() {
        if (labAlarmTone != null) { try { labAlarmTone.stop(); } catch (RuntimeException ignored) { /* ya parado */ } }
        labAlarmTone = null;
    }

    private android.app.Notification labNotification(String title, String text, boolean alarm) {
        LabDevices.ensureChannel(this);
        android.app.PendingIntent open = android.app.PendingIntent.getActivity(this, 4_720,
                new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                android.app.PendingIntent.FLAG_IMMUTABLE | android.app.PendingIntent.FLAG_UPDATE_CURRENT);
        androidx.core.app.NotificationCompat.Builder builder = new androidx.core.app.NotificationCompat.Builder(this, LabDevices.CHANNEL)
                .setSmallIcon(R.drawable.ic_onda_notification).setContentTitle(title).setContentText(text)
                .setContentIntent(open).setOnlyAlertOnce(true)
                .setPriority(androidx.core.app.NotificationCompat.PRIORITY_HIGH);
        if (alarm) {
            builder.setCategory(androidx.core.app.NotificationCompat.CATEGORY_ALARM).setOngoing(true)
                    .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Apagar", LabAlarm.serviceAction(this, LabAlarm.ACTION_STOP, 4_721))
                    .addAction(android.R.drawable.ic_popup_reminder, "9 min más", LabAlarm.serviceAction(this, LabAlarm.ACTION_SNOOZE, 4_722));
        }
        return builder.build();
    }

    /** Un servicio arrancado desde una alarma o un aviso debe mostrarse en primer plano enseguida. */
    private void labForeground(int id, android.app.Notification notification) {
        try {
            androidx.core.app.ServiceCompat.startForeground(this, id, notification,
                    android.os.Build.VERSION.SDK_INT >= 29 ? android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0);
        } catch (RuntimeException ignored) { /* ya estaba en primer plano */ }
    }

    private void handleLabAction(String action) {
        androidx.core.app.NotificationManagerCompat notifications = androidx.core.app.NotificationManagerCompat.from(this);
        switch (action) {
            case LabAlarm.ACTION_FIRE: labAlarmFire(); break;
            case LabAlarm.ACTION_STOP:
            case LabAlarm.ACTION_SNOOZE: {
                // Llegó por startForegroundService: hay que pasar a primer plano antes de soltarlo.
                labForeground(LabAlarm.NOTIFICATION_ID, labNotification("ONDA", "Apagando el despertador…", false));
                labAlarmGeneration++;
                labAlarmRinging = 0;
                labAlarmStopTone();
                if (labTts != null) labTts.stop();
                if (player != null) control("pause", 0);
                setTransientGain(1.0);
                if (LabAlarm.ACTION_SNOOZE.equals(action)) LabAlarm.snooze(this, 9);
                androidx.core.app.ServiceCompat.stopForeground(this, androidx.core.app.ServiceCompat.STOP_FOREGROUND_REMOVE);
                notifications.cancel(LabAlarm.NOTIFICATION_ID);
                break;
            }
            case LabDevices.ACTION_RESUME:
            case LabDevices.ACTION_DRIVE: {
                notifications.cancel(LabDevices.NOTIFICATION_ID);
                labForeground(LabDevices.NOTIFICATION_ID + 1, labNotification("ONDA", "Preparando tu música…", false));
                boolean started = false;
                try {
                    SharedPreferences devicePrefs = LabDevices.prefs(this);
                    if (LabDevices.ACTION_DRIVE.equals(action)) {
                        JSONArray tracks = new JSONArray(devicePrefs.getString("driveTracks", "[]"));
                        if (tracks.length() > 0) { setQueue(tracks, 0, 0, true, devicePrefs.getString("backend", ""), "lab:drive"); started = true; }
                    }
                    if (!started && labHasQueue()) { control("play", 0); started = true; }
                } catch (Exception ignored) { /* sin cola guardada */ }
                if (!started) androidx.core.app.ServiceCompat.stopForeground(this, androidx.core.app.ServiceCompat.STOP_FOREGROUND_REMOVE);
                // Cuando Media3 ya muestra su notificación, quitar el aviso temporal.
                handler.postDelayed(() -> notifications.cancel(LabDevices.NOTIFICATION_ID + 1), 8_000);
                break;
            }
            default: break;
        }
    }

    /** Despertador: arranca bajito y sube en 45 s; a los 25 s Livi saluda. */
    private void labAlarmFire() {
        SharedPreferences alarm = LabAlarm.prefs(this);
        String time = new java.text.SimpleDateFormat("h:mm", new java.util.Locale("es")).format(new java.util.Date());
        labForeground(LabAlarm.NOTIFICATION_ID, labNotification("Despertador ONDA · " + time, "Buenos días. Toca «Apagar» o «9 min más».", true));
        final int generation = ++labAlarmGeneration;
        labAlarmRinging = generation;
        labAlarmSkips = 0;
        labAlarmStopTone();
        setTransientGain(0.08);
        try {
            JSONArray tracks = new JSONArray(alarm.getString("tracks", "[]"));
            if (tracks.length() > 0) setQueue(tracks, 0, 0, true, alarm.getString("backend", ""), "lab:alarm");
            else if (labHasQueue()) control("play", 0);
        } catch (Exception error) {
            if (labHasQueue()) control("play", 0);
        }
        final int steps = 30;
        for (int i = 1; i <= steps; i++) {
            final float gain = 0.08f + 0.92f * i / steps;
            handler.postDelayed(() -> { if (generation == labAlarmGeneration) setTransientGain(gain); }, i * 1_500L);
        }
        // Media3 toma el primer plano con su propia notificación y Android borra la del despertador
        // (se quedaba sin «Apagar» / «9 min más»): volver a mostrarla como aviso normal.
        final String title = "Despertador ONDA · " + time;
        for (long delay : new long[] { 1_500L, 6_000L }) {
            handler.postDelayed(() -> {
                if (generation == labAlarmGeneration && labAlarmRinging == generation)
                    ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(LabAlarm.NOTIFICATION_ID, labNotification(title, "Buenos días. Toca «Apagar» o «9 min más».", true));
            }, delay);
        }
        for (long delay = 20_000L; delay <= 120_000L; delay += 10_000L) handler.postDelayed(() -> labAlarmEnsureSound(generation), delay);
        final String greeting = alarm.getString("greeting", "");
        handler.postDelayed(() -> {
            if (generation != labAlarmGeneration) return;
            String day = new java.text.SimpleDateFormat("EEEE d 'de' MMMM", new java.util.Locale("es")).format(new java.util.Date());
            String hour = new java.text.SimpleDateFormat("h:mm", new java.util.Locale("es")).format(new java.util.Date());
            String text = "Buenos días. Son las " + hour + ", " + day + ". " + greeting;
            if (labTts == null) labTts = new LiviNativeTts(this);
            setTransientGain(0.3);
            labTts.speak(text.trim(), "", ok -> handler.post(() -> { if (generation == labAlarmGeneration) setTransientGain(1.0); }));
        }, 25_000);
        LabAlarm.afterFire(this);
    }

    @Override public void onUpdateNotification(@NonNull MediaSession mediaSession, boolean startInForegroundRequired) {
        // A Jam is an active, user-started media session even while its current track is paused.
        // Let Media3 keep the same ongoing media notification/service foreground in that state.
        super.onUpdateNotification(mediaSession, startInForegroundRequired || hasJamSession());
    }
    @Nullable @Override public MediaLibrarySession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) { return session; }
    @Override public void onTaskRemoved(@Nullable Intent rootIntent) {
        if ((player == null || !player.getPlayWhenReady() || queue.isEmpty()) && !hasJamSession()) stopSelf();
    }
    @Override public void onDestroy() {
        labAlarmStopTone();
        if (networkCallback != null) {
            try { ((android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(networkCallback); }
            catch (RuntimeException ignored) { /* ya no estaba registrado */ }
            networkCallback = null;
        }
        save(false);
        updateJamWakeLock(false); jamWakeLock = null; jamWifiLock = null;
        handler.removeCallbacksAndMessages(null); radioExecutor.shutdownNow(); jamExecutor.shutdownNow(); lyricsExecutor.shutdownNow();
        persistExecutor.shutdown(); // deja terminar el último guardado de la cola
        analysisExecutor.shutdownNow();
        for (Effects effect : effects.values()) effect.release(); effects.clear();
        if (session != null) session.release();
        if (player != null) player.release();
        if (secondary != null) secondary.release();
        player = null; secondary = null; instance = null;
        LabMotion.get(this).refresh();
        super.onDestroy();
    }
}
