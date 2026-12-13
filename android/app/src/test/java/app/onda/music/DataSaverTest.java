package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DataSaverTest {
    @Test public void decidesByModeAndMeteredNetwork() {
        assertFalse(DataSaver.shouldSave("off", true));
        assertFalse(DataSaver.shouldSave("cellular", false));
        assertTrue(DataSaver.shouldSave("cellular", true));
        assertTrue(DataSaver.shouldSave("always", false));
        assertFalse(DataSaver.shouldSave("raro", true));
    }

    @Test public void normalizesUnknownModesToOff() {
        assertEquals("off", DataSaver.normalize(null));
        assertEquals("cellular", DataSaver.normalize("cellular"));
        assertEquals("off", DataSaver.normalize("high"));
    }
}
