package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class JamSyncTest {
    @Test public void smallDriftNudgesInsteadOfSeeking() {
        assertEquals(1.0, JamSync.plan(10_000, 10_040, true, false, 0, 50_000), 1e-9);
        assertEquals(1.04, JamSync.plan(10_000, 10_300, true, false, 0, 50_000), 1e-9);
        assertEquals(0.96, JamSync.plan(10_300, 10_000, true, false, 0, 50_000), 1e-9);
        double gentle = JamSync.plan(10_000, 10_090, true, false, 0, 50_000);
        assertTrue(gentle > 1.0 && gentle < 1.04);
    }

    @Test public void largeDriftSeeksWithCooldown() {
        assertEquals(JamSync.SEEK, JamSync.plan(0, 5_000, true, false, 0, 50_000), 1e-9);
        assertEquals(1.04, JamSync.plan(0, 5_000, true, false, 48_000, 50_000), 1e-9);
        assertEquals(1.0, JamSync.plan(0, 5_000, false, false, 0, 50_000), 1e-9);
        assertEquals(1.0, JamSync.plan(0, 5_000, true, true, 0, 50_000), 1e-9);
    }

    @Test public void targetUsesServerClockAndLatency() {
        assertEquals(10_500, JamSync.targetPosition(10_000, 1_000, false, 1_500, 0, 0));
        assertEquals(10_700, JamSync.targetPosition(10_000, 1_000, false, 1_500, 200, 0));
        assertEquals(10_000, JamSync.targetPosition(10_000, 1_000, true, 9_000, 200, 0));
        assertEquals(19_750, JamSync.targetPosition(19_900, 1_000, false, 2_000, 0, 20_000));
    }

    @Test public void clockKeepsTheFastestSample() {
        JamSync.Clock clock = new JamSync.Clock();
        assertFalse(clock.ready());
        clock.add(1_000, 1_400, 5_200);
        clock.add(2_000, 2_100, 6_050);
        assertTrue(clock.ready());
        assertEquals(4_000, clock.offset());
    }
}
