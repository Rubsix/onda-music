package app.onda.music;

import org.junit.Test;
import org.junit.Rule;
import org.junit.rules.TemporaryFolder;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;

public class AudioTransferTest {
    @Rule public TemporaryFolder directory = new TemporaryFolder();
    private byte[] mp4() { byte[] bytes = new byte[8192]; bytes[4] = 'f'; bytes[5] = 't'; bytes[6] = 'y'; bytes[7] = 'p'; return bytes; }
    @Test public void full200And206AreAccepted() throws Exception {
        assertEquals(8192, AudioTransfer.expectedLength(200, null, 8192));
        assertEquals(8192, AudioTransfer.expectedLength(206, "bytes 0-8191/8192", 8192));
    }
    @Test public void partialResponsesAreNeverCompleted() throws Exception {
        for (String range : new String[] { "bytes 0-31/8192", "bytes 20-8191/8192", "bytes 0-31/*", "", "bytes 0-8191/8192" }) {
            try { AudioTransfer.expectedLength(206, range, 32); fail("Accepted a partial file"); } catch (AudioFailure expected) { assertEquals("AUDIO_PARTIAL_RESPONSE", expected.code); }
        }
    }
    @Test public void deniedAndOversizedResponsesFailBeforeWriting() throws Exception {
        try { AudioTransfer.expectedLength(403, null, 4096); fail(); } catch (AudioFailure expected) { assertEquals(403, expected.httpStatus); }
        try { AudioTransfer.expectedLength(200, null, AudioTransfer.MAX_BYTES + 1); fail(); } catch (AudioFailure expected) { assertEquals("AUDIO_SIZE_LIMIT", expected.code); }
    }
    @Test public void writesAndVerifiesTheActualBytes() throws Exception {
        File file = directory.newFile(); List<Integer> progress = new ArrayList<>();
        assertEquals(8192, AudioTransfer.copy(new ByteArrayInputStream(mp4()), file, 8192, "audio/mp4", () -> false, (bytes, percent) -> progress.add(percent)));
        assertEquals(8192, file.length()); assertFalse(progress.isEmpty()); assertTrue(progress.get(0) < 100);
    }
    @Test public void eofShorterThanExpectedFails() throws Exception {
        try { AudioTransfer.copy(new ByteArrayInputStream(mp4()), directory.newFile(), 9000, "audio/mp4", () -> false, (bytes, percent) -> {}); fail(); }
        catch (AudioFailure expected) { assertEquals("AUDIO_INCOMPLETE", expected.code); }
    }
    @Test public void htmlMasqueradingAsAudioFails() throws Exception {
        byte[] bytes = new byte[8192]; byte[] prefix = "<!doctype html><html>captcha</html>".getBytes(java.nio.charset.StandardCharsets.UTF_8); System.arraycopy(prefix, 0, bytes, 0, prefix.length);
        try { AudioTransfer.copy(new ByteArrayInputStream(bytes), directory.newFile(), bytes.length, "audio/mp4", () -> false, (written, percent) -> {}); fail(); }
        catch (AudioFailure expected) { assertEquals("AUDIO_INVALID_BODY", expected.code); }
    }
    @Test public void cancellationNeverBecomesCompleted() throws Exception {
        try { AudioTransfer.copy(new ByteArrayInputStream(mp4()), directory.newFile(), 8192, "audio/mp4", () -> true, (bytes, percent) -> {}); fail(); }
        catch (AudioFailure expected) { assertEquals("AUDIO_CANCELLED", expected.code); }
    }
}
