package app.onda.music;

import android.content.Context;

import androidx.annotation.Nullable;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Letras para Android Auto y para escuchar sin conexión.
 *
 * Se guardan en el almacenamiento interno de la app (no en la caché), así que las
 * de canciones descargadas siguen disponibles sin internet. «Sin letra» también se
 * recuerda, para no preguntar al servidor en cada reproducción.
 */
final class CarLyrics {
    /** Cuántas letras se conservan como máximo (las de canciones descargadas nunca se borran). */
    static final int MAX_ENTRIES = 3_000;
    /** Tras este tiempo se vuelve a preguntar por una canción que no tenía letra. */
    static final long MISSING_RETRY_MS = 24L * 60 * 60 * 1000;

    final boolean synced;
    final long[] startMs;
    final String[] words;
    /** true: se buscó y no hay letra para esta canción. */
    final boolean missing;
    final long savedAt;

    private CarLyrics(boolean synced, long[] startMs, String[] words, boolean missing, long savedAt) {
        this.synced = synced;
        this.startMs = startMs;
        this.words = words;
        this.missing = missing;
        this.savedAt = savedAt;
    }

    static CarLyrics missing(long now) { return new CarLyrics(false, new long[0], new String[0], true, now); }

    boolean isEmpty() { return words.length == 0; }

    /** Para pruebas y conversiones: letra ya separada en versos. */
    static CarLyrics of(boolean synced, long[] startMs, String[] words, long now) {
        return new CarLyrics(synced && isAscendingWithTimes(startMs), startMs.clone(), words.clone(), words.length == 0, now);
    }

    /** Lee la respuesta de /api/lyrics (o lo que envía la app): {synced, lines:[{startMs, words}]}. */
    static CarLyrics fromJson(JSONObject json, long now) {
        if (json == null) return missing(now);
        if (json.optBoolean("missing", false)) return new CarLyrics(false, new long[0], new String[0], true, json.optLong("savedAt", now));
        JSONArray lines = json.optJSONArray("lines");
        List<Long> starts = new ArrayList<>();
        List<String> texts = new ArrayList<>();
        if (lines != null) {
            for (int i = 0; i < lines.length() && texts.size() < 2_000; i++) {
                JSONObject line = lines.optJSONObject(i);
                if (line == null) continue;
                String text = line.optString("words", "").replace('\n', ' ').trim();
                if (text.isEmpty()) continue;
                starts.add(Math.max(0, line.optLong("startMs", 0)));
                texts.add(text.length() > 300 ? text.substring(0, 300) : text);
            }
        }
        if (texts.isEmpty()) return new CarLyrics(false, new long[0], new String[0], true, json.optLong("savedAt", now));
        long[] startArray = new long[starts.size()];
        for (int i = 0; i < startArray.length; i++) startArray[i] = starts.get(i);
        boolean synced = json.optBoolean("synced", false) && isAscendingWithTimes(startArray);
        return new CarLyrics(synced, startArray, texts.toArray(new String[0]), false, json.optLong("savedAt", now));
    }

    private static boolean isAscendingWithTimes(long[] starts) {
        boolean anyTime = false;
        for (int i = 0; i < starts.length; i++) {
            if (starts[i] > 0) anyTime = true;
            if (i > 0 && starts[i] < starts[i - 1]) return false;
        }
        return anyTime;
    }

    JSONObject toJson() {
        JSONObject json = new JSONObject();
        try {
            json.put("savedAt", savedAt);
            if (missing) return json.put("missing", true);
            json.put("synced", synced);
            JSONArray lines = new JSONArray();
            for (int i = 0; i < words.length; i++) lines.put(new JSONObject().put("startMs", startMs[i]).put("words", words[i]));
            json.put("lines", lines);
        } catch (Exception ignored) { /* JSON de valores simples: no falla */ }
        return json;
    }

    /**
     * Línea que corresponde a la posición actual. Con letra sincronizada, la última
     * que ya empezó (antes del primer verso, -1); sin marcas de tiempo, un avance
     * proporcional a la duración, como en la web.
     */
    int indexAt(long positionMs, long durationMs) {
        if (words.length == 0) return -1;
        if (synced) {
            int active = -1;
            for (int i = 0; i < startMs.length; i++) {
                if (startMs[i] <= positionMs) active = i;
                else break;
            }
            return active;
        }
        if (durationMs <= 0) return 0;
        double progress = Math.max(0, Math.min(0.999, positionMs / (double) durationMs));
        return (int) Math.floor(progress * words.length);
    }

    /** ¿Hay que volver a buscarla? (solo si se marcó sin letra hace tiempo). */
    boolean shouldRetry(long now) { return missing && now - savedAt > MISSING_RETRY_MS; }

    /* ---------------- Almacenamiento ---------------- */

    static File directory(Context context) {
        File directory = new File(context.getFilesDir(), "lyrics");
        if (!directory.exists()) directory.mkdirs();
        return directory;
    }

