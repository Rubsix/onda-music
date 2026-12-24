package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class GestureRulesTest {
    @Test public void dosGolpesSonSiguienteYTresSonAnterior() {
        GestureRules.ShakeBurst burst = new GestureRules.ShakeBurst();
        assertTrue(burst.spike(1_000));
        assertFalse("el mismo golpe no cuenta dos veces", burst.spike(1_050));
        assertTrue(burst.spike(1_300));
        assertEquals("aún puede venir otro golpe", 0, burst.settle(1_700));
        assertEquals(2, burst.settle(2_000));

        burst.spike(5_000);
        burst.spike(5_300);
        burst.spike(5_600);
        assertEquals(3, burst.settle(6_400));
    }

    @Test public void dosPasadasDeLaManoCuentanYElBolsilloNo() {
        GestureRules.WaveDetector wave = new GestureRules.WaveDetector();
        wave.proximity(true, 0);
        assertFalse(wave.proximity(false, 300));
        wave.proximity(true, 800);
        assertTrue(wave.proximity(false, 1_100));

        // Tapado mucho rato (bolsillo, boca abajo): no es una pasada.
        wave.proximity(true, 10_000);
        assertFalse(wave.proximity(false, 15_000));
        wave.proximity(true, 15_200);
        assertFalse("una sola pasada no basta", wave.proximity(false, 15_400));
    }
}
