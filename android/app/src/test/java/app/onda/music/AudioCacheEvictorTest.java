package app.onda.music;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.cache.Cache;
import androidx.media3.datasource.cache.CacheSpan;
import org.junit.Test;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

@UnstableApi
public class AudioCacheEvictorTest {
    private static final long MB = 1024L * 1024L;

    /** Caché falsa: como SimpleCache, al borrar un trozo avisa al recortador. */
    private static Cache cacheFor(AudioCache.MutableLruEvictor[] evictor, List<String> removed) {
        return (Cache) java.lang.reflect.Proxy.newProxyInstance(Cache.class.getClassLoader(), new Class<?>[] { Cache.class }, (proxy, method, args) -> {
            if (method.getName().equals("removeSpan")) {
                CacheSpan span = (CacheSpan) args[0];
                removed.add(span.key);
                evictor[0].onSpanRemoved((Cache) proxy, span);
                return null;
            }
            throw new UnsupportedOperationException(method.getName());
        });
    }
    private static CacheSpan span(String key, long length, long touched) { return new CacheSpan(key, 0, length, touched, null); }

    @Test public void startingASongWhenThereIsRoomDeletesNothingOnThePlaybackThread() {
        List<Runnable> scheduled = new ArrayList<>();
        AudioCache.MutableLruEvictor[] evictor = { new AudioCache.MutableLruEvictor(1024 * MB, scheduled::add) };
        List<String> removed = new ArrayList<>();
        Cache cache = cacheFor(evictor, removed);
        for (int i = 0; i < 100; i++) evictor[0].onSpanAdded(cache, span("viejo-" + i, 10 * MB, i));
        evictor[0].onSpanAdded(cache, span("ultima", 2 * MB, 1000));
        assertTrue("al pasar el margen no se borra en el momento", removed.isEmpty());
        assertEquals(1, scheduled.size());
        scheduled.get(0).run();
        long target = 1024 * MB - AudioCache.MutableLruEvictor.headroom(1024 * MB);
        assertTrue(evictor[0].currentSize() <= target);
        assertEquals("se borra lo menos usado primero", "viejo-0", removed.get(0));
        removed.clear();
        evictor[0].onStartFile(cache, "nueva", 0, 5 * MB);
        assertTrue("con margen libre, abrir una canción no borra nada", removed.isEmpty());
    }

    @Test public void ifTheNewSongReallyDoesNotFitTheOldestGoesRightAway() {
        AudioCache.MutableLruEvictor[] evictor = { new AudioCache.MutableLruEvictor(100 * MB, task -> { }) };
        List<String> removed = new ArrayList<>();
        Cache cache = cacheFor(evictor, removed);
        for (int i = 0; i < 10; i++) evictor[0].onSpanAdded(cache, span("s" + i, 10 * MB, i));
        evictor[0].onStartFile(cache, "nueva", 0, 15 * MB);
        assertEquals(java.util.Arrays.asList("s0", "s1"), removed);
        assertTrue(evictor[0].currentSize() + 15 * MB <= 100 * MB);
    }

    @Test public void loweringTheLimitTrimsAtOnce() {
        AudioCache.MutableLruEvictor[] evictor = { new AudioCache.MutableLruEvictor(1024 * MB, task -> { }) };
        List<String> removed = new ArrayList<>();
        Cache cache = cacheFor(evictor, removed);
        for (int i = 0; i < 20; i++) evictor[0].onSpanAdded(cache, span("s" + i, 10 * MB, i));
        evictor[0].setMaxBytes(cache, 100 * MB);
        assertTrue(evictor[0].currentSize() <= 100 * MB - AudioCache.MutableLruEvictor.headroom(100 * MB));
        assertEquals("s0", removed.get(0));
    }

    @Test public void theFreeMarginIsAnEighthUpTo64Mb() {
        assertEquals(64 * MB, AudioCache.MutableLruEvictor.headroom(1024 * MB));
        assertEquals(64 * MB, AudioCache.MutableLruEvictor.headroom(10_000 * MB));
        assertEquals(25 * MB, AudioCache.MutableLruEvictor.headroom(200 * MB));
        assertEquals(0, AudioCache.MutableLruEvictor.headroom(0));
    }
}
