package app.onda.music;

import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** Una rama perdedora de la carrera cierra sus conexiones; no deja tráfico fantasma. */
final class AudioRequestScope {
    private static final ThreadLocal<AudioRequestScope> CURRENT = new ThreadLocal<>();
    private final Set<HttpURLConnection> connections = ConcurrentHashMap.newKeySet();
    private volatile boolean cancelled;
    static void enter(AudioRequestScope scope) { CURRENT.set(scope); }
    static void leave() { CURRENT.remove(); }
    static AudioRequestScope register(HttpURLConnection connection) throws InterruptedIOException {
        AudioRequestScope scope = CURRENT.get();
        if (Thread.currentThread().isInterrupted() || (scope != null && scope.cancelled)) { connection.disconnect(); throw new InterruptedIOException("Petición de audio cancelada."); }
        if (scope != null) {
            scope.connections.add(connection);
            if (scope.cancelled) { connection.disconnect(); scope.connections.remove(connection); throw new InterruptedIOException("Petición de audio cancelada."); }
        }
        return scope;
    }
    static void release(AudioRequestScope scope, HttpURLConnection connection) { if (scope != null) scope.connections.remove(connection); }
    void cancel() { cancelled = true; for (HttpURLConnection connection : connections) connection.disconnect(); connections.clear(); }
}
