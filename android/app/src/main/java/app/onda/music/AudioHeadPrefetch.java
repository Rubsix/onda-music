package app.onda.music;

import android.content.Context;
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

    private static final Set<String> inFlight = ConcurrentHashMap.newKeySet();
    /**
     * Un hilo para las siguientes de la cola, LIFO: lo último pedido va primero. Las filas visibles
     * ya no bajan audio: pedir sus enlaces hacía que YouTube tratara la IP como bot.
     */
    private static final LinkedBlockingDeque<Runnable> upcomingQueue = lifo();
    private static final ThreadPoolExecutor upcomingWorker = worker(upcomingQueue, "onda-audio-head");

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

    /** Cuántos bytes adelantar (0 = nada). Con ahorro de datos o caché apagada, nada. */
    static long bytesFor(boolean cacheEnabled, boolean dataSaver) {
        return !cacheEnabled || dataSaver ? 0 : UPCOMING_BYTES;
    }

    static void upcoming(Context context, JSONObject track, String backend) {
        if (context == null || track == null) return;
        String songKey = track.optString("key");
        if (songKey.isEmpty()) return;
        Context app = context.getApplicationContext();
        long bytes = bytesFor(AudioCache.isEnabled(app), DataSaver.active());
        if (bytes <= 0 || DownloadStore.completedFile(app, songKey) != null) return;
        if (!inFlight.add(songKey)) return;
        // Lo más viejo ya no importa: la cola de trabajos no crece sin límite.
        while (upcomingQueue.size() >= 4) {
            Runnable dropped = upcomingQueue.pollLast();
            if (dropped instanceof Job) inFlight.remove(((Job) dropped).songKey);
        }
        try { upcomingWorker.execute(new Job(songKey, () -> cacheHead(app, track, backend, songKey, bytes))); }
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

}
