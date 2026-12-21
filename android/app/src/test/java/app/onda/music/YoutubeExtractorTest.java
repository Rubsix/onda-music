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
    @Test public void theShortRouteKeepsOnlyDirectOriginalAudioWithMp4First() throws Exception {
        com.grack.nanojson.JsonObject response = com.grack.nanojson.JsonParser.object().from("{\"streamingData\":{\"adaptiveFormats\":["
                + "{\"itag\":137,\"mimeType\":\"video/mp4; codecs=\\\"avc1\\\"\",\"url\":\"https://rr1.googlevideo.com/v\"},"
                + "{\"itag\":251,\"mimeType\":\"audio/webm; codecs=\\\"opus\\\"\",\"bitrate\":160000,\"url\":\"https://rr1.googlevideo.com/a251?n=x\"},"
                + "{\"itag\":140,\"mimeType\":\"audio/mp4; codecs=\\\"mp4a.40.2\\\"\",\"bitrate\":130000,\"averageBitrate\":129000,\"url\":\"https://rr1.googlevideo.com/a140?n=x\"},"
                + "{\"itag\":141,\"mimeType\":\"audio/mp4\",\"bitrate\":256000,\"drmFamilies\":[\"WIDEVINE\"],\"url\":\"https://rr1.googlevideo.com/drm\"},"
                + "{\"itag\":139,\"mimeType\":\"audio/mp4\",\"bitrate\":48000,\"signatureCipher\":\"s=abc&url=https%3A%2F%2Frr1.googlevideo.com%2Fc\"},"
                + "{\"itag\":140,\"mimeType\":\"audio/mp4\",\"bitrate\":999000,\"audioTrack\":{\"audioIsDefault\":false},\"url\":\"https://rr1.googlevideo.com/dub\"}"
                + "]}}");
        java.util.List<SongResolver.Source> sources = YoutubeExtractor.quickCandidates("jNQXAC9IVRw", response, "CPN123", url -> url.replace("n=x", "n=fixed"));
        assertEquals(2, sources.size());
        assertEquals("https://rr1.googlevideo.com/a140?n=fixed&cpn=CPN123", sources.get(0).url);
        assertEquals("audio/mp4", sources.get(0).mime);
        assertEquals("newpipe-quick", sources.get(0).provider);
        assertEquals("https://rr1.googlevideo.com/a251?n=fixed&cpn=CPN123", sources.get(1).url);
    }
    @Test public void anAgeRestrictedSongIsNotReportedAsABlockedNetwork() {
        // Respuestas reales de YouTube (19-dic-2026): el mismo estado por dos motivos distintos.
        assertEquals("AUDIO_AGE_RESTRICTED", YoutubeExtractor.refusal("LOGIN_REQUIRED", "Inicia sesión y confirma tu edad").code);
        assertEquals("AUDIO_AGE_RESTRICTED", YoutubeExtractor.refusal("LOGIN_REQUIRED", "Este vídeo puede ser inadecuado para algunos usuarios.").code);
        assertEquals("AUDIO_PROVIDER_BLOCKED", YoutubeExtractor.refusal("LOGIN_REQUIRED", "Inicia sesión para confirmar que no eres un bot").code);
        assertEquals("AUDIO_PROVIDER_BLOCKED", YoutubeExtractor.refusal("LOGIN_REQUIRED", "Sign in to confirm you’re not a bot").code);
        assertEquals("sin motivo se mantiene la lectura prudente", "AUDIO_PROVIDER_BLOCKED", YoutubeExtractor.refusal("LOGIN_REQUIRED", "").code);
        assertEquals("AUDIO_UNAVAILABLE", YoutubeExtractor.refusal("UNPLAYABLE", "No disponible").code);
    }
    @Test public void newPipeNoticesInSpanishAreUnderstood() {
        assertEquals("AUDIO_AGE_RESTRICTED", AudioFailure.from(new Exception("Got error LOGIN_REQUIRED: \"Inicia sesión y confirma tu edad\""), "extract").code);
        assertEquals("AUDIO_PROVIDER_BLOCKED", AudioFailure.from(new Exception("Got error LOGIN_REQUIRED: \"Inicia sesión para confirmar que no eres un bot\""), "extract").code);
    }
    @Test public void anAgeRestrictionIsDefinitiveButDoesNotBlockTheProvider() {
        Exception wrapped = new java.io.IOException("Media3", AudioFailure.ageRestricted("extract"));
        assertTrue(AudioFailure.isAgeRestricted(wrapped));
        assertTrue(DefinitiveFailurePolicy.isDefinitive(wrapped));
        assertFalse(SongResolver.isProviderBlocked(wrapped));
        assertFalse(AudioFailure.isNotFound(wrapped));
    }
    @Test public void aResponseWithoutDirectAudioGivesNoShortRouteCandidates() throws Exception {
        com.grack.nanojson.JsonObject empty = com.grack.nanojson.JsonParser.object().from("{\"playabilityStatus\":{\"status\":\"LOGIN_REQUIRED\"}}");
        assertTrue(YoutubeExtractor.quickCandidates("jNQXAC9IVRw", empty, "CPN", url -> url).isEmpty());
    }
}
