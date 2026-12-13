package app.onda.music;

import org.junit.Test;
import java.net.URLEncoder;
import static org.junit.Assert.*;

public class StreamUrlDecoderTest {
    private static final StreamUrlDecoder.Functions functions = new StreamUrlDecoder.Functions() {
        public String signature(String id, String value) { return "decoded-" + value; }
        public String throttle(String id, String url) { return url.replace("n=slow", "n=decoded"); }
    };
    @Test public void directUrlsAlsoResolveTheThrottleParameter() throws Exception {
        assertEquals("https://media.example/audio?n=decoded", StreamUrlDecoder.decode("jNQXAC9IVRw", "https://media.example/audio?n=slow", "", functions));
    }
    @Test public void cipherSignatureAndThrottleAreBothResolved() throws Exception {
        String cipher = "url=" + URLEncoder.encode("https://media.example/audio?n=slow", "UTF-8") + "&s=abc&sp=sig";
        assertEquals("https://media.example/audio?n=decoded&sig=decoded-abc", StreamUrlDecoder.decode("jNQXAC9IVRw", "", cipher, functions));
    }
    @Test public void malformedCipherOrCleartextCannotBecomePlayable() throws Exception {
        for (String cipher : new String[] { "s=abc", "url=http%3A%2F%2Fmedia.example%2Faudio&s=abc", "url=https%3A%2F%2Fmedia.example%2Faudio&s=abc&sp=bad%0Aheader" }) {
            try { StreamUrlDecoder.decode("jNQXAC9IVRw", "", cipher, functions); fail(); }
            catch (AudioFailure expected) { assertEquals("AUDIO_SIGNATURE", expected.code); }
        }
    }
    @Test public void aDecoderFailureNeverLeaksItsOriginalSignedUrl() throws Exception {
        StreamUrlDecoder.Functions broken = new StreamUrlDecoder.Functions() {
            public String signature(String id, String value) { return value; }
            public String throttle(String id, String url) throws Exception { throw new Exception("https://private.example/?secret=never-copy"); }
        };
        try { StreamUrlDecoder.decode("jNQXAC9IVRw", "https://media.example/audio", "", broken); fail(); }
        catch (AudioFailure expected) { assertFalse(expected.getMessage().contains("never-copy")); }
    }
}
