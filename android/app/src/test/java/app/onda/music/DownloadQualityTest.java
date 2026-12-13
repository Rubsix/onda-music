package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class DownloadQualityTest {
    @Test public void ordersAvailableStreamsByRequestedBitrate() {
        assertTrue(DownloadQuality.compare(64_000, "audio/webm; codecs=opus", 128_000, "audio/mp4", "low") < 0);
        assertTrue(DownloadQuality.compare(128_000, "audio/mp4", 160_000, "audio/webm", "standard") < 0);
        assertTrue(DownloadQuality.compare(160_000, "audio/webm", 128_000, "audio/mp4", "high") < 0);
    }

    @Test public void keepsFlacUnavailableToSelectableSettingsUntilThereIsALosslessSource() {
        assertEquals(DownloadQuality.HIGH, DownloadQuality.normalizeSelectable(DownloadQuality.FLAC));
        assertFalse(DownloadQuality.supports("audio/mp4", DownloadQuality.FLAC));
        assertTrue(DownloadQuality.supports("audio/flac", DownloadQuality.FLAC));
        assertFalse(DownloadQuality.supports("audio/flac", DownloadQuality.HIGH));
    }
}
