package app.onda.music;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.schabi.newpipe.extractor.downloader.Request;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import static org.junit.Assert.*;

/** YouTube reparte a veces una identidad cuyos enlaces se cortan: no puede quedarse una hora. */
public class WorkingIdentityTest {
    private int identities, extractions, checks;
    private final ExtractorDownloader downloader = new ExtractorDownloader(url -> {
        identities++;
        byte[] body = ("{\"responseContext\":{\"visitorData\":\"identidad-" + identities + "\"}}").getBytes(StandardCharsets.UTF_8);
        return new HttpURLConnection(url) {
            @Override public void connect() {}
            @Override public void disconnect() {}
            @Override public boolean usingProxy() { return false; }
            @Override public int getResponseCode() { return 200; }
            @Override public String getResponseMessage() { return "OK"; }
            @Override public String getContentEncoding() { return null; }
            @Override public Map<String, List<String>> getHeaderFields() { return Collections.emptyMap(); }
            @Override public InputStream getInputStream() { return new ByteArrayInputStream(body); }
            @Override public OutputStream getOutputStream() { return new ByteArrayOutputStream(); }
        };
    });
    @Before public void reset() { ExtractorDownloader.forgetVisitors(); YoutubeExtractor.identityChanges = new RequestBudget(4, 20); }
    @After public void clean() { reset(); }

    /** Como NewPipe: pide (o reutiliza) la identidad y devuelve un enlace hecho con ella. */
    private List<SongResolver.Source> extract() throws IOException {
        extractions++;
        byte[] client = "{\"context\":{\"client\":{\"clientName\":\"VISIONOS\",\"clientVersion\":\"1.04\"}}}".getBytes(StandardCharsets.UTF_8);
        String body;
        try { body = downloader.execute(Request.newBuilder().post("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false", client).build()).responseBody(); }
        catch (Exception error) { throw new IOException(error); }
        String identity = body.replaceAll(".*(identidad-[0-9]+).*", "$1");
        return Collections.singletonList(new SongResolver.Source("jNQXAC9IVRw", "https://rr1.googlevideo.com/" + identity, "audio/mp4", "newpipe-quick", Collections.emptyMap()));
    }
    private String play(YoutubeExtractor.CutCheck check) throws IOException {
        return YoutubeExtractor.withWorkingIdentity(this::extract, source -> { checks++; return check.cutsOff(source); }).get(0).url;
    }

    @Test public void aGoodIdentityIsCheckedOnlyOnce() throws Exception {
        for (int song = 0; song < 5; song++) assertTrue(play(source -> false).endsWith("identidad-1"));
        assertEquals(1, checks); assertEquals(1, identities); assertEquals(5, extractions);
    }
    @Test public void anIdentityWhoseLinksAreCutIsReplacedBeforePlaying() throws Exception {
        YoutubeExtractor.CutCheck firstIsBad = source -> source.url.endsWith("identidad-1");
        assertTrue(play(firstIsBad).endsWith("identidad-2"));
        assertTrue("la siguiente canción sigue con la buena", play(firstIsBad).endsWith("identidad-2"));
        assertEquals(2, checks); assertEquals(2, identities);
    }
    @Test public void withoutAClearAnswerTheLinkIsUsedAndCheckedAgainLater() throws Exception {
        assertTrue(play(source -> null).endsWith("identidad-1"));
        assertTrue(play(source -> false).endsWith("identidad-1"));
        assertEquals(2, checks); assertEquals(1, identities);
    }
    @Test public void unclearAnswersDoNotSlowDownEverySong() throws Exception {
        for (int song = 0; song < 6; song++) assertTrue(play(source -> null).endsWith("identidad-1"));
        assertEquals("solo se pregunta " + YoutubeExtractor.UNCLEAR_CHECKS + " veces", YoutubeExtractor.UNCLEAR_CHECKS, checks);
        assertEquals(1, identities);
    }
    @Test public void ifEveryIdentityIsCutItStopsAskingForMore() {
        for (int song = 0; song < 30; song++) {
            try { play(source -> true); fail(); }
            catch (IOException expected) { assertEquals("AUDIO_HTTP_403", ((AudioFailure) expected).code); }
        }
        assertTrue("identidades pedidas: " + identities, identities <= 5);
    }
    @Test public void theCheckAsksOnlyForTheLastByte() {
        assertEquals("bytes=3999999-3999999", AudioHttp.endRange("https://rr1.googlevideo.com/videoplayback?expire=1&clen=4000000&dur=1"));
        assertEquals("bytes=9-9", AudioHttp.endRange("https://rr1.googlevideo.com/videoplayback?clen=10"));
        assertEquals("bytes=0-", AudioHttp.endRange("https://rr1.googlevideo.com/videoplayback?xclen=10"));
        assertEquals("bytes=0-", AudioHttp.endRange("https://rr1.googlevideo.com/videoplayback"));
    }
}
