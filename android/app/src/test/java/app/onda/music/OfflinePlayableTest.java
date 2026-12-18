package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.junit.Test;

public class OfflinePlayableTest {
    private static final List<String> QUEUE = Arrays.asList("a", "b", "c", "d", "e");

    private static int next(int start, Set<String> saved, boolean wrap) {
        return OfflinePlayable.next(start, index -> index + 1 < QUEUE.size() ? index + 1 : wrap ? 0 : -1,
                index -> saved.contains(QUEUE.get(index)), OfflinePlayable.SCAN_LIMIT);
    }

    @Test public void skipsAheadToTheFirstSavedSong() {
        assertEquals(3, next(1, new HashSet<>(Arrays.asList("d", "e")), false));
    }

    @Test public void withoutRepeatItStopsAtTheEndOfTheQueue() {
        assertEquals(-1, next(3, new HashSet<>(Arrays.asList("a")), false));
    }

    @Test public void withRepeatItWrapsButNeverLandsOnTheSameSongAgain() {
        assertEquals(0, next(3, new HashSet<>(Arrays.asList("a")), true));
        assertEquals(-1, next(3, new HashSet<>(Arrays.asList("d")), true));
    }

    @Test public void theScanHasALimit() {
        assertEquals(-1, OfflinePlayable.next(0, index -> index + 1, index -> index == 10_000, OfflinePlayable.SCAN_LIMIT));
    }

    @Test public void aBlockedNetworkIsRecognisedWhereverTheErrorCarriesIt() {
        IOException wrapped = new IOException("Media3", AudioFailure.providerBlocked("extract"));
        assertTrue(SongResolver.isProviderBlocked(wrapped));
        IOException raced = new AudioFailure("extract", "AUDIO_TIMEOUT", "lento");
        raced.addSuppressed(AudioFailure.providerBlocked("extract"));
        assertTrue("la otra ruta de la carrera vio el bloqueo", SongResolver.isProviderBlocked(raced));
        assertFalse(SongResolver.isProviderBlocked(new AudioFailure("extract", "AUDIO_TIMEOUT", "lento")));
    }

    @Test public void onlyFailuresThatDoNotChangeInSecondsSkipMedia3Retries() {
        assertTrue(DefinitiveFailurePolicy.isDefinitive(new IOException(AudioFailure.providerBlocked("extract"))));
        assertTrue(DefinitiveFailurePolicy.isDefinitive(new AudioFailure("search", "AUDIO_NOT_FOUND", "no está")));
        assertFalse("un corte de red sí se reintenta", DefinitiveFailurePolicy.isDefinitive(new java.net.SocketTimeoutException()));
        assertFalse(DefinitiveFailurePolicy.isDefinitive(new AudioFailure("probe", "AUDIO_HTTP_403", "vencido", 403)));
    }
}
