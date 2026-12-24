package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONException;
import org.junit.Test;

public class LyricsTranslationTest {
    @Test public void longLyricsAreSplitIntoShortRequests() {
        List<String> lines = new ArrayList<>();
        for (int i = 0; i < 120; i++) lines.add("Línea número " + i + " con acentos: canción, corazón");
        List<List<String>> parts = LyricsTranslation.chunks(lines, LyricsTranslation.MAX_QUERY_CHARS);
        assertTrue(parts.size() > 1);
        int total = 0;
        for (List<String> part : parts) {
            total += part.size();
            assertTrue(LyricsTranslation.perLineUrl(part).length() < 2_100);
        }
        assertEquals(120, total);
    }

    @Test public void perLineAnswerKeepsEachLineInPlace() throws Exception {
        LyricsTranslation.Result result = LyricsTranslation.parsePerLine("[[\"Hola\",\"en\"],[\"No sé qu&#39;hacer\",\"en\"]]", 2);
        assertEquals(Arrays.asList("Hola", "No sé qu'hacer"), result.lines);
        assertEquals("en", result.source);
        assertEquals(Arrays.asList("Hola"), LyricsTranslation.parsePerLine("[\"Hola\",\"en\"]", 1).lines);
    }

    @Test(expected = JSONException.class) public void perLineCountMismatchFails() throws Exception {
        LyricsTranslation.parsePerLine("[[\"Hola\",\"en\"]]", 2);
    }

    @Test public void joinedAnswerIsRealignedWithOriginalBreaks() throws Exception {
        // El traductor juntó las dos primeras líneas en una frase y quitó el salto.
        String body = "[[[\"Te quiero, nena \",\"I love you\\nbaby\\n\"],[\"Oh, oh\\n\",\"Oh, oh\\n\"],[\"Adiós\",\"Goodbye\"]],null,\"en\"]";
        LyricsTranslation.Result result = LyricsTranslation.parseJoined(body, 4);
        // La frase unida queda en su primera línea; las demás siguen en su sitio.
        assertEquals(Arrays.asList("Te quiero, nena", "", "Oh, oh", "Adiós"), result.lines);
        assertEquals("en", result.source);
    }
}
