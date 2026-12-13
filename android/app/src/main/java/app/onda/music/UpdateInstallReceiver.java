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

    @Override public void onReceive(Context context, Intent intent) {
        if (!ACTION.equals(intent.getAction())) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Primera vez (o Android < 12): el sistema pide confirmar la actualización.
            Intent confirm = Build.VERSION.SDK_INT >= 33
                    ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class)
                    : intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try { context.startActivity(confirm); } catch (Exception error) { Log.w("ONDA", "No se pudo abrir la confirmación de actualización", error); }
            }
            return;
        }
        if (status != PackageInstaller.STATUS_SUCCESS) {
            Log.w("ONDA", "Actualización no instalada: " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
