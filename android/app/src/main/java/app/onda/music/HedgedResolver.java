package app.onda.music;

import java.io.IOException;
import java.util.concurrent.*;

/** Inicia una ruta y agrega otra si tarda; quien llama decide si valida antes del uso real. */
final class HedgedResolver<T> {
    interface Attempt<T> { T run() throws IOException; }
    private final ExecutorService workers;
    HedgedResolver(ExecutorService workers) { this.workers = workers; }
    T resolve(Attempt<T> primary, Attempt<T> alternate, long hedgeMs, long deadlineMs) throws IOException {
        ExecutorCompletionService<T> completed = new ExecutorCompletionService<>(workers);
        AudioRequestScope a = new AudioRequestScope(), b = new AudioRequestScope();
        Future<T> first;
        try { first = completed.submit(() -> scoped(a, primary)); }
        catch (RejectedExecutionException busy) { return primary.run(); } // el playback no espera a precargas en la cola
        Future<T> second = null; Future<T> winner = null;
        long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(deadlineMs);
        IOException primaryFailure = null, alternateFailure = null;
        try {
            Future<T> ready = completed.poll(Math.min(hedgeMs, deadlineMs), TimeUnit.MILLISECONDS);
            int pending = 1;
            if (ready != null) {
                pending--;
                try { T value = ready.get(); winner = ready; return value; }
                catch (ExecutionException error) { primaryFailure = failure(error.getCause()); }
                // La restricción de edad es del video: la otra ruta solo gastaría peticiones.
                if (AudioFailure.isAgeRestricted(primaryFailure)) throw primaryFailure;
            }
            try { second = completed.submit(() -> scoped(b, alternate)); pending++; }
            catch (RejectedExecutionException busy) { /* dejar acabar el primario, sin lanzar más tráfico */ }
            while (pending > 0) {
                long left = end - System.nanoTime();
                if (left <= 0) break;
                ready = completed.poll(left, TimeUnit.NANOSECONDS);
                if (ready == null) break;
                pending--;
                try { T value = ready.get(); winner = ready; return value; }
                catch (ExecutionException error) {
                    if (ready == first) primaryFailure = failure(error.getCause()); else alternateFailure = failure(error.getCause());
                }
            }
            if (pending > 0) throw new AudioFailure("extract", "AUDIO_TIMEOUT", "La fuente tardó demasiado. Reintenta o prueba otra red.");
            // Si ambas fallan, cuenta la que explica la causa (p. ej. YouTube bloqueando la red);
            // la otra queda adjunta para el registro.
            if (primaryFailure != null && alternateFailure != null && primaryFailure != alternateFailure) {
                primaryFailure.addSuppressed(alternateFailure); alternateFailure.addSuppressed(primaryFailure);
            }
            if (primaryFailure != null && alternateFailure != null
                    && AudioFailure.rank(AudioFailure.from(alternateFailure, "extract")) > AudioFailure.rank(AudioFailure.from(primaryFailure, "extract"))) throw alternateFailure;
            if (primaryFailure != null) throw primaryFailure;
            if (alternateFailure != null) throw alternateFailure;
            throw new AudioFailure("extract", "AUDIO_NO_STREAM", "No hay una fuente de audio válida disponible.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException("Resolución cancelada.");
        } finally {
            if (winner != first) { a.cancel(); first.cancel(true); }
            if (second != null && winner != second) { b.cancel(); second.cancel(true); }
        }
    }
    private static <T> T scoped(AudioRequestScope scope, Attempt<T> attempt) throws IOException {
        AudioRequestScope.enter(scope);
        try { return attempt.run(); }
        finally { AudioRequestScope.leave(); }
    }
    private static IOException failure(Throwable error) {
        if (error instanceof IOException) return (IOException) error;
        if (error instanceof Error) throw (Error) error;
        return AudioFailure.from(error, "extract");
    }
}
