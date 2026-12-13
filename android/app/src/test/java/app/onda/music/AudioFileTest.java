package app.onda.music;
import org.junit.Test;
import java.nio.charset.StandardCharsets;
import static org.junit.Assert.*;

public class AudioFileTest {
    @Test public void rejectsHtmlEvenWhenLabelledAudio() {
        byte[] html = "<!doctype html><html>403</html>".getBytes(StandardCharsets.US_ASCII);
        assertFalse(AudioFile.validHeader(html, html.length, "audio/mp4"));
        assertFalse(AudioFile.validHeader(html, html.length, "audio/mpeg"));
        assertFalse(AudioFile.validHeader(html, html.length, "audio/webm"));
    }
    @Test public void recognizesContainers() {
        byte[] mp4 = new byte[16]; System.arraycopy("ftypM4A ".getBytes(StandardCharsets.US_ASCII), 0, mp4, 4, 8);
        assertTrue(AudioFile.validHeader(mp4, 16, "audio/mp4"));
        byte[] webm = new byte[16]; webm[0] = 0x1a; webm[1] = 0x45; webm[2] = (byte) 0xdf; webm[3] = (byte) 0xa3;
        assertTrue(AudioFile.validHeader(webm, 16, "audio/webm"));
        for (String format : new String[] { "ogg", "flac" }) {
            byte[] data = new byte[16]; byte[] header = (format.equals("ogg") ? "OggS" : "fLaC").getBytes(StandardCharsets.US_ASCII);
            System.arraycopy(header, 0, data, 0, 4); assertTrue(AudioFile.validHeader(data, 16, "audio/" + format));
        }
        assertFalse(AudioFile.validHeader(webm, 16, "audio/mp4"));
        assertFalse(AudioFile.validHeader(mp4, 16, "audio/webm"));
    }
    @Test public void recognizesMp3AndWave() {
        byte[] mp3 = new byte[16]; mp3[0] = 'I'; mp3[1] = 'D'; mp3[2] = '3'; assertTrue(AudioFile.validHeader(mp3, 16, "audio/mpeg"));
        byte[] wav = "RIFF\u0000\u0000\u0000\u0000WAVEdata".getBytes(StandardCharsets.US_ASCII); assertTrue(AudioFile.validHeader(wav, wav.length, "audio/wav"));
        assertFalse(AudioFile.validHeader(wav, wav.length, "audio/flac"));
    }
    @Test public void rejectsTruncatedHeaders() {
        assertFalse(AudioFile.validHeader(new byte[3], 3, "audio/mpeg"));
        assertFalse(AudioFile.validHeader(new byte[4], 16, "audio/mp4"));
        assertFalse(AudioFile.validHeader(null, 16, "audio/webm"));
    }
    @Test public void preservesAacWithoutPretendingItIsMp4() {
        assertEquals("aac", AudioFile.extension("audio/aac"));
        assertEquals("m4a", AudioFile.extension("audio/mp4; codecs=mp4a.40.2"));
        assertEquals("webm", AudioFile.extension("audio/webm"));
        byte[] adts = new byte[16]; adts[0] = (byte) 0xff; adts[1] = (byte) 0xf1;
        assertTrue(AudioFile.validHeader(adts, 16, "audio/aac"));
        assertFalse(AudioFile.validHeader(adts, 16, "audio/mp4"));
    }
}
