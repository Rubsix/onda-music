package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class FirstPlayLatencyTest {
    private static final long NOW = 1_800_000_000_000L;

    @Test public void signedLinksAreKeptNearlyAsLongAsYoutubeHonoursThem() {
        // Un enlace de ~6 h se guarda 5 h: si YouTube bloquea la red, lo ya preparado sigue sonando.
        long sixHours = NOW / 1000 + 6 * 3600;
        assertEquals(NOW + 5 * 3600_000L, SongResolver.expiryAt(sixHours, NOW));
        long fiveAndAHalf = NOW / 1000 + 5 * 3600 + 1800;
        assertEquals("siempre 30 min antes de que venza", NOW + 5 * 3600_000L, SongResolver.expiryAt(fiveAndAHalf, NOW));
    }

    @Test public void linksAreDroppedHalfAnHourBeforeTheyExpire() {
        long inOneHour = NOW / 1000 + 3600;
        assertEquals(NOW + 30 * 60_000L, SongResolver.expiryAt(inOneHour, NOW));
    }

    @Test public void linksWithoutExpiryKeepTheConservativeTenMinutes() {
        assertEquals(NOW + 10 * 60_000L, SongResolver.expiryAt(null, NOW));
    }

    @Test public void theShortRouteGetsAHeadStartBeforeTheFullExtractorJoins() {
        assertTrue(SongResolver.QUICK_HEDGE_MS >= 500 && SongResolver.QUICK_HEDGE_MS <= 1500);
    }

    @Test public void resolutionCacheCanBeEmptiedWhenTheNetworkChanges() {
        ResolutionCache<String> cache = new ResolutionCache<>(10, value -> Long.MAX_VALUE, () -> NOW);
        try { cache.getWithStatus("a", () -> "x"); } catch (Exception error) { fail(error.toString()); }
        assertEquals(1, cache.size());
        cache.clear();
        assertEquals(0, cache.size());
    }
    @Test public void aSongThatIsNotOnYoutubeIsRecognisedThroughMedia3Wrapping() {
        AudioFailure missing = new AudioFailure("search", "AUDIO_NOT_FOUND", "No está.");
        Exception wrapped = new RuntimeException("Source error", new java.io.IOException("resolve", missing));
        assertTrue(AudioFailure.isNotFound(wrapped));
        assertFalse("un corte de red no salta canciones", AudioFailure.isNotFound(new RuntimeException(new AudioFailure("search", "AUDIO_TIMEOUT", "Lento."))));
        assertFalse(AudioFailure.isNotFound(null));
    }

    @Test public void missingSongsAreRememberedForHalfAnHourOnly() {
        String song = "fingerprint-missing-song";
        assertFalse(SongResolver.knownMissing(song, NOW));
        SongResolver.rememberMissing(song, NOW);
        assertTrue(SongResolver.knownMissing(song, NOW + 29 * 60_000L));
        assertFalse(SongResolver.knownMissing(song, NOW + 31 * 60_000L));
    }

    @Test public void whenYoutubeBlocksTheNetworkThatIsTheReasonReported() {
        AudioFailure blocked = AudioFailure.providerBlocked("extract");
        AudioFailure generic = AudioFailure.from(new java.io.IOException("x"), "extract");
        assertTrue(AudioFailure.rank(blocked) > AudioFailure.rank(generic));
        // Dice qué pasa y qué sí funciona (lo guardado), sin pedirle nada al usuario.
        assertTrue(blocked.getMessage().contains("YouTube está bloqueando esta red"));
        assertTrue(blocked.getMessage().contains("Lo guardado en el teléfono sí suena"));
    }

    @Test public void prefetchesPauseForAFewMinutesWhileYoutubeBlocksTheNetwork() {
        SongResolver.clearProviderBlocked();
        assertFalse(SongResolver.providerBlockedNow(NOW));
        SongResolver.noteProviderBlocked(NOW);
        assertTrue(SongResolver.providerBlockedNow(NOW + 60_000L));
        assertFalse(SongResolver.providerBlockedNow(NOW + SongResolver.BLOCKED_BACKOFF_MS + 1));
        SongResolver.noteProviderBlocked(NOW);
        SongResolver.clearProviderBlocked();
        assertFalse("un audio conseguido o un cambio de red lo levanta", SongResolver.providerBlockedNow(NOW + 1));
    }

    @Test public void theRaceReportsTheBlockEvenIfTheOtherRouteFailedDifferently() throws Exception {
        java.util.concurrent.ExecutorService workers = java.util.concurrent.Executors.newCachedThreadPool();
        try {
            new HedgedResolver<String>(workers).resolve(() -> { throw new java.io.IOException("sin enlace"); },
                    () -> { throw AudioFailure.providerBlocked("extract"); }, 10, 2000);
            fail();
        } catch (AudioFailure expected) { assertEquals("AUDIO_PROVIDER_BLOCKED", expected.code); }
        finally { workers.shutdownNow(); }
    }

    @Test public void theLogKeepsTheRealCauseWithoutLinks() {
        Exception inner = new IllegalStateException("fallo en https://rr1---sn.googlevideo.com/videoplayback?sig=SECRETO&x=1 al leer");
        AudioFailure mapped = AudioFailure.from(new RuntimeException("envoltorio", inner), "extract");
        assertEquals("AUDIO_EXTRACTION", mapped.code);
        String text = AudioFailure.describe(mapped);
        assertTrue(text, text.contains("IllegalStateException"));
        assertFalse("sin enlaces firmados en el registro", text.contains("SECRETO") || text.contains("googlevideo"));
    }

    @Test public void whenBothRoutesFailTheLogShowsBoth() throws Exception {
        java.util.concurrent.ExecutorService workers = java.util.concurrent.Executors.newCachedThreadPool();
        try {
            new HedgedResolver<String>(workers).resolve(() -> { throw new java.io.IOException("ruta rapida"); },
                    () -> { throw new java.io.IOException("ruta completa"); }, 10, 2000);
            fail();
        } catch (java.io.IOException expected) {
            String text = AudioFailure.describe(expected);
            assertTrue(text, text.contains("ruta rapida") && text.contains("ruta completa"));
        } finally { workers.shutdownNow(); }
    }

    @Test public void aJustExtractedLinkStartsWithoutTheExtraProbeLikeTheOptimisticStart() {
        assertTrue(SongResolver.freshLinkSkipsProbe(true, false, true, NOW - 2_000, NOW));
        assertFalse("un enlace de hace minutos se verifica", SongResolver.freshLinkSkipsProbe(true, false, true, NOW - SongResolver.FRESH_LINK_MS - 1, NOW));
        assertFalse("el deck del crossfade y los reintentos verifican", SongResolver.freshLinkSkipsProbe(true, false, false, NOW - 2_000, NOW));
        assertFalse("sin unión a una precarga no aplica", SongResolver.freshLinkSkipsProbe(false, false, true, NOW - 2_000, NOW));
        assertFalse(SongResolver.freshLinkSkipsProbe(true, true, true, NOW - 2_000, NOW));
        assertFalse(SongResolver.freshLinkSkipsProbe(true, false, true, 0, NOW));
    }

    @Test public void aLinkThatOpenedFineCountsAsVerifiedAndSkipsTheNextProbe() {
        String url = "https://rr1---sn-a.googlevideo.com/videoplayback?expire=9999999999&itag=251";
        SongResolver.Source played = new SongResolver.Source(new SongResolver.Source("abcdefghijk", url, "audio/webm"), java.util.Collections.emptyMap(), "quick-unprobed");
        assertFalse(played.verified);
        SongResolver.Source confirmed = SongResolver.confirmedIfSame(played, url);
        assertTrue(confirmed.verified);
        assertTrue(confirmed.verifiedAtMs > 0);
        assertEquals(played.extractedAtMs, confirmed.extractedAtMs);
        assertTrue("al volver a esa canción no hace falta la conexión de prueba",
                SongResolver.probeSkippable(true, false, confirmed.verified, confirmed.verifiedAtMs, System.currentTimeMillis()));
        assertSame("otro enlace no se toca", played, SongResolver.confirmedIfSame(played, url + "&otro=1"));
        assertSame("lo ya verificado no cambia su sello", confirmed, SongResolver.confirmedIfSame(confirmed, url));
    }

    @Test public void copiesOfASourceKeepWhenItWasExtracted() {
        SongResolver.Source source = new SongResolver.Source("abcdefghijk", "https://rr1---sn-a.googlevideo.com/videoplayback?expire=9999999999", "audio/mp4");
        SongResolver.Source copy = new SongResolver.Source(source, java.util.Collections.emptyMap(), "quick-unprobed");
        assertEquals(source.extractedAtMs, copy.extractedAtMs);
        assertEquals(source.extractedAtMs, copy.markVerified().extractedAtMs);
    }

}
