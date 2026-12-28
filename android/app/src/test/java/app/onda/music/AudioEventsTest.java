package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.json.JSONArray;
import org.junit.Test;

public class AudioEventsTest {
    @Test public void guardaSoloLosUltimos() throws Exception {
        JSONArray list = new JSONArray();
        for (int i = 0; i < 5; i++) list = AudioEvents.append(list, AudioEvents.event(i, "refused", "wifi", "motivo " + i), 3);
        assertEquals(3, list.length());
        assertEquals(2L, list.getJSONObject(0).getLong("at"));
        assertEquals("motivo 4", list.getJSONObject(2).getString("detail"));
    }

    @Test public void nuncaGuardaEnlacesNiTextosLargos() {
        String clean = AudioEvents.clean("falló https://rr1.googlevideo.com/videoplayback?ip=1.2.3.4&id=x en la ruta");
        assertFalse(clean.contains("googlevideo"));
        assertEquals("falló [enlace] en la ruta", clean);
        assertEquals(160, AudioEvents.clean("x".repeat(400)).length());
        assertEquals("", AudioEvents.clean(null));
    }
}
