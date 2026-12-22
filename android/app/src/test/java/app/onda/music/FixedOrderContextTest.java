package app.onda.music;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Los turnos de la Ruleta de géneros ignoran repetir y aleatorio para terminar siempre. */
public class FixedOrderContextTest {
    @Test
    public void soloLosTurnosDeLaRuletaVanEnOrdenFijo() {
        assertTrue(QueueModes.fixedOrderContext("lab:genre:2:salsa"));
        assertFalse(QueueModes.fixedOrderContext("lab:fit:60"));
        assertFalse(QueueModes.fixedOrderContext("playlist:abc"));
        assertFalse(QueueModes.fixedOrderContext(null));
    }
}
