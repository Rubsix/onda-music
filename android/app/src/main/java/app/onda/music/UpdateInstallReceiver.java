package app.onda.music;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Log;

/** Resultado de la sesión de instalación de una actualización de ONDA. */
public final class UpdateInstallReceiver extends BroadcastReceiver {
    static final String ACTION = "app.onda.music.UPDATE_INSTALL_STATUS";

    /** La interfaz de ONDA, si está abierta: abre la confirmación desde la actividad y recibe el resultado. */
    interface Listener {
        /** true si la actividad abrió la confirmación del sistema. */
        boolean onConfirm(Intent confirm);
        void onStatus(String status, String message);
    }
    static volatile Listener listener;

    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Primera vez (o Android < 12): el sistema pide confirmar la actualización.
            Intent confirm = Build.VERSION.SDK_INT >= 33
                    ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            Listener current = listener;
            boolean opened = false;
            // Desde un receptor, Android 10+ puede bloquear abrir pantallas: primero se intenta
            // desde la actividad de ONDA, que está visible.
            if (confirm != null && current != null) opened = current.onConfirm(confirm);
            if (confirm != null && !opened) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try { context.startActivity(confirm); opened = true; } catch (Exception error) { Log.w("ONDA", "No se pudo abrir la confirmación de actualización", error); }
            }
            if (current != null) current.onStatus(opened ? "confirm" : "failed", opened ? "" : "Android no abrió la confirmación.");
            return;
        }
        String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        if (status != PackageInstaller.STATUS_SUCCESS) {
            Log.w("ONDA", "Actualización no instalada: " + message);
        }
        Listener current = listener;
        if (current != null) {
            String name = status == PackageInstaller.STATUS_SUCCESS ? "success"
                    : status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled"
                    : status == PackageInstaller.STATUS_FAILURE_CONFLICT ? "conflict"
                    : status == PackageInstaller.STATUS_FAILURE_STORAGE ? "storage"
                    : status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ? "incompatible"
                    : "failed";
            current.onStatus(name, message == null ? "" : message);
        }
    }
}
