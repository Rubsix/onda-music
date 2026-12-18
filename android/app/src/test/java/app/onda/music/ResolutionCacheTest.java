package app.onda.music;

import org.junit.Test;
import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import static org.junit.Assert.*;

public class ResolutionCacheTest {
    private static final class Value { final long expires; Value(long expires) { this.expires = expires; } }
    @Test public void cachedSongDoesNotRunSearchExtractionOrProbeAgain() throws Exception {
        AtomicLong clock = new AtomicLong(0); AtomicInteger requests = new AtomicInteger();
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, clock::get);
        ResolutionCache.Lookup<Value> first = cache.getWithStatus("song", () -> { requests.incrementAndGet(); return new Value(100); });
        ResolutionCache.Lookup<Value> second = cache.getWithStatus("song", () -> { fail("Repeated network extraction"); return null; });
        assertFalse(first.cacheHit); assertFalse(first.joinedFlight);
        assertTrue(second.cacheHit); assertFalse(second.joinedFlight);
        assertSame(first.value, second.value);
        assertEquals(1, requests.get()); assertEquals(1, cache.hits.get());
    }
    @Test public void aLinkSavedOnThePhoneIsReusedWithoutAskingYoutubeAgain() throws Exception {
        AtomicLong clock = new AtomicLong(0);
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, clock::get);
        Value saved = new Value(100);
        cache.seed("song", saved);
        ResolutionCache.Lookup<Value> lookup = cache.getWithStatus("song", () -> { fail("Pidió el enlace aunque ya estaba guardado"); return null; });
        assertSame(saved, lookup.value);
        assertTrue(lookup.cacheHit);
    }

    @Test public void seedingNeverReplacesAFresherLinkNorKeepsAnExpiredOne() throws Exception {
        AtomicLong clock = new AtomicLong(50);
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, clock::get);
        Value fresh = cache.get("song", () -> new Value(500));
        cache.seed("song", new Value(100));
        assertSame(fresh, cache.peek("song"));
        cache.seed("old", new Value(10));
        assertNull("un enlace vencido no se siembra", cache.peek("old"));
    }

    @Test public void expiredUrlIsNotReused() throws Exception {
        AtomicLong clock = new AtomicLong(0); ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, clock::get);
        Value old = cache.get("song", () -> new Value(100)); clock.set(101);
        assertNotSame(old, cache.get("song", () -> new Value(200)));
    }
    @Test public void duplicateForegroundAndBackgroundRequestsAreJoined() throws Exception {
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, () -> 0);
        AtomicInteger requests = new AtomicInteger(); CountDownLatch started = new CountDownLatch(1), finish = new CountDownLatch(1);
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<ResolutionCache.Lookup<Value>> background = threads.submit(() -> cache.getWithStatus("song", () -> { requests.incrementAndGet(); started.countDown(); try { finish.await(3, TimeUnit.SECONDS); } catch (InterruptedException error) { throw new IOException(error); } return new Value(100); }));
            assertTrue(started.await(3, TimeUnit.SECONDS));
            Future<ResolutionCache.Lookup<Value>> foreground = threads.submit(() -> cache.getWithStatus("song", () -> { requests.incrementAndGet(); return new Value(100); }));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (cache.joins.get() == 0 && System.nanoTime() < deadline) Thread.yield();
            assertEquals(1L, cache.joins.get());
            finish.countDown();
            ResolutionCache.Lookup<Value> backgroundResult = background.get(3, TimeUnit.SECONDS);
            ResolutionCache.Lookup<Value> foregroundResult = foreground.get(3, TimeUnit.SECONDS);
            assertSame(backgroundResult.value, foregroundResult.value);
            assertFalse(backgroundResult.cacheHit); assertFalse(backgroundResult.joinedFlight);
            assertFalse(foregroundResult.cacheHit); assertTrue(foregroundResult.joinedFlight);
            assertEquals(1, requests.get());
        } finally { finish.countDown(); threads.shutdownNow(); }
    }
    @Test public void failuresAreNotRememberedAsAPlayableUrl() throws Exception {
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, () -> 0);
        try { cache.get("song", () -> { throw new IOException("no audio"); }); fail(); } catch (IOException expected) { }
        assertNotNull(cache.get("song", () -> new Value(100)));
    }
    @Test public void anInvalidatedInFlightUrlCannotRepopulateTheCache() throws Exception {
        ResolutionCache<Value> cache = new ResolutionCache<>(3, value -> value.expires, () -> 0);
        CountDownLatch started = new CountDownLatch(1), finish = new CountDownLatch(1); ExecutorService threads = Executors.newSingleThreadExecutor();
        try {
            Future<Value> old = threads.submit(() -> cache.get("song", () -> { started.countDown(); try { finish.await(3, TimeUnit.SECONDS); } catch (InterruptedException error) { throw new IOException(error); } return new Value(100); }));
            assertTrue(started.await(3, TimeUnit.SECONDS)); cache.forget("song"); finish.countDown(); old.get(3, TimeUnit.SECONDS); assertNull(cache.peek("song"));
        } finally { finish.countDown(); threads.shutdownNow(); }
    }
    @Test public void oldestEntriesAreEvictedWithoutClearingEverySong() throws Exception {
        ResolutionCache<Value> cache = new ResolutionCache<>(2, value -> value.expires, () -> 0);
        cache.get("a", () -> new Value(100)); cache.get("b", () -> new Value(100)); cache.peek("a"); cache.get("c", () -> new Value(100));
        assertEquals(2, cache.size()); assertNull(cache.peek("b")); assertNotNull(cache.peek("a"));
    }
    @Test public void updatingAnEntryChangesItsValueButNotItsPlaceInTheQueue() throws Exception {
        ResolutionCache<String> values = new ResolutionCache<>(5, value -> Long.MAX_VALUE);
        values.get("a", () -> "enlace-a");
        assertEquals(1, values.update(value -> value.equals("enlace-a") ? "enlace-a verificado" : value));
        assertEquals("enlace-a verificado", values.peek("a"));
        assertEquals("sin cambios no cuenta nada", 0, values.update(value -> value));

        ResolutionCache<String> order = new ResolutionCache<>(2, value -> Long.MAX_VALUE);
        order.get("a", () -> "enlace-a");
        order.get("b", () -> "enlace-b");
        order.update(value -> value + "!");
        order.get("c", () -> "enlace-c");
        assertNull("actualizar «a» no la vuelve reciente: sale primero al llenarse", order.peek("a"));
        assertEquals("enlace-b!", order.peek("b"));
    }
}
