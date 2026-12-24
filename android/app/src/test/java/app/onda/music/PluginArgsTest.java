package app.onda.music;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class PluginArgsTest {
    @Test public void aceptaLosNumerosQueMandaJavaScript() {
        assertEquals(75_000L, PluginArgs.toLong(Integer.valueOf(75_000), 0L));
        assertEquals(5_000_000_000L, PluginArgs.toLong(Long.valueOf(5_000_000_000L), 0L));
        assertEquals(1_235L, PluginArgs.toLong(Double.valueOf(1_234.6), 0L));
        assertEquals(42L, PluginArgs.toLong("42", 0L));
    }

    @Test public void siNoEsUnNumeroUsaElValorPorDefecto() {
        assertEquals(15_000L, PluginArgs.toLong(null, 15_000L));
        assertEquals(15_000L, PluginArgs.toLong("abc", 15_000L));
        assertEquals(15_000L, PluginArgs.toLong(Double.NaN, 15_000L));
    }
}
