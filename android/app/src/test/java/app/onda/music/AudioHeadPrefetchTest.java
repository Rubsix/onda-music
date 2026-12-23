package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class AudioHeadPrefetchTest {
    @Test public void onWifiTheNextSongsAreSavedWhole() {
        assertEquals(AudioHeadPrefetch.WHOLE_SONG, AudioHeadPrefetch.bytesFor(true, false, false));
    }

    @Test public void onMobileDataOnlyTheirStartIsSaved() {
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, false, true));
    }

    @Test public void dataSaverOrDisabledCacheDownloadNothingExtra() {
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, true, false));
        assertEquals(0, AudioHeadPrefetch.bytesFor(false, false, false));
    }

    @Test public void twoUpcomingSongsKeepALinkReady() {
        // Con la anterior son 3 precargas por canción (decisión del usuario, 23-dic).
        assertEquals(2, OndaPlaybackService.UPCOMING_LINKS);
    }

    @Test public void savedLinksNeedTenMinutesLeft() {
        assertTrue(LinkStore.worthKeeping(1_000_000L + LinkStore.MIN_LEFT_MS, 1_000_000L));
        assertFalse(LinkStore.worthKeeping(1_000_000L + LinkStore.MIN_LEFT_MS - 1, 1_000_000L));
    }
}
