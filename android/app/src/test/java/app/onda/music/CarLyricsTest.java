package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.List;

import org.junit.Test;

public class CarLyricsTest {
    private static final long NOW = 1_000_000L;

    @Test public void syncedLyricsFollowThePlaybackPosition() {
        CarLyrics lyrics = CarLyrics.of(true, new long[] { 1_000, 4_000, 9_000 }, new String[] { "uno", "dos", "tres" }, NOW);
        assertEquals(-1, lyrics.indexAt(500, 60_000));
        assertEquals(0, lyrics.indexAt(1_000, 60_000));
        assertEquals(1, lyrics.indexAt(8_999, 60_000));
        assertEquals(2, lyrics.indexAt(120_000, 60_000));
    }

    @Test public void plainLyricsAdvanceProportionally() {
        CarLyrics lyrics = CarLyrics.of(true, new long[] { 0, 0, 0, 0 }, new String[] { "a", "b", "c", "d" }, NOW);
        assertFalse("sin marcas de tiempo no es sincronizada", lyrics.synced);
        assertEquals(0, lyrics.indexAt(0, 100_000));
        assertEquals(2, lyrics.indexAt(50_000, 100_000));
        assertEquals(3, lyrics.indexAt(100_000, 100_000));
        assertEquals(0, lyrics.indexAt(30_000, 0));
    }

    @Test public void disorderedTimesFallBackToPlainLyrics() {
        CarLyrics lyrics = CarLyrics.of(true, new long[] { 5_000, 1_000 }, new String[] { "a", "b" }, NOW);
        assertFalse(lyrics.synced);
    }

    @Test public void emptyLyricsAreMissingAndRetriedLater() {
        CarLyrics none = CarLyrics.of(false, new long[0], new String[0], NOW);
        assertTrue(none.missing);
        assertTrue(none.isEmpty());
        assertEquals(-1, none.indexAt(1_000, 10_000));
        assertFalse(none.shouldRetry(NOW + 60_000));
        assertTrue(none.shouldRetry(NOW + CarLyrics.MISSING_RETRY_MS + 1));
        CarLyrics some = CarLyrics.of(false, new long[] { 0 }, new String[] { "hola" }, NOW);
        assertFalse(some.shouldRetry(NOW + CarLyrics.MISSING_RETRY_MS * 10));
    }

    @Test public void wrapKeepsWordsWholeAndMarksTruncation() {
        assertEquals(Arrays.asList("Otro sunset", "bonito que veo", "en San Juan"), CarLyrics.wrap("Otro sunset bonito que veo en San Juan", 14, 3));
        List<String> cut = CarLyrics.wrap("uno dos tres cuatro cinco seis siete", 9, 2);
        assertEquals(2, cut.size());
        assertTrue(cut.get(1).endsWith("…"));
        assertTrue(CarLyrics.wrap("   ", 10, 2).isEmpty());
        for (String line : CarLyrics.wrap("supercalifragilisticoespialidoso corto", 10, 3)) assertTrue(line.length() <= 10);
    }
}
