package app.onda.music;

import org.junit.Test;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPOutputStream;
import static org.junit.Assert.*;

public class ExtractorDownloaderTest {
    private static class Connection extends HttpURLConnection {
        final byte[] bytes; final Map<String,List<String>> headers = new HashMap<>(); final ByteArrayOutputStream posted = new ByteArrayOutputStream();
        String encoding, redirect; int status = 200; boolean closed;
        Connection(String url, byte[] bytes) throws Exception { super(new URL(url)); this.bytes = bytes; }
        @Override public void disconnect() { closed = true; }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() {}
        @Override public int getResponseCode() { return status; }
        @Override public String getResponseMessage() { return "Test"; }
        @Override public Map<String,List<String>> getHeaderFields() { return headers; }
        @Override public String getContentEncoding() { return encoding; }
        @Override public String getHeaderField(String name) { return name.equals("Location") ? redirect : null; }
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(bytes); }
        @Override public InputStream getErrorStream() { return new ByteArrayInputStream(bytes); }
        @Override public OutputStream getOutputStream() { return posted; }
    }
    @Test public void extractorHeadersOverrideDefaultsAndPostBodyIsPreserved() throws Exception {
        Connection connection = new Connection("https://www.youtube.com/youtubei/player", "{}".getBytes(StandardCharsets.UTF_8));
        ExtractorDownloader downloader = new ExtractorDownloader(url -> connection);
        byte[] post = "{\"videoId\":\"jNQXAC9IVRw\"}".getBytes(StandardCharsets.UTF_8);
        Response result = downloader.execute(Request.newBuilder().post(connection.getURL().toString(), post).setHeader("User-Agent", "extractor-client").setHeader("Content-Type", "application/json").build());
        assertEquals("extractor-client", connection.getRequestProperty("User-Agent"));
        assertArrayEquals(post, connection.posted.toByteArray()); assertEquals(200, result.responseCode()); assertTrue(connection.closed);
    }
    @Test public void gzipMetadataIsDecodedEvenWhenServerIgnoresIdentity() throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream zip = new GZIPOutputStream(bytes)) { zip.write("{\"ok\":true}".getBytes(StandardCharsets.UTF_8)); }
        Connection connection = new Connection("https://www.youtube.com/player", bytes.toByteArray()); connection.encoding = "gzip";
        Response response = new ExtractorDownloader(url -> connection).execute(Request.newBuilder().get(connection.getURL().toString()).build());
        assertEquals("{\"ok\":true}", response.responseBody());
    }
    @Test public void httpsRedirectsAreFollowedButCleartextRedirectsAreRejected() throws Exception {
        Connection connection = new Connection("https://www.youtube.com/player", new byte[0]); connection.status = 302; connection.redirect = "http://untrusted.example/player";
        try { new ExtractorDownloader(url -> connection).execute(Request.newBuilder().get(connection.getURL().toString()).build()); fail(); }
        catch (AudioFailure expected) { assertEquals("AUDIO_INVALID_URL", expected.code); }
        assertTrue(connection.closed);
    }
    @Test public void aRateLimitIsActionableAndNoSecretUrlIsReported() throws Exception {
        Connection connection = new Connection("https://www.youtube.com/player?secret=never-copy", new byte[0]); connection.status = 429;
        try { new ExtractorDownloader(url -> connection).execute(Request.newBuilder().get(connection.getURL().toString()).build()); fail(); }
        catch (AudioFailure expected) { assertEquals("AUDIO_RATE_LIMIT", expected.code); assertFalse(expected.getMessage().contains("never-copy")); }
    }
    @Test public void theVisitorIdentityIsFetchedOncePerClientInsteadOfBeforeEveryPlayerRequest() throws Exception {
        ExtractorDownloader.forgetVisitors();
        int[] opened = {0};
        ExtractorDownloader downloader = new ExtractorDownloader(url -> {
            opened[0]++;
            try { return new Connection(url.toString(), "{\"responseContext\":{\"visitorData\":\"Cgt2aXNpdG9y\"}}".getBytes(StandardCharsets.UTF_8)); }
            catch (Exception error) { throw new java.io.IOException(error); }
        });
        String visitorUrl = "https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false";
        byte[] vision = "{\"context\":{\"client\":{\"clientName\":\"VISIONOS\",\"clientVersion\":\"0.1\"}}}".getBytes(StandardCharsets.UTF_8);
        byte[] android = "{\"context\":{\"client\":{\"clientName\":\"ANDROID\",\"clientVersion\":\"21\"}}}".getBytes(StandardCharsets.UTF_8);
        Response first = downloader.execute(Request.newBuilder().post(visitorUrl, vision).build());
        Response again = downloader.execute(Request.newBuilder().post(visitorUrl, vision).build());
        assertEquals(1, opened[0]);
        assertEquals(first.responseBody(), again.responseBody());
        downloader.execute(Request.newBuilder().post(visitorUrl, android).build());
        assertEquals("cada cliente tiene su propia identidad", 2, opened[0]);
        downloader.execute(Request.newBuilder().post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", vision).build());
        downloader.execute(Request.newBuilder().post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", vision).build());
        assertEquals("el player nunca se guarda", 4, opened[0]);
        ExtractorDownloader.forgetVisitors();
        downloader.execute(Request.newBuilder().post(visitorUrl, vision).build());
        assertEquals("al olvidar (cambio de red o rechazo) se pide de nuevo", 5, opened[0]);
        ExtractorDownloader.forgetVisitors();
    }
    @Test public void onlyVisitorRequestsAreRecognised() {
        byte[] body = "{\"clientName\":\"VISIONOS\",\"clientVersion\":\"0.1\"}".getBytes(StandardCharsets.UTF_8);
        assertEquals("VISIONOS|0.1", ExtractorDownloader.visitorKey("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false", body));
        assertNull(ExtractorDownloader.visitorKey("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", body));
        assertNull(ExtractorDownloader.visitorKey("https://evil.example/youtubei/v1/visitor_id", body));
        assertNull(ExtractorDownloader.visitorKey("https://www.youtube.com/youtubei/v1/visitor_id", new byte[0]));
    }
    @Test public void anAgeRestrictedVideoDoesNotDiscardTheIdentity() {
        assertFalse(ExtractorDownloader.rejectsVisitor("{\"playabilityStatus\":{\"status\":\"LOGIN_REQUIRED\",\"reason\":\"Inicia sesión y confirma tu edad\"}}"));
        assertTrue(ExtractorDownloader.rejectsVisitor("{\"playabilityStatus\":{\"status\":\"LOGIN_REQUIRED\",\"reason\":\"Inicia sesión para confirmar que no eres un bot\"}}"));
        assertTrue(ExtractorDownloader.rejectsVisitor("{\"playabilityStatus\":{\"status\":\"LOGIN_REQUIRED\"}}"));
        assertFalse(ExtractorDownloader.rejectsVisitor("{\"playabilityStatus\":{\"status\":\"OK\"}}"));
    }
    @Test public void anIdentityThatYoutubeRejectsIsNotReused() throws Exception {
        ExtractorDownloader.forgetVisitors();
        int[] opened = {0};
        ExtractorDownloader downloader = new ExtractorDownloader(url -> {
            opened[0]++;
            String body = url.toString().contains("visitor_id") ? "{\"responseContext\":{\"visitorData\":\"Cgt2\"}}"
                    : "{\"playabilityStatus\":{\"status\":\"LOGIN_REQUIRED\",\"reason\":\"bot\"}}";
            try { return new Connection(url.toString(), body.getBytes(StandardCharsets.UTF_8)); }
            catch (Exception error) { throw new java.io.IOException(error); }
        });
        byte[] vision = "{\"context\":{\"client\":{\"clientName\":\"VISIONOS\",\"clientVersion\":\"0.1\"}}}".getBytes(StandardCharsets.UTF_8);
        String visitorUrl = "https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false";
        downloader.execute(Request.newBuilder().post(visitorUrl, vision).build());
        downloader.execute(Request.newBuilder().post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", vision).build());
        downloader.execute(Request.newBuilder().post(visitorUrl, vision).build());
        assertEquals("tras el rechazo se pide una identidad nueva", 3, opened[0]);
        ExtractorDownloader.forgetVisitors();
    }
}
