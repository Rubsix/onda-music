package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class AudioCacheTest {
    @Test public void keyIdentifiesTheExactFileNotTheSignedUrl() {
        assertEquals("song:abc:251:3456789", AudioCache.buildKey("abc", "251", "3456789"));
        // Sin formato exacto no se cachea: mezclar pedazos de dos versiones rompería el audio.
        assertNull(AudioCache.buildKey("abc", null, "3456789"));
        assertNull(AudioCache.buildKey("abc", "251", null));
        assertNull(AudioCache.buildKey("", "251", "1"));
        assertNull(AudioCache.buildKey("abc", "25x", "1"));
    }

    @Test public void withPlentyOfFreeSpaceMoreWholeSongsFitOnThePhone() {
        long gb = 1024L * 1024L * 1024L;
        assertEquals(4096, AudioCache.defaultLimitMb(179 * gb));
        assertEquals(2048, AudioCache.defaultLimitMb(10 * gb));
        assertEquals(AudioCache.DEFAULT_LIMIT_MB, AudioCache.defaultLimitMb(3 * gb));
    }

    @Test public void limitIsClampedBetweenZeroAndTenThousandMb() {
        assertEquals(2048, AudioCache.normalizeLimitMb(2048));
        assertEquals(777, AudioCache.normalizeLimitMb(777));
        assertEquals(0, AudioCache.normalizeLimitMb(0));
        assertEquals(0, AudioCache.normalizeLimitMb(-1));
        assertEquals(10000, AudioCache.normalizeLimitMb(25000));
    }

    @Test public void theSongIsReadBackFromItsCacheKeyEvenWithColonsInside() {
        assertEquals("abc", AudioCache.songKeyOf(AudioCache.buildKey("abc", "251", "3456789")));
        assertEquals("yt:jNQXAC9IVRw", AudioCache.songKeyOf(AudioCache.buildKey("yt:jNQXAC9IVRw", "140", "12")));
        assertNull(AudioCache.songKeyOf("https://otra-cosa"));
        assertNull(AudioCache.songKeyOf("song:sin-formato"));
        assertNull(AudioCache.songKeyOf(null));
    }
}
