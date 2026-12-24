package app.onda.music;

import org.json.JSONArray;
import org.json.JSONException;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;

/**
 * Letras traducidas (Laboratorio): arma las peticiones al traductor y lee sus respuestas.
 * Sin red ni Android, para poder probarla. La letra va por partes cortas (una dirección muy
 * larga la rechaza el traductor) y cada línea viaja por separado, así cada traducción cae
 * en su línea aunque el traductor junte frases.
 */
final class LyricsTranslation {
    /** Caracteres de la dirección por parte: holgado frente a los límites del traductor. */
    static final int MAX_QUERY_CHARS = 1_800;

    private LyricsTranslation() {}

    static String encode(String text) {
        try { return URLEncoder.encode(text, "UTF-8"); } catch (UnsupportedEncodingException error) { throw new IllegalStateException(error); }
    }

    /** Parte la letra en grupos de líneas cuya consulta codificada no pase de maxChars. */
    static List<List<String>> chunks(List<String> lines, int maxChars) {
        List<List<String>> out = new ArrayList<>();
        List<String> current = new ArrayList<>();
        int size = 0;
        for (String line : lines) {
            int cost = encode(line).length() + 3; // «&q=»
            if (!current.isEmpty() && size + cost > maxChars) {
                out.add(current);
                current = new ArrayList<>();
                size = 0;
            }
            current.add(line);
            size += cost;
        }
        if (!current.isEmpty()) out.add(current);
        return out;
    }

    /** Traductor que acepta varias consultas (una por línea) y responde una por una. */
    static String perLineUrl(List<String> lines) {
        StringBuilder url = new StringBuilder("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=es");
        for (String line : lines) url.append("&q=").append(encode(line));
        return url.toString();
    }

    /** Plan B: el traductor de texto corrido; las líneas se recuperan con los saltos del original. */
    static String joinedUrl(List<String> lines) {
        return "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=es&dt=t&q=" + encode(String.join("\n", lines));
    }

    static final class Result {
        final List<String> lines;
        final String source;
        Result(List<String> lines, String source) { this.lines = lines; this.source = source; }
    }

    /**
     * Respuesta por líneas: [["traducción","en"], …] (o ["traducción", …] si el idioma va fijo).
     * Con una sola consulta puede llegar plana: ["traducción","en"].
     */
    static Result parsePerLine(String body, int expected) throws JSONException {
        JSONArray data = new JSONArray(body);
        List<String> lines = new ArrayList<>();
        String source = "";
        if (expected == 1 && data.length() == 2 && data.opt(0) instanceof String && data.opt(1) instanceof String) {
            lines.add(unescape(data.getString(0)));
            return new Result(lines, data.getString(1));
        }
        for (int i = 0; i < data.length(); i++) {
            Object item = data.get(i);
            if (item instanceof JSONArray) {
                JSONArray pair = (JSONArray) item;
                lines.add(unescape(pair.optString(0, "")));
                if (source.isEmpty()) source = pair.optString(1, "");
            } else {
                lines.add(unescape(String.valueOf(item)));
            }
        }
        if (lines.size() != expected) throw new JSONException("Llegaron " + lines.size() + " líneas de " + expected);
        return new Result(lines, source);
    }

    /**
     * Respuesta de texto corrido: [[["trad","orig",…],…],null,"en"]. Cada segmento se pone en la
     * línea en la que empieza su original y se avanza una línea por cada salto del original.
     */
    static Result parseJoined(String body, int expected) throws JSONException {
        JSONArray data = new JSONArray(body);
        JSONArray segments = data.getJSONArray(0);
        StringBuilder[] lines = new StringBuilder[expected];
        for (int i = 0; i < expected; i++) lines[i] = new StringBuilder();
        int line = 0;
        for (int i = 0; i < segments.length(); i++) {
            JSONArray segment = segments.optJSONArray(i);
            if (segment == null || !(segment.opt(0) instanceof String)) continue;
            String translated = segment.getString(0).replace("\n", " ").trim();
            String original = segment.optString(1, "");
            if (line < expected && !translated.isEmpty()) {
                if (lines[line].length() > 0) lines[line].append(' ');
                lines[line].append(translated);
            }
            for (int c = 0; c < original.length(); c++) if (original.charAt(c) == '\n') line++;
        }
        List<String> out = new ArrayList<>();
        for (StringBuilder item : lines) out.add(item.toString());
        return new Result(out, data.length() > 2 ? data.optString(2, "") : "");
    }

    /** El traductor por líneas a veces devuelve entidades HTML (&#39;, &quot;…). */
    static String unescape(String text) {
        return text.replace("&#39;", "'").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").trim();
    }
}
