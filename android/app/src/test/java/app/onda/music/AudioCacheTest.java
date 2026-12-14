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

    @Test public void limitOnlyAcceptsOfferedSizes() {
        assertEquals(2048, AudioCache.normalizeLimitMb(2048));
        assertEquals(AudioCache.DEFAULT_LIMIT_MB, AudioCache.normalizeLimitMb(777));
        assertEquals(AudioCache.DEFAULT_LIMIT_MB, AudioCache.normalizeLimitMb(-1));
    }
}
