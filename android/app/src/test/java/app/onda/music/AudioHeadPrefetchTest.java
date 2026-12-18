package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class AudioHeadPrefetchTest {
    @Test public void nextSongsGetTheirStartWhileTheCurrentOnePlays() {
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, false));
    }

    @Test public void dataSaverOrDisabledCacheDownloadNothingExtra() {
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, true));
        assertEquals(0, AudioHeadPrefetch.bytesFor(false, false));
    }

    @Test public void fourUpcomingSongsKeepALinkReady() {
        assertEquals(4, OndaPlaybackService.UPCOMING_LINKS);
    }
}
