package app.onda.music;

import androidx.media3.common.util.UnstableApi;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import java.util.Calendar;

/** Laboratorio · despertador con una canción y el saludo de DJ Livi. */
@UnstableApi
final class LabAlarm {
    static final String ACTION_FIRE = "app.onda.music.action.LAB_ALARM_FIRE";
    static final String ACTION_STOP = "app.onda.music.action.LAB_ALARM_STOP";
    static final String ACTION_SNOOZE = "app.onda.music.action.LAB_ALARM_SNOOZE";
    static final int NOTIFICATION_ID = 4_701;
    private static final int REQUEST = 4_700;

    private LabAlarm() {}

    static SharedPreferences prefs(Context context) { return context.getSharedPreferences("onda-lab-alarm", Context.MODE_PRIVATE); }

    /** Próxima hora HH:MM a partir de ahora (hoy si no pasó, si no mañana). */
    static long nextOccurrence(long now, int hour, int minute) {
        Calendar calendar = Calendar.getInstance();
        calendar.setTimeInMillis(now);
        calendar.set(Calendar.HOUR_OF_DAY, hour);
        calendar.set(Calendar.MINUTE, minute);
        calendar.set(Calendar.SECOND, 0);
        calendar.set(Calendar.MILLISECOND, 0);
        if (calendar.getTimeInMillis() <= now) calendar.add(Calendar.DAY_OF_YEAR, 1);
        return calendar.getTimeInMillis();
    }

    /**
     * Momento elegido en la app (incluye el día: hoy, mañana…). Si no llega o ya pasó, la próxima
     * vez que el reloj marque HH:MM.
     */
    static long firstRing(long now, long requestedAt, int hour, int minute) {
        if (requestedAt > now + 30_000L && requestedAt < now + 8L * 24 * 60 * 60 * 1000) return requestedAt;
        return nextOccurrence(now, hour, minute);
    }

    static void set(Context context, int hour, int minute, boolean repeat, String tracks, String backend, String greeting) {
        set(context, hour, minute, repeat, tracks, backend, greeting, 0L);
    }

    static void set(Context context, int hour, int minute, boolean repeat, String tracks, String backend, String greeting, long requestedAt) {
        long at = firstRing(System.currentTimeMillis(), requestedAt, hour, minute);
        prefs(context).edit().putBoolean("enabled", true).putInt("hour", hour).putInt("minute", minute).putBoolean("repeat", repeat)
                .putString("tracks", tracks).putString("backend", backend).putString("greeting", greeting).putLong("at", at).apply();
        schedule(context, at);
    }

    static void cancel(Context context) {
        prefs(context).edit().putBoolean("enabled", false).putLong("at", 0).apply();
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager != null) manager.cancel(firePending(context));
    }

    static void snooze(Context context, int minutes) {
        long at = System.currentTimeMillis() + minutes * 60_000L;
        prefs(context).edit().putLong("at", at).apply();
        schedule(context, at);
    }

    /** Tras sonar: repetir mañana a la misma hora o desactivarse. */
    static void afterFire(Context context) {
        SharedPreferences prefs = prefs(context);
        if (prefs.getBoolean("repeat", false)) {
            long at = nextOccurrence(System.currentTimeMillis() + 60_000L, prefs.getInt("hour", 7), prefs.getInt("minute", 0));
            prefs.edit().putLong("at", at).apply();
            schedule(context, at);
        } else {
            prefs.edit().putBoolean("enabled", false).putLong("at", 0).apply();
        }
    }

    /** Al reiniciar el teléfono las alarmas se borran: volver a programarla. */
    static void restore(Context context) {
        SharedPreferences prefs = prefs(context);
        if (!prefs.getBoolean("enabled", false)) return;
        long at = prefs.getLong("at", 0);
        if (at <= System.currentTimeMillis()) at = nextOccurrence(System.currentTimeMillis(), prefs.getInt("hour", 7), prefs.getInt("minute", 0));
        prefs.edit().putLong("at", at).apply();
        schedule(context, at);
    }

    private static void schedule(Context context, long at) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent show = PendingIntent.getActivity(context, REQUEST + 1,
                new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            manager.setAlarmClock(new AlarmManager.AlarmClockInfo(at, show), firePending(context));
        } catch (SecurityException denied) {
            // Sin permiso de alarma exacta: aproximada, pero suena igual.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, firePending(context));
            else manager.set(AlarmManager.RTC_WAKEUP, at, firePending(context));
        }
    }

    private static PendingIntent firePending(Context context) {
        Intent intent = new Intent(context, LabAlarmReceiver.class).setAction(ACTION_FIRE);
        return PendingIntent.getBroadcast(context, REQUEST, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent serviceAction(Context context, String action, int request) {
        Intent intent = new Intent(context, OndaPlaybackService.class).setAction(action);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) return PendingIntent.getForegroundService(context, request, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return PendingIntent.getService(context, request, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
