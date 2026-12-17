package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class AudioHeadPrefetchTest {
    @Test public void nextSongsGetTheirStartWhileTheCurrentOnePlays() {
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, true, false, true));
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, true, false, false));
    }

    @Test public void visibleRowsGetLessOnMobileDataButStillWarmTheServer() {
        assertEquals(AudioHeadPrefetch.VISIBLE_BYTES, AudioHeadPrefetch.bytesFor(false, true, false, false));
        assertEquals(AudioHeadPrefetch.VISIBLE_METERED_BYTES, AudioHeadPrefetch.bytesFor(false, true, false, true));
        assertTrue(AudioHeadPrefetch.VISIBLE_METERED_BYTES < AudioHeadPrefetch.VISIBLE_BYTES);
        assertTrue(AudioHeadPrefetch.VISIBLE_METERED_ROWS < AudioHeadPrefetch.VISIBLE_ROWS);
        assertEquals("con ahorro de datos, nada", 0, AudioHeadPrefetch.bytesFor(false, true, true, true));
    }

    @Test public void dataSaverOrDisabledCacheDownloadNothingExtra() {
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, true, true, false));
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, false, false, false));
    }
}
