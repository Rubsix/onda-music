package app.onda.music;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.C;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.cache.Cache;
import androidx.media3.datasource.cache.CacheEvictor;
import androidx.media3.datasource.cache.CacheSpan;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.SimpleCache;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.NavigableSet;
import java.util.TreeSet;

/**
 * Caché en disco del audio que ya sonó: volver a poner una canción arranca al
 * instante y sin datos. Cada canción se guarda con su formato exacto (itag +
 * tamaño) en la clave, así nunca se mezclan pedazos de dos versiones distintas.
 */
@UnstableApi
final class AudioCache {
    static final String PREFS = "onda_audio_cache";
    static final int DEFAULT_LIMIT_MB = 1024;
    /**
     * Límite si el usuario no eligió otro, según el espacio libre: con mucho espacio caben más
     * canciones enteras en el teléfono (suenan al instante y aunque YouTube bloquee la red).
     * Pura: 4 GB con 32 GB libres o más, 2 GB con 8 GB o más; si no, 1 GB.
     */
    static int defaultLimitMb(long freeBytes) {
        long gb = 1024L * 1024L * 1024L;
        if (freeBytes >= 32 * gb) return 4096;
        if (freeBytes >= 8 * gb) return 2048;
        return DEFAULT_LIMIT_MB;
    }
    private static volatile int defaultLimit = -1;
    private static int defaultLimitMb(Context context) {
        int known = defaultLimit;
        if (known >= 0) return known;
        long free;
        try { free = new android.os.StatFs(context.getCacheDir().getPath()).getAvailableBytes(); }
        catch (RuntimeException unknown) { free = 0; }
        known = defaultLimitMb(free);
        defaultLimit = known;
        return known;
    }
    /** Rango que permite la barra de Configuraciones: 0 MB (sin caché) a 10.000 MB. */
    static final int MIN_LIMIT_MB = 0;
    static final int MAX_LIMIT_MB = 10000;
    private static final String KEY_PREFIX = "song:";

    private static SimpleCache cache;
    private static MutableLruEvictor evictor;

    private AudioCache() {}

    /** Etiqueta que viaja en {@code DataSpec.customData}: indica que ese pedido se cachea y con qué clave. */
    static final class Tag {
        final String cacheKey;
        Tag(String cacheKey) { this.cacheKey = cacheKey; }
    }

    static synchronized SimpleCache get(Context context) {
        if (cache == null) {
            Context app = context.getApplicationContext();
            evictor = new MutableLruEvictor(limitBytes(app));
            cache = new SimpleCache(new File(app.getCacheDir(), "audio-cache"), evictor, new StandaloneDatabaseProvider(app));
        }
        return cache;
    }

    /** Ajusta el límite pedido al rango 0–10.000 MB. */
    static int normalizeLimitMb(int mb) {
        return Math.max(MIN_LIMIT_MB, Math.min(MAX_LIMIT_MB, mb));
    }

    static long limitBytes(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return normalizeLimitMb(prefs.getInt("limitMb", defaultLimitMb(context))) * 1024L * 1024L;
    }

    /** Con el límite en 0 MB la caché queda apagada: no se escribe nada nuevo. */
    static boolean isEnabled(Context context) {
        return limitBytes(context) > 0;
    }

    static synchronized void setLimitMb(Context context, int mb) {
        int normalized = normalizeLimitMb(mb);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt("limitMb", normalized).apply();
        if (cache != null && evictor != null) evictor.setMaxBytes(cache, normalized * 1024L * 1024L);
    }

