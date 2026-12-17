package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class FirstPlayLatencyTest {
    private static final long NOW = 1_800_000_000_000L;

    @Test public void signedLinksAreKeptHoursInsteadOfTenMinutes() {
        long sixHours = NOW / 1000 + 6 * 3600;
        assertEquals(NOW + 3 * 3600_000L, SongResolver.expiryAt(sixHours, NOW));
    }

    @Test public void linksAreDroppedHalfAnHourBeforeTheyExpire() {
        long inOneHour = NOW / 1000 + 3600;
        assertEquals(NOW + 30 * 60_000L, SongResolver.expiryAt(inOneHour, NOW));
    }

    @Test public void linksWithoutExpiryKeepTheConservativeTenMinutes() {
        assertEquals(NOW + 10 * 60_000L, SongResolver.expiryAt(null, NOW));
    }

    @Test public void theClientThatDeliversDirectAudioIsAskedFirstAndAllAreKept() {
        assertEquals("VISIONOS", NativeYoutube.FAST_CLIENTS[0][0]);
        assertEquals(3, NativeYoutube.FAST_CLIENTS.length);
    }

    @Test public void resolutionCacheCanBeEmptiedWhenTheNetworkChanges() {
        ResolutionCache<String> cache = new ResolutionCache<>(10, value -> Long.MAX_VALUE, () -> NOW);
        try { cache.getWithStatus("a", () -> "x"); } catch (Exception error) { fail(error.toString()); }
        assertEquals(1, cache.size());
        cache.clear();
        assertEquals(0, cache.size());
    }
}
