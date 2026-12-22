package app.onda.music;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Los turnos de la Ruleta de géneros ignoran repetir y aleatorio para terminar siempre. */
public class FixedOrderContextTest {
    @Test
    public void soloLosTurnosDeLaRuletaVanEnOrdenFijo() {
        assertTrue(OndaPlaybackService.fixedOrderContext("lab:genre:2:salsa"));
        assertFalse(OndaPlaybackService.fixedOrderContext("lab:fit:60"));
        assertFalse(OndaPlaybackService.fixedOrderContext("playlist:abc"));
        assertFalse(OndaPlaybackService.fixedOrderContext(null));
    }
}
