package app.onda.music;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Uri;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.CacheWriter;
import androidx.media3.datasource.cache.SimpleCache;

import org.json.JSONObject;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingDeque;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Descarga el PRINCIPIO del audio de las próximas canciones a la caché de disco mientras suena
 * la actual. Medido en el teléfono: con solo el enlace preparado, pasar a la siguiente tardaba
 * ~0,8 s (conexión 131 ms + primer byte 483 ms + llenar el búfer); con el principio en disco,
 * Media3 empieza a leer del archivo local y la red se abre en segundo plano.
 *
 * Usa la misma clave de caché que la reproducción ({@link AudioCache#cacheKey}: canción + itag +
 * clen), así que el reproductor encuentra esos bytes aunque la URL firmada cambie.
 */
@UnstableApi
final class AudioHeadPrefetch {
    /** Siguientes en la cola: ~25–30 s de audio, de sobra para que la red alcance. */
    static final long UPCOMING_BYTES = 512L * 1024L;
    /** Filas visibles en Wi-Fi: lo justo para arrancar (el arranque medido necesitó 160 KB). */
    static final long VISIBLE_BYTES = 192L * 1024L;
    /**
     * Filas visibles con datos móviles: poco (~3 s de audio), pero basta para que el servidor de
     * YouTube tenga la canción a mano y el enlace quede verificado. Medido desde el teléfono: la
     * 1.ª petición a una canción poco escuchada tardó 470–600 ms y la 2.ª, 40–80 ms.
     */
    static final long VISIBLE_METERED_BYTES = 64L * 1024L;
    static final int VISIBLE_ROWS = 6, VISIBLE_METERED_ROWS = 4;

    private static final Set<String> inFlight = ConcurrentHashMap.newKeySet();
    /**
     * Un hilo para las siguientes de la cola y otro para las filas visibles: las filas nunca
     * retrasan a la canción que va a sonar. Ambos LIFO: lo último pedido va primero.
     */
    private static final LinkedBlockingDeque<Runnable> upcomingQueue = lifo();
    private static final LinkedBlockingDeque<Runnable> visibleQueue = lifo();
    private static final ThreadPoolExecutor upcomingWorker = worker(upcomingQueue, "onda-audio-head");
    private static final ThreadPoolExecutor visibleWorker = worker(visibleQueue, "onda-audio-head-visible");

    private static LinkedBlockingDeque<Runnable> lifo() {
        return new LinkedBlockingDeque<Runnable>() {
            @Override public boolean offer(Runnable runnable) { return offerFirst(runnable); }
        };
    }

    private static ThreadPoolExecutor worker(LinkedBlockingDeque<Runnable> queue, String name) {
        ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS, queue, task -> {
            Thread thread = new Thread(task, name);
            thread.setPriority(Thread.MIN_PRIORITY);
            thread.setDaemon(true);
            return thread;
        });
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    private AudioHeadPrefetch() {}

    /**
     * Cuántos bytes adelantar (0 = nada). Con ahorro de datos o caché apagada, nada; las filas
     * visibles bajan menos con datos móviles.
     */
    static long bytesFor(boolean upcoming, boolean cacheEnabled, boolean dataSaver, boolean metered) {
        if (!cacheEnabled || dataSaver) return 0;
        if (upcoming) return UPCOMING_BYTES;
        return metered ? VISIBLE_METERED_BYTES : VISIBLE_BYTES;
    }
    /** Cuántas filas visibles adelantan su principio. */
    static int visibleRows(Context context) {
        return metered(context.getApplicationContext()) ? VISIBLE_METERED_ROWS : VISIBLE_ROWS;
    }

    static void upcoming(Context context, JSONObject track, String backend) { prefetch(context, track, backend, true); }
    static void visible(Context context, JSONObject track, String backend) { prefetch(context, track, backend, false); }

    private static void prefetch(Context context, JSONObject track, String backend, boolean upcoming) {
        if (context == null || track == null) return;
        String songKey = track.optString("key");
        if (songKey.isEmpty()) return;
        Context app = context.getApplicationContext();
        long bytes = bytesFor(upcoming, AudioCache.isEnabled(app), DataSaver.active(), metered(app));
        if (bytes <= 0 || DownloadStore.completedFile(app, songKey) != null) return;
        if (!inFlight.add(songKey)) return;
        // Lo más viejo ya no importa: la cola de trabajos no crece sin límite.
        LinkedBlockingDeque<Runnable> pending = upcoming ? upcomingQueue : visibleQueue;
        while (pending.size() >= (upcoming ? 4 : 6)) {
            Runnable dropped = pending.pollLast();
            if (dropped instanceof Job) inFlight.remove(((Job) dropped).songKey);
        }
        try { (upcoming ? upcomingWorker : visibleWorker).execute(new Job(songKey, () -> cacheHead(app, track, backend, songKey, bytes))); }
        catch (RuntimeException rejected) { inFlight.remove(songKey); }
    }

    private interface Work { void run() throws Exception; }

    private static final class Job implements Runnable {
        final String songKey;
        private final Work work;
        Job(String songKey, Work work) { this.songKey = songKey; this.work = work; }
        @Override public void run() {
            try { work.run(); }
            catch (Exception ignored) { /* la reproducción normal hará su propio intento */ }
            finally { inFlight.remove(songKey); }
        }
    }

    private static void cacheHead(Context app, JSONObject track, String backend, String songKey, long bytes) throws Exception {
        if (AudioCache.completeKey(app, songKey) != null) return;
        // Reutiliza el enlace ya conseguido o se une a la búsqueda en curso (no repite la red).
        SongResolver.Source source = SongResolver.resolveNetwork(track, backend);
        if ("offline".equals(source.resolutionPath)) return;
        String cacheKey = AudioCache.cacheKey(songKey, source.url);
        if (cacheKey == null) return;
        SimpleCache cache = AudioCache.get(app);
        if (cache.isCached(cacheKey, 0, bytes)) return;
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setUserAgent(AudioHttp.USER_AGENT)
                .setConnectTimeoutMs(10_000).setReadTimeoutMs(15_000).setAllowCrossProtocolRedirects(false)
                .setDefaultRequestProperties(source.headers)
                // Si abre bien, el enlace queda verificado: al tocar la fila no hace falta probarlo.
                .setTransferListener(WorkingLinkListener.INSTANCE);
        CacheDataSource data = new CacheDataSource.Factory().setCache(cache).setUpstreamDataSourceFactory(http)
                .setCacheKeyFactory(spec -> cacheKey).setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR).createDataSource();
        DataSpec spec = new DataSpec.Builder().setUri(Uri.parse(source.url)).setPosition(0).setLength(bytes).setKey(cacheKey).build();
        new CacheWriter(data, spec, null, null).cache();
    }

    private static boolean metered(Context app) {
        try {
            ConnectivityManager manager = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            return manager == null || manager.isActiveNetworkMetered();
        } catch (RuntimeException ignored) { return true; }
    }
}
