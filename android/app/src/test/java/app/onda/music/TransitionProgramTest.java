package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * El motor suena con las mismas curvas que dibuja el editor: compara
 * TransitionProgram con la tabla que genera tests/transition-parity.test.ts
 * desde src/lib/transitions.ts.
 */
public class TransitionProgramTest {
    private static final String[] LANES = {"gainA", "gainB", "lowA", "midA", "highA", "lowB", "midB", "highB",
            "lowpassA", "highpassB", "highpassA", "lowpassB", "echoSendA", "dryA", "echoBeats", "reverbSendA"};

    private static JSONArray fixture() throws Exception {
        InputStream stream = TransitionProgramTest.class.getClassLoader().getResourceAsStream("transition-parity.json");
        assertNotNull("falta transition-parity.json en src/test/resources", stream);
        try (Scanner scanner = new Scanner(stream, StandardCharsets.UTF_8.name()).useDelimiter("\\A")) {
            return new JSONArray(scanner.hasNext() ? scanner.next() : "[]");
        }
    }

    private static double lane(TransitionProgram.Lanes l, String name) {
        switch (name) {
            case "gainA": return l.gainA;
            case "gainB": return l.gainB;
            case "lowA": return l.lowA;
            case "midA": return l.midA;
            case "highA": return l.highA;
            case "lowB": return l.lowB;
            case "midB": return l.midB;
            case "highB": return l.highB;
            case "lowpassA": return l.lowpassA;
            case "highpassB": return l.highpassB;
            case "highpassA": return l.highpassA;
            case "lowpassB": return l.lowpassB;
            case "echoSendA": return l.echoSendA;
            case "echoBeats": return l.echoBeats;
            case "reverbSendA": return l.reverbSendA;
            default: return l.dryA;
        }
    }

    @Test
    public void lanesMatchTheEditor() throws Exception {
        JSONArray cases = fixture();
        assertTrue("la tabla no puede estar vacía", cases.length() > 20);
        TransitionProgram.Lanes into = new TransitionProgram.Lanes();
        for (int i = 0; i < cases.length(); i++) {
            JSONObject row = cases.getJSONObject(i);
            TransitionProgram program = TransitionProgram.fromJson(row.getJSONObject("program"));
            JSONArray lanes = row.getJSONArray("lanes");
            for (int j = 0; j < lanes.length(); j++) {
                JSONObject expected = lanes.getJSONObject(j);
                double p = expected.getDouble("p");
                program.at(p, into);
                for (String name : LANES) {
                    double want = expected.getDouble(name);
                    double tolerance = name.startsWith("lowpass") || name.startsWith("highpass") ? Math.max(1e-6, want * 1e-9) : 1e-9;
                    assertEquals(row.getJSONObject("program") + " p=" + p + " " + name, want, lane(into, name), tolerance);
                }
            }
            assertEquals("velocidad " + row.getJSONObject("program"), row.getDouble("speed"), program.speedFor(124, 120), 1e-12);
            assertEquals("velocidad con canciones " + row.getJSONObject("program"), row.getDouble("songSpeed"), program.speedWithSongs(116, 120, 1.04, 0.9), 1e-12);
            assertEquals("bucle " + row.getJSONObject("program"), row.getLong("loopMs"), TransitionProgram.loopMs(program.loopBeats, 124));
        }
    }

    @Test
    public void legacyProgramsKeepTheirFilter() throws Exception {
        TransitionProgram legacy = TransitionProgram.fromJson(new JSONObject().put("fx", "filterSwap"));
        assertEquals("highpassInLowpassOut", legacy.filter);
        TransitionProgram echo = TransitionProgram.fromJson(new JSONObject().put("fx", "echoOut").put("filter", "lowpassIn"));
        assertEquals("lowpassIn", echo.filter);
        assertEquals("echoOut", echo.fx);
    }

    @Test
    public void invalidValuesFallBackToSafeOnes() throws Exception {
        TransitionProgram program = TransitionProgram.fromJson(new JSONObject()
                .put("volume", "custom").put("filter", "nope").put("loopBeats", 3).put("speedPct", 90)
                .put("curve", new JSONObject().put("a", new JSONArray().put(1).put(2))));
        assertEquals("none", program.filter);
        assertEquals(0, program.loopBeats);
        assertEquals(30, program.speedPct);
        assertNull("una curva incompleta no se usa", program.curveA);
        TransitionProgram.Lanes lanes = program.at(0.5, null);
        assertEquals("sin curva, «Personalizado» suena como el fundido suave", Math.cos(Math.PI / 4), lanes.gainA, 1e-9);
    }

    @Test
    public void loopLengthFollowsTheTempo() {
        assertEquals(2000, TransitionProgram.loopMs(4, 120));
        assertEquals(0, TransitionProgram.loopMs(0, 120));
        assertEquals("tempo fuera de rango usa 120", 500, TransitionProgram.loopMs(1, 400));
    }
}
