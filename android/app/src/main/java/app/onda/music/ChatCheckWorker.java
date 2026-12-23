package app.onda.music;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Avisos de mensajes nuevos del chat sin servicio de notificaciones push: Android revisa el
 * buzón cada 15 minutos (el mínimo que permite WorkManager) y, durante la media hora después
 * de salir de ONDA, cada 2 minutos. Con la app a la vista no avisa: el mensaje ya se ve.
 * Solo guarda la clave del chat (aleatoria, no es la sesión de Spotify).
 */
public final class ChatCheckWorker extends Worker {
    static final String PREFS = "onda.chat.alerts";
    private static final String CHANNEL = "onda-chat";
    private static final String PERIODIC = "onda-chat-check";
    private static final String QUICK = "onda-chat-check-quick";
    static final long QUICK_WINDOW_MS = 30L * 60_000L;
    private static final long QUICK_DELAY_MIN = 2;

    public ChatCheckWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }

    /** Activa (o actualiza) los avisos con la identidad del chat de este teléfono. */
    static void enable(Context context, String backend, String id, String token) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor edit = prefs.edit().putString("backend", backend).putString("id", id).putString("token", token);
        if (prefs.getLong("enabledAt", 0) == 0 || !id.equals(prefs.getString("id", ""))) {
            edit.putLong("enabledAt", System.currentTimeMillis()).remove("notified");
        }
        edit.apply();
        Constraints network = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
                new PeriodicWorkRequest.Builder(ChatCheckWorker.class, 15, TimeUnit.MINUTES).setConstraints(network).build());
    }

    static void disable(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        WorkManager.getInstance(context).cancelUniqueWork(PERIODIC);
        WorkManager.getInstance(context).cancelUniqueWork(QUICK);
    }

    /** Al salir de ONDA: revisiones rápidas durante media hora. */
    static void onAppHidden(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (prefs.getString("token", "").isEmpty()) return;
        prefs.edit().putLong("hiddenAt", System.currentTimeMillis()).apply();
        scheduleQuick(context);
    }

    private static void scheduleQuick(Context context) {
        Constraints network = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        WorkManager.getInstance(context).enqueueUniqueWork(QUICK, ExistingWorkPolicy.REPLACE,
                new OneTimeWorkRequest.Builder(ChatCheckWorker.class).setInitialDelay(QUICK_DELAY_MIN, TimeUnit.MINUTES).setConstraints(network).build());
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String backend = prefs.getString("backend", ""), id = prefs.getString("id", ""), token = prefs.getString("token", "");
        if (backend.isEmpty() || id.isEmpty() || token.isEmpty()) return Result.success();
        boolean quick = System.currentTimeMillis() - prefs.getLong("hiddenAt", 0) < QUICK_WINDOW_MS;
        try {
            if (!MainActivity.isVisible()) check(context, prefs, backend, id, token);
        } catch (Exception ignored) {
            // Sin red o servidor caído: el siguiente turno lo intenta.
        }
        if (quick && !MainActivity.isVisible()) scheduleQuick(context);
        return Result.success();
    }

    private static void check(Context context, SharedPreferences prefs, String backend, String id, String token) throws Exception {
        String safeBackend = SongResolver.validateBackend(backend);
        JSONObject body = post(safeBackend, new JSONObject().put("action", "inbox").put("id", id).put("token", token).toString());
        if (body == null) return;
        if (!body.optBoolean("ok")) {
            // La identidad ya no vale: dejar de preguntar hasta que la app la renueve.
            if ("unauthorized".equals(body.optString("reason"))) disable(context);
            return;
        }
        Map<String, Long> notified = new HashMap<>();
        JSONObject saved = new JSONObject(prefs.getString("notified", "{}"));
        for (java.util.Iterator<String> keys = saved.keys(); keys.hasNext(); ) {
            String key = keys.next();
            notified.put(key, saved.optLong(key));
        }
        List<ChatAlerts.Alert> alerts = ChatAlerts.pending(body.optJSONObject("inbox"), notified, prefs.getLong("enabledAt", 0));
        if (alerts.isEmpty()) return;
        ensureChannel(context);
        for (ChatAlerts.Alert alert : alerts) {
            show(context, alert);
            saved.put(alert.friendId, alert.at);
        }
        prefs.edit().putString("notified", saved.toString()).apply();
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Mensajes de amigos", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Avisos cuando un amigo te escribe en el chat de ONDA.");
        manager.createNotificationChannel(channel);
    }

    private static void show(Context context, ChatAlerts.Alert alert) {
        // Tocar el aviso abre ONDA directamente en esa conversación.
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("onda://chat/" + Uri.encode(alert.friendId)), context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(context, alert.friendId.hashCode(), open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        String title = alert.unread > 1 ? alert.friendName + " (" + alert.unread + " mensajes)" : alert.friendName;
        NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_onda_notification)
                .setContentTitle(title)
                .setContentText(alert.text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(alert.text))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pending);
        try {
            NotificationManagerCompat.from(context).notify(("chat:" + alert.friendId).hashCode(), notification.build());
        } catch (SecurityException ignored) {
            // Sin permiso de notificaciones: no hay nada que mostrar.
        }
    }

    private static JSONObject post(String backend, String payload) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(backend + "/api/social").openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("User-Agent", "ONDA-Android");
            connection.setRequestProperty("X-Onda-Native", "1");
            connection.setRequestProperty("Origin", "https://onda.local");
            try (OutputStream output = connection.getOutputStream()) { output.write(payload.getBytes(StandardCharsets.UTF_8)); }
            int status = connection.getResponseCode();
            InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (input == null) return null;
            try (InputStream stream = input; ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096];
                int count, total = 0;
                while ((count = stream.read(buffer)) != -1 && total < 512 * 1024) { bytes.write(buffer, 0, count); total += count; }
                String text = bytes.toString(StandardCharsets.UTF_8.name());
                return text.isEmpty() ? null : new JSONObject(text);
            }
        } finally {
            connection.disconnect();
        }
    }
}
