package app.onda.music;

import org.junit.Test;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.stream.AudioStream;
import java.net.SocketTimeoutException;
import static org.junit.Assert.*;

public class YoutubeExtractorTest {
    @Test public void ranksCompatibleRealAudioFormats() {
        AudioStream mp4 = new AudioStream.Builder().setId("140").setContent("https://media.example/audio", true).setMediaFormat(MediaFormat.M4A).setAverageBitrate(128).build();
        AudioStream opus = new AudioStream.Builder().setId("251").setContent("https://media.example/audio", true).setMediaFormat(MediaFormat.WEBMA).setAverageBitrate(160).build();
        assertTrue(YoutubeExtractor.score(mp4) > YoutubeExtractor.score(opus));
    }
    @Test public void titleArtistAndDurationMustMatch() {
        assertTrue(SongScorer.accepts(SongScorer.score("Canción", "Artista", 180000, "Artista - Canción (Audio)", "Artista", 180000)));
        assertFalse(SongScorer.accepts(SongScorer.score("Canción", "Artista", 180000, "Otra música", "Otro", 180000)));
        assertFalse(SongScorer.accepts(SongScorer.score("Canción", "Artista", 180000, "Artista - Canción", "Artista", 3600000)));
    }
    @Test public void extractsOnlyValidVideoIds() {
        assertEquals("jNQXAC9IVRw", YoutubeExtractor.videoId("https://www.youtube.com/watch?v=jNQXAC9IVRw&feature=share"));
        assertEquals("", YoutubeExtractor.videoId("https://www.youtube.com/watch?v=bad"));
    }
    @Test public void diagnosticsNeverCopyInternalUrlOrSecrets() {
        AudioFailure failure = AudioFailure.from(new java.io.IOException("https://private.example/?secret=never-copy"), "extract");
        assertFalse(failure.getMessage().contains("private.example")); assertFalse(failure.getMessage().contains("never-copy"));
        assertEquals("AUDIO_TIMEOUT", AudioFailure.from(new SocketTimeoutException(), "extract").code);
    }
    @Test public void aGenericCdnMimeIsNotAutomaticallyRejected() {
        assertTrue(AudioHttp.genericMime("application/octet-stream"));
        assertFalse(AudioHttp.genericMime("text/html"));
        assertFalse(AudioHttp.genericMime("application/json"));
    }
}