    /**
     * Clave de caché para una fuente resuelta, o null si no es seguro cachearla.
     * Solo se cachean URLs http(s) con itag y clen: así la clave identifica un
     * archivo exacto aunque la URL firmada caduque y cambie.
     */
    @Nullable static String cacheKey(String songKey, @Nullable String url) {
        if (songKey == null || songKey.isEmpty() || url == null) return null;
        Uri uri;
        try { uri = Uri.parse(url); } catch (Exception e) { return null; }
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) return null;
        String itag = query(uri, "itag"), clen = query(uri, "clen");
        return buildKey(songKey, itag, clen);
    }

    @Nullable static String buildKey(String songKey, @Nullable String itag, @Nullable String clen) {
        if (songKey == null || songKey.isEmpty() || itag == null || clen == null) return null;
        if (!itag.matches("\\d{1,4}") || !clen.matches("\\d{1,12}")) return null;
        return KEY_PREFIX + songKey + ":" + itag + ":" + clen;
    }

    @Nullable private static String query(Uri uri, String name) {
        try { return uri.getQueryParameter(name); } catch (Exception e) { return null; }
    }

    /** Clave de la versión de esta canción que está COMPLETA en la caché, o null. */
    @Nullable static synchronized String completeKey(Context context, String songKey) {
        if (songKey == null || songKey.isEmpty()) return null;
        SimpleCache c = get(context);
        String prefix = KEY_PREFIX + songKey + ":";
        for (String key : c.getKeys()) {
            if (!key.startsWith(prefix)) continue;
            long length = ContentMetadata.getContentLength(c.getContentMetadata(key));
            if (length > 0 && c.isCached(key, 0, length)) return key;
        }
        return null;
    }

    /** Canciones (su clave) que están COMPLETAS en la caché: suenan sin red y sin pedirle nada a YouTube. */
    static synchronized java.util.Set<String> completeSongKeys(Context context) {
        SimpleCache c = get(context);
        java.util.Set<String> songs = new java.util.HashSet<>();
        for (String key : c.getKeys()) {
            String song = songKeyOf(key);
            if (song == null) continue;
            long length = ContentMetadata.getContentLength(c.getContentMetadata(key));
            if (length > 0 && c.isCached(key, 0, length)) songs.add(song);
        }
        return songs;
    }

    /** La clave de canción dentro de una clave de caché («song:<canción>:<itag>:<clen>»); la canción puede llevar «:». */
    @Nullable static String songKeyOf(@Nullable String cacheKey) {
        if (cacheKey == null || !cacheKey.startsWith(KEY_PREFIX)) return null;
        String rest = cacheKey.substring(KEY_PREFIX.length());
        int clen = rest.lastIndexOf(':');
        int itag = clen <= 0 ? -1 : rest.lastIndexOf(':', clen - 1);
        return itag <= 0 ? null : rest.substring(0, itag);
    }

    static synchronized void remove(Context context, String cacheKey) {
        if (cacheKey == null) return;
        try { get(context).removeResource(cacheKey); } catch (Exception ignored) { /* se reintenta al próximo uso */ }
    }

    static synchronized long usedBytes(Context context) { return get(context).getCacheSpace(); }

    /** Canciones completas guardadas. */
    static synchronized int completeSongs(Context context) {
        SimpleCache c = get(context);
        int count = 0;
        for (String key : c.getKeys()) {
            if (!key.startsWith(KEY_PREFIX)) continue;
            long length = ContentMetadata.getContentLength(c.getContentMetadata(key));
            if (length > 0 && c.isCached(key, 0, length)) count++;
        }
        return count;
    }

    static synchronized void clear(Context context) {
        SimpleCache c = get(context);
        for (String key : new ArrayList<>(c.getKeys())) {
            try { c.removeResource(key); } catch (Exception ignored) { /* siguiente */ }
        }
    }

    static String describe(long bytes) {
        if (bytes >= 1024L * 1024L * 1024L) return String.format(Locale.US, "%.1f GB", bytes / (1024.0 * 1024.0 * 1024.0));
        return String.format(Locale.US, "%d MB", bytes / (1024L * 1024L));
    }

    /** LRU como el de Media3, pero con límite ajustable sin recrear la caché. */
    /**
     * LRU con margen libre. Antes, hacer lugar (borrar canciones viejas, y cada borrado toca la base
     * de datos de la caché) ocurría en el hilo que abre la canción, entre recibir la respuesta y leer
     * el primer byte: con la caché llena eso sumaba cientos de ms a cada arranque. Ahora se recorta
     * en segundo plano hasta dejar un margen libre, y abrir una canción solo borra si de verdad no
     * cabe. Los borrados siempre toman primero la caché y después este objeto, como SimpleCache.
     */
    static final class MutableLruEvictor implements CacheEvictor {
        static final long MAX_HEADROOM_BYTES = 64L * 1024L * 1024L;
        private static final java.util.concurrent.ThreadPoolExecutor TRIMMER = trimmer();
        private final NavigableSet<CacheSpan> spans = new TreeSet<>(MutableLruEvictor::compare);
        private final java.util.concurrent.Executor executor;
        private long maxBytes;
        private long currentSize;
        private boolean trimScheduled;

        MutableLruEvictor(long maxBytes) { this(maxBytes, TRIMMER); }
        MutableLruEvictor(long maxBytes, java.util.concurrent.Executor executor) { this.maxBytes = maxBytes; this.executor = executor; }

        private static java.util.concurrent.ThreadPoolExecutor trimmer() {
            java.util.concurrent.ThreadPoolExecutor executor = new java.util.concurrent.ThreadPoolExecutor(1, 1, 30, java.util.concurrent.TimeUnit.SECONDS,
                    new java.util.concurrent.LinkedBlockingQueue<>(), task -> {
                        Thread thread = new Thread(task, "onda-audio-cache-trim");
                        thread.setPriority(Thread.MIN_PRIORITY); thread.setDaemon(true); return thread;
                    });
            executor.allowCoreThreadTimeOut(true);
            return executor;
        }

        /** Margen que se deja libre: 1/8 del límite, como mucho 64 MB (varias canciones nuevas). */
        static long headroom(long maxBytes) { return Math.max(0, Math.min(MAX_HEADROOM_BYTES, maxBytes / 8)); }

        void setMaxBytes(Cache cache, long maxBytes) {
            synchronized (this) { this.maxBytes = maxBytes; }
            trimNow(cache);
        }
        synchronized long currentSize() { return currentSize; }

        @Override public boolean requiresCacheSpanTouches() { return true; }
        @Override public void onCacheInitialized() {}
        @Override public synchronized void onStartFile(Cache cache, String key, long position, long length) {
            // SimpleCache llama con la caché tomada: solo si de verdad no cabe se borra aquí.
            if (length != C.LENGTH_UNSET) removeAll(cache, pick(maxBytes, length));
            scheduleTrim(cache);
        }
        @Override public synchronized void onSpanAdded(Cache cache, CacheSpan span) {
            spans.add(span);
            currentSize += span.length;
            scheduleTrim(cache);
        }
        @Override public synchronized void onSpanRemoved(Cache cache, CacheSpan span) {
            if (spans.remove(span)) currentSize -= span.length;
        }
        @Override public synchronized void onSpanTouched(Cache cache, CacheSpan oldSpan, CacheSpan newSpan) {
            onSpanRemoved(cache, oldSpan);
            onSpanAdded(cache, newSpan);
        }

        /** Recorta hasta el límite menos el margen (fuera del candado de este objeto). */
        void trimNow(Cache cache) {
            List<CacheSpan> doomed;
            synchronized (this) { trimScheduled = false; doomed = pick(maxBytes - headroom(maxBytes), 0); }
            removeAll(cache, doomed);
        }
        private void scheduleTrim(Cache cache) {
            if (trimScheduled || currentSize <= maxBytes - headroom(maxBytes)) return;
            trimScheduled = true;
            try { executor.execute(() -> trimNow(cache)); }
            catch (RuntimeException rejected) { trimScheduled = false; }
        }
        private List<CacheSpan> pick(long limit, long requiredSpace) {
            List<CacheSpan> doomed = new ArrayList<>();
            long size = currentSize;
            for (CacheSpan span : spans) {
                if (size + requiredSpace <= limit) break;
                doomed.add(span);
                size -= span.length;
            }
            return doomed;
        }
        private static void removeAll(Cache cache, List<CacheSpan> doomed) {
            for (CacheSpan span : doomed) {
                try { cache.removeSpan(span); } catch (RuntimeException ignored) { /* ya no estaba */ }
            }
        }

        private static int compare(CacheSpan a, CacheSpan b) {
            long diff = a.lastTouchTimestamp - b.lastTouchTimestamp;
            if (diff == 0) return a.compareTo(b);
            return a.lastTouchTimestamp < b.lastTouchTimestamp ? -1 : 1;
        }
    }
}
