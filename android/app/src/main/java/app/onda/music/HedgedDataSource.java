package app.onda.music;

import android.net.Uri;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Abre la conexión de audio con un «plan B»: si el servidor no respondió en
 * {@link #HEDGE_DELAY_MS}, abre una segunda conexión al mismo enlace y se queda con la primera
 * que responda; la otra se cierra sin leerla. Medido en el teléfono: casi todas las aperturas
 * tardan 0,2–0,6 s, pero una tardó 3,4 s (típico de un paquete perdido al conectar, que TCP
 * reintenta a 1 s y luego a 2 s). Con el plan B esa espera queda en ~1,5 s.
 *
 * Un error rápido (403, 404…) no lanza el plan B: se informa enseguida y el reproductor hace su
 * reintento normal con un enlace nuevo.
 */
@UnstableApi
final class HedgedDataSource implements DataSource {
    static final long HEDGE_DELAY_MS = 1_200;

    private static final ThreadPoolExecutor OPENERS = new ThreadPoolExecutor(0, 16, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), task -> {
        Thread thread = new Thread(task, "onda-audio-open");
        thread.setDaemon(true);
        return thread;
    });

    static final class Factory implements DataSource.Factory {
        private final DataSource.Factory upstream;
        Factory(DataSource.Factory upstream) { this.upstream = upstream; }
        @Override public DataSource createDataSource() { return new HedgedDataSource(upstream); }
    }

    private final DataSource.Factory upstream;
    private final List<TransferListener> listeners = new ArrayList<>();
    @Nullable private DataSource opened;

    HedgedDataSource(DataSource.Factory upstream) { this.upstream = upstream; }

    @Override public void addTransferListener(TransferListener listener) { listeners.add(listener); }

    private static final class Opened {
        final DataSource source;
        final long length;
        Opened(DataSource source, long length) { this.source = source; this.length = length; }
    }

    private Opened openOne(DataSpec spec) throws IOException {
        DataSource source = upstream.createDataSource();
        for (TransferListener listener : listeners) source.addTransferListener(listener);
        try {
            return new Opened(source, source.open(spec));
        } catch (IOException | RuntimeException error) {
            closeQuietly(source);
            throw error;
        }
    }

    @Override public long open(DataSpec spec) throws IOException {
        Opened result = race(OPENERS, () -> openOne(spec), () -> openOne(spec), HEDGE_DELAY_MS, loser -> closeQuietly(loser.source));
        opened = result.source;
        return result.length;
    }

    @Override public int read(byte[] buffer, int offset, int length) throws IOException {
        if (opened == null) throw new IOException("Fuente sin abrir.");
        return opened.read(buffer, offset, length);
    }

    @Nullable @Override public Uri getUri() { return opened == null ? null : opened.getUri(); }

    @Override public Map<String, List<String>> getResponseHeaders() {
        return opened == null ? Collections.emptyMap() : opened.getResponseHeaders();
    }

    @Override public void close() throws IOException {
        DataSource current = opened;
        opened = null;
        if (current != null) current.close();
    }

    private static void closeQuietly(DataSource source) {
        try { source.close(); } catch (IOException | RuntimeException ignored) { /* ya no se usa */ }
    }

    /* ----------------------------- carrera con plan B ----------------------------- */

    interface Attempt<T> { T run() throws IOException; }
    interface Discard<T> { void discard(T loser); }

    private static final class Race<T> {
        T winner;
        boolean decided;
        IOException primaryError, secondaryError;
        boolean secondaryStarted;
    }

    /**
     * Corre `primary`; si no terminó en `delayMs`, corre también `secondary`. Devuelve el primer
     * éxito y entrega a `discard` el resultado que llegue tarde. Si `primary` falla antes del plan B,
     * su error sale enseguida; si fallan ambas, sale el de `primary` (con el otro adjunto).
     */
    static <T> T race(Executor executor, Attempt<T> primary, Attempt<T> secondary, long delayMs, Discard<T> discard) throws IOException {
        Race<T> state = new Race<>();
        start(executor, state, primary, true, discard);
        synchronized (state) {
            try {
                long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(delayMs);
                long left;
                while (!state.decided && state.primaryError == null && (left = deadline - System.nanoTime()) > 0) {
                    TimeUnit.NANOSECONDS.timedWait(state, left);
                }
                if (state.decided) return state.winner;
                if (state.primaryError != null) { state.decided = true; throw state.primaryError; }
                state.secondaryStarted = true;
            } catch (InterruptedException interrupted) {
                state.decided = true;
                Thread.currentThread().interrupt();
                throw new InterruptedIOException("Apertura cancelada.");
            }
        }
        start(executor, state, secondary, false, discard);
        synchronized (state) {
            try {
                while (!state.decided && (state.primaryError == null || state.secondaryError == null)) state.wait();
                if (state.decided) return state.winner;
                state.decided = true;
                state.primaryError.addSuppressed(state.secondaryError);
                throw state.primaryError;
            } catch (InterruptedException interrupted) {
                state.decided = true;
                Thread.currentThread().interrupt();
                throw new InterruptedIOException("Apertura cancelada.");
            }
        }
    }

    private static <T> void start(Executor executor, Race<T> state, Attempt<T> attempt, boolean primary, Discard<T> discard) {
        Runnable task = () -> {
            T value;
            try {
                value = attempt.run();
            } catch (IOException | RuntimeException error) {
                IOException failure = error instanceof IOException ? (IOException) error : new IOException(error);
                synchronized (state) {
                    if (primary) state.primaryError = failure; else state.secondaryError = failure;
                    state.notifyAll();
                }
                return;
            }
            boolean won;
            synchronized (state) {
                won = !state.decided;
                if (won) { state.decided = true; state.winner = value; state.notifyAll(); }
            }
            if (!won) discard.discard(value);
        };
        try {
            executor.execute(task);
        } catch (java.util.concurrent.RejectedExecutionException busy) {
            // Sin hilos libres: se abre aquí mismo (sin plan B, como antes).
            task.run();
        }
    }
}
