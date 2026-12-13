package app.onda.music;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class JamAndListeningControlsTest {
    @Test public void jamGuestNeverSeeksWhileLoadingAndWaitsBetweenSeeks() {
        assertFalse(JamSync.shouldCorrectPosition(0, 9_000, false, 0, 10_000));
        assertTrue(JamSync.shouldCorrectPosition(0, 9_000, true, 0, 10_000));
        assertFalse(JamSync.shouldCorrectPosition(8_000, 9_000, true, 0, 10_000));
        assertFalse(JamSync.shouldCorrectPosition(0, 9_000, true, 8_000, 10_000));
        assertTrue(JamSync.shouldCorrectPosition(0, 9_000, true, 1_000, 10_000));
    }
}
