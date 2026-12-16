package app.onda.music;

import androidx.media3.common.util.UnstableApi;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Recibe la hora del despertador (y el reinicio del teléfono para reprogramarlo). */
@UnstableApi
public final class LabAlarmReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || "android.intent.action.MY_PACKAGE_REPLACED".equals(action)) {
            LabAlarm.restore(context);
            return;
        }
        if (!LabAlarm.ACTION_FIRE.equals(action)) return;
        Intent service = new Intent(context, OndaPlaybackService.class).setAction(LabAlarm.ACTION_FIRE);
        // Una alarma exacta permite arrancar el servicio de música desde segundo plano.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(service);
        else context.startService(service);
    }
}
