package app.onda.music;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import java.util.function.ToLongFunction;

/** LRU + una única resolución en vuelo por canción. Lo que se guarda en disco va aparte (LinkStore). */
final class ResolutionCache<T> {
    interface Loader<T> { T load() throws IOException; }
    private final int capacity;
    private final LongSupplier clock;
    private final ToLongFunction<T> expiry;
    private final LinkedHashMap<String, T> values = new LinkedHashMap<>(16, .75f, true);
    private final Map<String, FutureTask<T>> flights = new java.util.HashMap<>();
    final AtomicLong hits = new AtomicLong(), loads = new AtomicLong(), joins = new AtomicLong();
    ResolutionCache(int capacity, ToLongFunction<T> expiry) { this(capacity, expiry, System::currentTimeMillis); }
    ResolutionCache(int capacity, ToLongFunction<T> expiry, LongSupplier clock) {
        if (capacity < 1) throw new IllegalArgumentException();
        this.capacity = capacity; this.expiry = expiry; this.clock = clock;
    }
    synchronized T peek(String key) {
        T value = values.get(key);
        if (value != null && expiry.applyAsLong(value) > clock.getAsLong()) return value;
        values.remove(key); return null;
    }
    static final class Lookup<T> {
        final T value;
        final boolean cacheHit, joinedFlight;
        Lookup(T value, boolean cacheHit, boolean joinedFlight) {
            this.value = value; this.cacheHit = cacheHit; this.joinedFlight = joinedFlight;
        }
    }
    T get(String key, Loader<T> loader) throws IOException { return getWithStatus(key, loader).value; }
    Lookup<T> getWithStatus(String key, Loader<T> loader) throws IOException {
        FutureTask<T> task;
        boolean owner;
        synchronized (this) {
            T value = peek(key);
            if (value != null) { hits.incrementAndGet(); return new Lookup<>(value, true, false); }
            task = flights.get(key); owner = task == null;
            if (owner) { task = new FutureTask<>(loader::load); flights.put(key, task); loads.incrementAndGet(); }
            else joins.incrementAndGet();
        }
        if (owner) task.run(); // foreground no espera detrás de una cola de precargas ajenas
        try {
            T result = task.get();
            synchronized (this) {
                if (flights.get(key) == task && expiry.applyAsLong(result) > clock.getAsLong()) {
                    values.put(key, result);
                    while (values.size() > capacity) values.remove(values.keySet().iterator().next());
                }
            }
            return new Lookup<>(result, false, !owner);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException("Resolución interrumpida.");
        } catch (ExecutionException error) {
            Throwable cause = error.getCause();
            if (cause instanceof IOException) throw (IOException) cause;
            if (cause instanceof Error) throw (Error) cause;
            throw AudioFailure.from(cause, "extract");
        } finally {
            if (owner) synchronized (this) { flights.remove(key, task); }
        }
    }
    synchronized void forget(String key) {
        values.remove(key); flights.remove(key); // una tarea antigua no puede volver a guardar un enlace invalidado
    }
    synchronized int size() { return values.size(); }
    /** Siembra un valor ya conocido (p. ej. guardado en disco) sin pisar uno presente ni una búsqueda en vuelo. */
    synchronized void seed(String key, T value) {
        if (value == null || values.containsKey(key) || flights.containsKey(key) || expiry.applyAsLong(value) <= clock.getAsLong()) return;
        values.put(key, value);
        while (values.size() > capacity) values.remove(values.keySet().iterator().next());
    }
    /**
     * Reemplaza en su sitio las entradas que `change` devuelva distintas (sin tocar el orden LRU
     * ni las búsquedas en vuelo). Devuelve cuántas cambiaron.
     */
    synchronized int update(java.util.function.UnaryOperator<T> change) {
        int changed = 0;
        for (Map.Entry<String, T> entry : values.entrySet()) {
            T next = change.apply(entry.getValue());
            if (next != null && next != entry.getValue()) { entry.setValue(next); changed++; }
        }
        return changed;
    }
    /** Vacía lo guardado (las búsquedas en curso terminan y se descartan solas si vencieron). */
    synchronized void clear() { values.clear(); }
}
