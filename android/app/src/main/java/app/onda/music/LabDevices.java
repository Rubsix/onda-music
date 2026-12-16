package app.onda.music;

import androidx.media3.common.util.UnstableApi;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;

/**
 * Laboratorio · al conectar audífonos o el Bluetooth del carro (sin permiso de
 * Bluetooth: AudioManager informa los dispositivos de salida), ONDA ofrece seguir
 * donde ibas o, si es un dispositivo marcado como carro, un mix para manejar.
 */
@UnstableApi
final class LabDevices {
    static final String CHANNEL = "onda_lab";
    static final String ACTION_RESUME = "app.onda.music.action.LAB_DEVICE_RESUME";
    static final String ACTION_DRIVE = "app.onda.music.action.LAB_DEVICE_DRIVE";
    static final int NOTIFICATION_ID = 4_702;
    private static boolean registered;
    private static long lastNotifiedAt;

    private LabDevices() {}

    static SharedPreferences prefs(Context context) { return context.getSharedPreferences("onda-lab-devices", Context.MODE_PRIVATE); }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Laboratorio de ONDA", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Despertador y avisos al conectar audífonos o el carro.");
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    static boolean isOutput(int type) {
        return type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
                type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_USB_HEADSET ||
                (Build.VERSION.SDK_INT >= 31 && (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER));
    }

    static String name(AudioDeviceInfo device) {
        CharSequence product = device.getProductName();
        String name = product == null ? "" : product.toString().trim();
        if (!name.isEmpty()) return name;
        return device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ? "Bluetooth" : "Audífonos";
    }

    /** Dispositivos de salida conectados ahora (para que el usuario marque su carro). */
    static JSONArray connected(Context context) {
        JSONArray out = new JSONArray();
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return out;
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (!isOutput(device.getType())) continue;
            try { out.put(new JSONObject().put("name", name(device)).put("bluetooth", device.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP)); }
            catch (Exception ignored) { /* nombre raro */ }
        }
        return out;
    }

    static boolean isCar(Context context, String deviceName) {
        try {
            JSONArray cars = new JSONArray(prefs(context).getString("cars", "[]"));
            String wanted = deviceName.toLowerCase(Locale.ROOT);
            for (int i = 0; i < cars.length(); i++) if (cars.optString(i).toLowerCase(Locale.ROOT).equals(wanted)) return true;
        } catch (Exception ignored) { /* lista vacía */ }
        return false;
    }

    /** Se registra una vez por proceso; los avisos solo salen si está activado. */
    static synchronized void register(Context context) {
        if (registered || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return;
        registered = true;
        final Context app = context.getApplicationContext();
        final long registeredAt = System.currentTimeMillis();
        audio.registerAudioDeviceCallback(new AudioDeviceCallback() {
            @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                // Android informa al registrarse los que ya estaban: ignorar ese primer aviso.
                if (System.currentTimeMillis() - registeredAt < 3_000) return;
                for (AudioDeviceInfo device : added) {
                    if (device.isSink() && isOutput(device.getType())) { onConnected(app, name(device)); return; }
                }
            }
        }, new Handler(Looper.getMainLooper()));
    }

    private static void onConnected(Context context, String deviceName) {
        if (!prefs(context).getBoolean("enabled", false)) return;
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service != null && service.labIsPlaying()) return;
        long now = System.currentTimeMillis();
        if (now - lastNotifiedAt < 60_000) return;
        lastNotifiedAt = now;
        boolean car = isCar(context, deviceName);
        boolean hasDriveMix = prefs(context).getString("driveTracks", "").length() > 2;
        ensureChannel(context);
        PendingIntent open = PendingIntent.getActivity(context, 4_710,
                new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_onda_notification)
                .setContentTitle(car ? "En el carro · " + deviceName : deviceName + " conectado")
                .setContentText(car ? "¿Te pongo un mix para manejar?" : "¿Sigues donde ibas?")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                .setAutoCancel(true)
                .setTimeoutAfter(5 * 60_000L)
                .setContentIntent(open)
                .addAction(android.R.drawable.ic_media_play, "Seguir donde iba", LabAlarm.serviceAction(context, ACTION_RESUME, 4_711));
        if (car && hasDriveMix) builder.addAction(android.R.drawable.ic_media_ff, "Mix para manejar", LabAlarm.serviceAction(context, ACTION_DRIVE, 4_712));
        try { NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build()); }
        catch (SecurityException denied) { /* sin permiso de notificaciones */ }
    }
}
