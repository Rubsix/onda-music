package app.onda.music;

import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;

/** SQLite por registro: progreso de una canción no reescribe toda la biblioteca. */
final class DownloadStore {
    static final String PREFS = "onda-download-events";
    private static Database helper;
    private DownloadStore() {}
    private static final class Database extends SQLiteOpenHelper {
        Database(Context context) { super(context.getApplicationContext(), "onda-downloads.db", null, 1); setWriteAheadLoggingEnabled(true); }
        @Override public void onCreate(SQLiteDatabase db) { db.execSQL("CREATE TABLE downloads (track_key TEXT PRIMARY KEY, data TEXT NOT NULL)"); }
        @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) { /* versión inicial */ }
    }
    private static SQLiteDatabase db(Context context) {
        if (helper == null) helper = new Database(context);
        return helper.getWritableDatabase();
    }
    static SharedPreferences prefs(Context context) { return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    private static void notifyChanged(Context context) { prefs(context).edit().putLong("revision", android.os.SystemClock.elapsedRealtimeNanos()).apply(); }
    static synchronized JSONObject get(Context context, String key) {
        try (Cursor cursor = db(context).query("downloads", new String[] { "data" }, "track_key = ?", new String[] { key }, null, null, null)) {
            return cursor.moveToFirst() ? new JSONObject(cursor.getString(0)) : null;
        } catch (JSONException ignored) { return null; }
    }
    static synchronized void put(Context context, JSONObject record) throws JSONException, IOException {
        ContentValues values = new ContentValues(); values.put("track_key", record.getString("key")); values.put("data", record.toString());
        try {
            if (db(context).insertWithOnConflict("downloads", null, values, SQLiteDatabase.CONFLICT_REPLACE) == -1) throw new IOException("No hay espacio para guardar las descargas.");
        } catch (android.database.sqlite.SQLiteException error) { throw new IOException("No hay espacio para guardar las descargas."); }
        notifyChanged(context);
    }
    static synchronized boolean update(Context context, String key, String generation, JSONObject changes) throws JSONException, IOException {
        JSONObject record = get(context, key);
        if (record == null || !generation.equals(record.optString("generation")) || "cancelled".equals(record.optString("status"))) return false;
        if ("completed".equals(record.optString("status")) && !"completed".equals(changes.optString("status"))) return false;
        java.util.Iterator<String> names = changes.keys();
        while (names.hasNext()) { String name = names.next(); record.put(name, changes.get(name)); }
        put(context, record);
        return true;
    }
    static synchronized void cancel(Context context, String key) throws JSONException, IOException {
        JSONObject record = get(context, key);
        if (record == null || "completed".equals(record.optString("status"))) return;
        record.put("status", "cancelled"); record.remove("error"); put(context, record);
    }
    static synchronized void remove(Context context, String key) throws IOException {
        JSONObject record = get(context, key);
        if (record != null) {
            File file = file(context, record);
            if (file != null && !file.delete()) throw new IOException("No se pudo eliminar el archivo.");
        }
        db(context).delete("downloads", "track_key = ?", new String[] { key });
        notifyChanged(context);
    }
    static synchronized boolean complete(Context context, String key, String generation, File partial, File target, String videoId, String mime, long bytes) throws JSONException, IOException {
        JSONObject record = get(context, key);
        if (record == null || !generation.equals(record.optString("generation")) || "cancelled".equals(record.optString("status"))) return false;
        if (!partial.renameTo(target)) throw new IOException("No se pudo guardar el archivo de audio.");
        JSONObject changes = new JSONObject().put("status", "completed").put("progress", 100).put("bytes", bytes).put("totalBytes", bytes)
                .put("videoId", videoId).put("mime", mime).put("filename", target.getName()).put("url", Uri.fromFile(target).toString())
                .put("at", System.currentTimeMillis()).put("error", JSONObject.NULL);
        try {
            boolean committed = update(context, key, generation, changes);
            if (!committed) target.delete();
            // Limpiar restos de otro formato tras un cierre en pleno commit, nunca archivos .part activos.
            File[] old = directory(context).listFiles();
            if (committed && old != null) for (File candidate : old) {
                if (!candidate.equals(target) && candidate.getName().matches(hash(key) + "\\.(m4a|aac|webm|ogg|mp3|flac|wav)")) candidate.delete();
            }
            return committed;
        } catch (Exception error) { target.delete(); throw error; }
    }
    private static File file(Context context, JSONObject record) {
        String filename = record.optString("filename");
        if (!filename.matches("[a-f0-9]{64}\\.(m4a|aac|webm|ogg|mp3|flac|wav)")) return null;
        File file = new File(directory(context), filename);
        return file.isFile() && file.length() > 0 ? file : null;
    }
    static synchronized File completedFile(Context context, String key) {
        JSONObject record = get(context, key);
        return record != null && "completed".equals(record.optString("status")) ? file(context, record) : null;
    }
    static File directory(Context context) {
        File directory = new File(context.getFilesDir(), "downloads");
        if (!directory.exists()) directory.mkdirs();
        return directory;
    }
    static String hash(String key) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(key.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (byte value : digest) out.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
            return out.toString();
        } catch (Exception error) { throw new IllegalStateException(error); }
    }
    static String workName(String key) { return "onda-download-" + hash(key); }
    static synchronized JSONArray list(Context context) {
        List<JSONObject> sorted = new ArrayList<>();
        try (Cursor cursor = db(context).query("downloads", new String[] { "data" }, null, null, null, null, null)) {
            while (cursor.moveToNext()) {
                try {
                    JSONObject record = new JSONObject(cursor.getString(0));
                    JSONObject view = new JSONObject(record.toString());
                    view.remove("backend"); view.remove("generation"); view.remove("filename");
                    if ("completed".equals(view.optString("status")) && file(context, record) == null) {
                        view.put("status", "failed").put("error", "El archivo ya no está en el dispositivo. Vuelve a descargarlo."); view.remove("url");
                    }
                    sorted.add(view);
                } catch (JSONException ignored) { /* registro corrupto */ }
            }
        }
        sorted.sort((a, b) -> Long.compare(b.optLong("at"), a.optLong("at")));
        return new JSONArray(sorted);
    }
}
