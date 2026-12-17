package app.onda.music;

import android.net.Uri;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Usa la caché de audio solo para pedidos etiquetados con {@link AudioCache.Tag}
 * (canciones de streaming con formato identificable). Descargas, archivos
 * locales y fuentes sin formato fijo van directo, sin duplicarse en disco.
 */
@UnstableApi
final class SelectiveCacheDataSource implements DataSource {
    /** Recibe hitos del arranque por clave de pedido (puede ser null). */
    interface Marker { void mark(@Nullable String requestKey, String event); }

    private final DataSource plain;
    private final DataSource cached;
    @Nullable private final Marker marker;
    @Nullable private DataSource active;
    @Nullable private String requestKey;
    private boolean readCalled, dataSeen;

    SelectiveCacheDataSource(DataSource plain, DataSource cached) { this(plain, cached, null); }
    SelectiveCacheDataSource(DataSource plain, DataSource cached, @Nullable Marker marker) {
        this.plain = plain;
        this.cached = cached;
        this.marker = marker;
    }
    private void mark(String event) { if (marker != null) marker.mark(requestKey, event); }

    static boolean usesCache(DataSpec spec) { return spec.customData instanceof AudioCache.Tag; }

    @Override public void addTransferListener(TransferListener listener) {
        plain.addTransferListener(listener);
        cached.addTransferListener(listener);
    }

    @Override public long open(DataSpec dataSpec) throws IOException {
        active = usesCache(dataSpec) ? cached : plain;
        requestKey = dataSpec.key; readCalled = false; dataSeen = false;
        mark(active == cached ? "openStart(cache)" : "openStart(directo)");
        long length = active.open(dataSpec);
        mark("openEnd");
        return length;
    }

    @Override public int read(byte[] buffer, int offset, int length) throws IOException {
        if (active == null) throw new IOException("Fuente de audio cerrada.");
        if (!readCalled) { readCalled = true; mark("firstReadCall"); }
        int read = active.read(buffer, offset, length);
        if (!dataSeen && read > 0) { dataSeen = true; mark("firstReadData"); }
        return read;
    }

    @Nullable @Override public Uri getUri() { return active == null ? null : active.getUri(); }

    @Override public Map<String, List<String>> getResponseHeaders() {
        return active == null ? Collections.emptyMap() : active.getResponseHeaders();
    }

    @Override public void close() throws IOException {
        DataSource closing = active;
        active = null;
        if (closing != null) closing.close();
    }
}
