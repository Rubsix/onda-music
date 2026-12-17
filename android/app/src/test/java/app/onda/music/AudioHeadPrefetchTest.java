package app.onda.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class AudioHeadPrefetchTest {
    @Test public void nextSongsGetTheirStartWhileTheCurrentOnePlays() {
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, true, false, true));
        assertEquals(AudioHeadPrefetch.UPCOMING_BYTES, AudioHeadPrefetch.bytesFor(true, true, false, false));
    }

    @Test public void visibleRowsOnlyOnUnmeteredNetworks() {
        assertEquals(AudioHeadPrefetch.VISIBLE_BYTES, AudioHeadPrefetch.bytesFor(false, true, false, false));
        assertEquals(0, AudioHeadPrefetch.bytesFor(false, true, false, true));
    }

    @Test public void dataSaverOrDisabledCacheDownloadNothingExtra() {
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, true, true, false));
        assertEquals(0, AudioHeadPrefetch.bytesFor(true, false, false, false));
    }
}
