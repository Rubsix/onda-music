package app.onda.music;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Enlaces de audio ya conseguidos, guardados en el teléfono (carpeta privada y sin copia de
 * seguridad) hasta que vencen. Android cierra la app en segundo plano y con ella la memoria: al
 * volver, la canción de la sesión restaurada y las siguientes ya tienen su enlace, así que suenan
 * sin esperar ni pedirle nada a YouTube (también si está bloqueando la red). Un enlace de más de
 * 20 min igual pasa por la conexión de prueba antes de sonar y, si no abre, se pide otro.
 */
final class LinkStore {
    private LinkStore() {}
    static final int MAX = 300;
    /** Solo se guarda o se restaura un enlace al que le quede al menos esto de vida. */
    static final long MIN_LEFT_MS = 10L * 60_000L;
    private static final String FILE = "onda-links.json";
    private static final LinkedHashMap<String, SongResolver.Source> entries = new LinkedHashMap<>();
    private static File file;
    private static boolean writeScheduled;
    private static final ScheduledThreadPoolExecutor io = new ScheduledThreadPoolExecutor(1, task -> {
        Thread thread = new Thread(task, "onda-links");
        thread.setDaemon(true);
        thread.setPriority(Thread.MIN_PRIORITY);
        return thread;
    });

    /** Pura: ¿vale la pena guardar/restaurar un enlace que vence en {@code expiresAt}? */
    static boolean worthKeeping(long expiresAt, long now) { return expiresAt - now >= MIN_LEFT_MS; }

    /** Lee los enlaces guardados en segundo plano y se los da a {@code restore} (clave, fuente). */
    static void load(Context context, java.util.function.BiConsumer<String, SongResolver.Source> restore) {
        Context app = context.getApplicationContext();
        io.execute(() -> {
            Map<String, SongResolver.Source> restored = new LinkedHashMap<>();
            synchronized (LinkStore.class) {
                file = new File(app.getNoBackupFilesDir(), FILE);
                if (file.exists()) {
                    try {
                        JSONArray array = new JSONArray(read(file));
                        long now = System.currentTimeMillis();
                        for (int i = 0; i < array.length(); i++) {
                            // Una entrada dañada se salta sin perder las demás; un enlace conseguido
                            // mientras se leía el archivo es más nuevo y no se pisa.
                            try {
                                JSONObject item = array.getJSONObject(i);
                                String key = item.getString("k");
                                SongResolver.Source source = fromJson(item);
                                if (source == null || !worthKeeping(source.expiresAt, now) || entries.containsKey(key)) continue;
                                entries.put(key, source);
                                restored.put(key, source);
                            } catch (Exception damaged) { /* se salta */ }
                        }
                    } catch (Exception unreadable) {
                        // El archivo entero no se puede leer: se borra (los enlaces nuevos siguen en memoria).
                        restored.clear();
                        //noinspection ResultOfMethodCallIgnored
                        file.delete();
                    }
                }
            }
            for (Map.Entry<String, SongResolver.Source> entry : restored.entrySet()) restore.accept(entry.getKey(), entry.getValue());
            if (!restored.isEmpty()) SongResolver.diag("enlaces restaurados del teléfono: " + restored.size());
        });
    }
    /** Lectura compatible con Android 7 (java.nio.file llega en Android 8). */
    private static String read(File source) throws java.io.IOException {
        try (java.io.FileInputStream in = new java.io.FileInputStream(source); java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024]; int count;
            while ((count = in.read(buffer)) != -1) {
                if (out.size() + count > 4 * 1024 * 1024) throw new java.io.IOException("Archivo de enlaces demasiado grande.");
                out.write(buffer, 0, count);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }
    static synchronized void put(String key, SongResolver.Source source) {
        if (key == null || source == null || source.url == null || !source.url.startsWith("https://")) return;
        if (!worthKeeping(source.expiresAt, System.currentTimeMillis())) return;
        entries.remove(key);
        entries.put(key, source);
        while (entries.size() > MAX) entries.remove(entries.keySet().iterator().next());
        scheduleWrite();
    }
    static synchronized void forget(String key) { if (entries.remove(key) != null) scheduleWrite(); }
    /** Cambió la red: los enlaces pueden ir atados a la anterior, se descartan todos. */
    static synchronized void clear() { if (!entries.isEmpty()) { entries.clear(); scheduleWrite(); } }

    private static void scheduleWrite() {
        if (writeScheduled || file == null) return;
        writeScheduled = true;
        io.schedule(LinkStore::write, 3, TimeUnit.SECONDS);
    }
    private static void write() {
        String text; File target;
        synchronized (LinkStore.class) {
            writeScheduled = false;
            target = file;
            if (target == null) return;
            long now = System.currentTimeMillis();
            JSONArray array = new JSONArray();
            for (Iterator<Map.Entry<String, SongResolver.Source>> it = entries.entrySet().iterator(); it.hasNext(); ) {
                Map.Entry<String, SongResolver.Source> entry = it.next();
                if (!worthKeeping(entry.getValue().expiresAt, now)) { it.remove(); continue; }
                try { array.put(toJson(entry.getKey(), entry.getValue())); } catch (Exception skipped) { /* entrada rara: no se guarda */ }
            }
            text = array.toString();
        }
        File temp = new File(target.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        } catch (Exception failed) { return; }
        //noinspection ResultOfMethodCallIgnored
        temp.renameTo(target);
    }
    private static JSONObject toJson(String key, SongResolver.Source source) throws Exception {
        JSONObject headers = new JSONObject();
        for (Map.Entry<String, String> header : source.headers.entrySet()) headers.put(header.getKey(), header.getValue());
        return new JSONObject().put("k", key).put("v", source.videoId).put("u", source.url).put("m", source.mime)
                .put("p", source.provider).put("h", headers).put("t", source.extractedAtMs);
    }
    private static SongResolver.Source fromJson(JSONObject item) throws Exception {
        String url = item.optString("u");
        if (!url.startsWith("https://")) return null;
        Map<String, String> headers = new LinkedHashMap<>();
        JSONObject saved = item.optJSONObject("h");
        if (saved != null) for (Iterator<String> it = saved.keys(); it.hasNext(); ) { String name = it.next(); headers.put(name, saved.getString(name)); }
        return new SongResolver.Source(item.optString("v"), SongResolver.validateAudioUrl(url), item.optString("m"), item.optString("p", "restored"), headers, item.optLong("t"));
    }
}
