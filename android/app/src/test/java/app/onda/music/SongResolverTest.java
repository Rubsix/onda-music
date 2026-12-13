package app.onda.music;
import org.junit.Test;
import static org.junit.Assert.*;

public class SongResolverTest {
    @Test public void onlyHttpsBackendOrigins() throws Exception {
        assertEquals("https://onda.example", SongResolver.validateBackend("https://onda.example/"));
        for (String invalid : new String[] { "http://onda.example", "https://localhost", "https://127.0.0.1", "https://onda.local", "https://user:secret@onda.example", "https://onda.example/api", "https://onda.example?token=secret", "https://onda.example#fragment" }) {
            try { SongResolver.validateBackend(invalid); fail("Accepted invalid server: " + invalid); } catch (java.io.IOException expected) { }
        }
    }
    @Test public void noCleartextOrLocalFilesAsRemoteAudio() throws Exception {
        assertEquals("https://media.example/audio", SongResolver.validateAudioUrl("https://media.example/audio"));
        for (String invalid : new String[] { "file:///etc/passwd", "http://media.example/audio", "javascript:alert(1)", "https://user:secret@media.example/audio" }) {
            try { SongResolver.validateAudioUrl(invalid); fail("Accepted invalid audio"); } catch (java.io.IOException expected) { }
        }
    }
    @Test public void searchFallsBackFromAlbumToReorderedTitleAndArtist() {
        java.util.List<String> queries = SongResolver.searchQueries("Cuesta abajo", "Morat", "Lados B");
        assertEquals("Morat Cuesta abajo Lados B", queries.get(0));
        assertEquals("Morat Cuesta abajo", queries.get(1));
        assertEquals("Cuesta abajo Morat", queries.get(2));
    }
    @Test public void validatesMimeRatherThanAcceptingHtml() {
        assertTrue(SongResolver.isAudioMime("audio/mp4; codecs=mp4a.40.2"));
        assertTrue(SongResolver.isAudioMime("audio/webm"));
        assertFalse(SongResolver.isAudioMime("text/html"));
        assertFalse(SongResolver.isAudioMime("application/json"));
    }
    @Test public void filenamesNeverContainTrackKeysOrPaths() {
        String key = "../../Artist/Track:ñ";
        assertTrue(DownloadStore.hash(key).matches("[a-f0-9]{64}"));
        assertEquals(DownloadStore.hash(key), DownloadStore.hash(key));
        assertFalse(DownloadStore.workName(key).contains("/"));
        assertNotEquals(DownloadStore.hash(key), DownloadStore.hash("other"));
    }
    @Test public void freshVerifiedSourcesSkipThePlaybackProbe() {
        long now = System.currentTimeMillis();
        // Sin verificar o sin caché: el probe sigue siendo obligatorio.
        assertFalse(SongResolver.probeSkippable(true, false, false, 0, now));
        assertFalse(SongResolver.probeSkippable(false, false, true, now, now));
        // Verificada hace segundos (p. ej. por la precarga): el play empieza sin ese viaje.
        assertTrue(SongResolver.probeSkippable(true, false, true, now, now));
        assertTrue(SongResolver.probeSkippable(true, false, true, now - 89_000, now));
        // Precargada al empezar la canción anterior (minutos antes): tampoco repite el probe.
        assertTrue(SongResolver.probeSkippable(true, false, true, now - 5 * 60_000, now));
        // Caducado el sello (20 min) u offline: vuelve a necesitar la red / no aplica.
        assertFalse(SongResolver.probeSkippable(true, false, true, now - SongResolver.PROBE_SKIP_WINDOW_MS, now));
        assertFalse(SongResolver.probeSkippable(true, true, true, now, now));
        // Sello imposible (futuro) se acepta como fresco: los relojes raros no bloquean música.
        assertTrue(SongResolver.probeSkippable(true, false, true, now + 10_000, now));
    }
}