    private static File file(Context context, String trackKey) {
        return new File(directory(context), DownloadStore.hash(trackKey) + ".json");
    }

    @Nullable static synchronized CarLyrics load(Context context, String trackKey) {
        if (trackKey == null || trackKey.isEmpty()) return null;
        File file = file(context, trackKey);
        if (!file.isFile()) return null;
        try (InputStream in = new java.io.FileInputStream(file)) {
            byte[] data = readAll(in, 2_000_000);
            return fromJson(new JSONObject(new String(data, StandardCharsets.UTF_8)), System.currentTimeMillis());
        } catch (Exception error) {
            file.delete();
            return null;
        }
    }

    static synchronized void save(Context context, String trackKey, CarLyrics lyrics) {
        if (trackKey == null || trackKey.isEmpty() || lyrics == null) return;
        File target = file(context, trackKey);
        File partial = new File(target.getPath() + ".part");
        try (FileOutputStream out = new FileOutputStream(partial)) {
            out.write(lyrics.toJson().toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception error) {
            partial.delete();
            return;
        }
        if (!partial.renameTo(target)) { partial.delete(); return; }
        trim(context);
    }

    /** Borra las más antiguas por encima del límite, salvo las de canciones descargadas. */
    private static void trim(Context context) {
        File[] files = directory(context).listFiles((dir, name) -> name.endsWith(".json"));
        if (files == null || files.length <= MAX_ENTRIES) return;
        java.util.Set<String> keep = new java.util.HashSet<>();
        try {
            JSONArray records = DownloadStore.list(context);
            for (int i = 0; i < records.length(); i++) {
                JSONObject record = records.optJSONObject(i);
                JSONObject track = record == null ? null : record.optJSONObject("track");
                if (track != null) keep.add(DownloadStore.hash(track.optString("key")) + ".json");
            }
        } catch (Exception ignored) { /* sin lista de descargas: se recorta igual, por antigüedad */ }
        Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        int excess = files.length - MAX_ENTRIES;
        for (File candidate : files) {
            if (excess <= 0) break;
            if (keep.contains(candidate.getName())) continue;
            if (candidate.delete()) excess--;
        }
    }

    /* ---------------- Red ---------------- */

    /** Pide la letra al servidor de ONDA (Spotify o LRCLIB). Bloqueante: llamar fuera del hilo principal. */
    @Nullable static CarLyrics fetch(String backend, JSONObject track) {
        if (backend == null || !backend.startsWith("https://") || track == null) return null;
        String title = track.optString("title");
        String artist = SongResolver.artist(track);
        if (title.isEmpty() || artist.isEmpty()) return null;
        int comma = artist.indexOf(',');
        if (comma > 0) artist = artist.substring(0, comma).trim();
        JSONObject album = track.optJSONObject("album");
        HttpURLConnection connection = null;
        try {
            String query = "id=" + enc(track.optString("spotifyId"))
                    + "&title=" + enc(title) + "&artist=" + enc(artist)
                    + "&album=" + enc(album == null ? "" : album.optString("name"))
                    + "&duration=" + (track.optLong("durationMs", 0) / 1000.0);
            connection = (HttpURLConnection) new URL(backend.replaceAll("/+$", "") + "/api/lyrics?" + query).openConnection();
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(12_000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("X-Onda-Native", "1");
            int code = connection.getResponseCode();
            long now = System.currentTimeMillis();
            if (code == 404) return missing(now);
            if (code != 200) return null;
            try (InputStream in = connection.getInputStream()) {
                return fromJson(new JSONObject(new String(readAll(in, 2_000_000), StandardCharsets.UTF_8)), now);
            }
        } catch (Exception error) {
            return null; // sin red o servidor caído: se reintenta en la próxima canción
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String enc(String value) {
        try { return URLEncoder.encode(value == null ? "" : value, "UTF-8"); }
        catch (Exception error) { return ""; }
    }

    private static byte[] readAll(InputStream in, int limit) throws java.io.IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            if (out.size() + read > limit) throw new java.io.IOException("Letra demasiado grande.");
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    /** Parte un texto en renglones de como mucho maxChars caracteres, sin cortar palabras. */
    static List<String> wrap(String text, int maxChars, int maxLines) {
        if (text == null || text.trim().isEmpty() || maxLines <= 0) return Collections.emptyList();
        List<String> lines = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean truncated = false;
        for (String word : text.trim().split("\\s+")) {
            if (current.length() > 0 && current.length() + 1 + word.length() > maxChars) {
                lines.add(current.toString());
                current.setLength(0);
                if (lines.size() == maxLines) { truncated = true; break; }
            }
            if (current.length() > 0) current.append(' ');
            current.append(word.length() > maxChars ? word.substring(0, maxChars) : word);
        }
        if (!truncated && current.length() > 0) lines.add(current.toString());
        if (truncated) {
            String last = lines.get(maxLines - 1);
            lines.set(maxLines - 1, (last.length() >= maxChars ? last.substring(0, maxChars - 1) : last) + "…");
        }
        return lines;
    }
}
