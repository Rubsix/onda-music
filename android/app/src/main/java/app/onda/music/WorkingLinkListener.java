package app.onda.music;

import android.net.Uri;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

/**
 * Cada vez que un enlace de audio abre bien (el servidor respondió y empiezan a llegar bytes),
 * se lo cuenta al resolvedor: ese enlace queda verificado y la próxima vez que suene esa canción
 * no hace falta la conexión de prueba ({@link SongResolver#confirmWorking}).
 */
@UnstableApi
final class WorkingLinkListener implements TransferListener {
    static final WorkingLinkListener INSTANCE = new WorkingLinkListener();
    /** El mismo enlace abre varias veces por canción (por tramos): basta avisar una. */
    @Nullable private volatile String lastConfirmed;

    private WorkingLinkListener() {}

    @Override public void onTransferStart(DataSource source, DataSpec dataSpec, boolean isNetwork) {
        if (!isNetwork || dataSpec == null) return;
        Uri uri = dataSpec.uri;
        if (uri == null || !"https".equalsIgnoreCase(uri.getScheme())) return;
        String url = uri.toString();
        if (url.equals(lastConfirmed)) return;
        lastConfirmed = url;
        SongResolver.confirmWorking(url);
    }
    @Override public void onTransferInitializing(DataSource source, DataSpec dataSpec, boolean isNetwork) {}
    @Override public void onBytesTransferred(DataSource source, DataSpec dataSpec, boolean isNetwork, int bytesTransferred) {}
    @Override public void onTransferEnd(DataSource source, DataSpec dataSpec, boolean isNetwork) {}

    /** Reparte los avisos de transferencia a varios oyentes (la fábrica HTTP admite uno solo). */
    @UnstableApi
    static final class Fanout implements TransferListener {
        private final TransferListener[] listeners;
        Fanout(TransferListener... listeners) { this.listeners = listeners; }
        @Override public void onTransferInitializing(DataSource source, DataSpec dataSpec, boolean isNetwork) {
            for (TransferListener listener : listeners) listener.onTransferInitializing(source, dataSpec, isNetwork);
        }
        @Override public void onTransferStart(DataSource source, DataSpec dataSpec, boolean isNetwork) {
            for (TransferListener listener : listeners) listener.onTransferStart(source, dataSpec, isNetwork);
        }
        @Override public void onBytesTransferred(DataSource source, DataSpec dataSpec, boolean isNetwork, int bytesTransferred) {
            for (TransferListener listener : listeners) listener.onBytesTransferred(source, dataSpec, isNetwork, bytesTransferred);
        }
        @Override public void onTransferEnd(DataSource source, DataSpec dataSpec, boolean isNetwork) {
            for (TransferListener listener : listeners) listener.onTransferEnd(source, dataSpec, isNetwork);
        }
    }
}
