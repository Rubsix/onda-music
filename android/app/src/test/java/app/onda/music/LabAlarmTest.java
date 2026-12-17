package app.onda.music;

import org.junit.Test;
import java.util.Calendar;
import static org.junit.Assert.*;

public class LabAlarmTest {
    private static long at(int day, int hour, int minute) {
        Calendar calendar = Calendar.getInstance();
        calendar.set(2026, Calendar.DECEMBER, day, hour, minute, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        return calendar.getTimeInMillis();
    }

    @Test public void tomorrowAtSixIsKeptWhenChosenInTheApp() {
        long now = at(16, 21, 15);
        assertEquals(at(17, 6, 0), LabAlarm.firstRing(now, at(17, 6, 0), 6, 0));
    }

    @Test public void dayAfterTomorrowIsAllowed() {
        long now = at(16, 21, 15);
        assertEquals(at(18, 6, 0), LabAlarm.firstRing(now, at(18, 6, 0), 6, 0));
    }

    @Test public void aPastOrMissingMomentFallsBackToTheNextSix() {
        long now = at(16, 21, 15);
        assertEquals(at(17, 6, 0), LabAlarm.firstRing(now, 0L, 6, 0));
        assertEquals(at(17, 6, 0), LabAlarm.firstRing(now, at(16, 6, 0), 6, 0));
        assertEquals(at(16, 22, 0), LabAlarm.firstRing(now, 0L, 22, 0));
    }
}
