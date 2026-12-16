package app.onda.music;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.concurrent.Executor;

/**
 * Precargas de canciones con una cola pequeña: nunca carga una playlist entera.
 * Con varios «workers» resuelve en paralelo las filas que se ven en pantalla
 * (cada resolución tarda ~2 s y casi todo es espera de red). Si la cola se llena,
 * se descarta la petición más vieja: al desplazarte, mandan las filas que ves ahora.
 */
final class WarmupQueue {
    private final Executor executor;
    private final int capacity;
    private final int workers;
    private final LinkedHashMap<String, Runnable> pending = new LinkedHashMap<>();
    private final Set<String> active = new HashSet<>();
    private int running;

    WarmupQueue(int capacity, Executor executor) { this(capacity, 1, executor); }
    WarmupQueue(int capacity, int workers, Executor executor) {
        if (capacity < 1 || workers < 1) throw new IllegalArgumentException();
        this.capacity = capacity; this.workers = workers; this.executor = executor;
    }
    synchronized void offer(String key, Runnable job) {
        if (active.contains(key) || pending.containsKey(key)) return;
        while (pending.size() >= capacity) pending.remove(pending.keySet().iterator().next());
        pending.put(key, job);
        startWorkers();
    }
    /**
     * Las filas que el usuario ve AHORA pasan al frente (en orden de pantalla) y, si la cola
     * se llena, se descarta lo más viejo del final: al desplazarse, lo que ya no se ve espera.
     */
    synchronized void offerFirst(LinkedHashMap<String, Runnable> batch) {
        LinkedHashMap<String, Runnable> next = new LinkedHashMap<>();
        for (java.util.Map.Entry<String, Runnable> entry : batch.entrySet()) {
            if (next.size() >= capacity) break;
            if (!active.contains(entry.getKey())) next.put(entry.getKey(), entry.getValue());
        }
        for (java.util.Map.Entry<String, Runnable> entry : pending.entrySet()) {
            if (next.size() >= capacity) break;
            if (!next.containsKey(entry.getKey())) next.put(entry.getKey(), entry.getValue());
        }
        pending.clear(); pending.putAll(next);
        startWorkers();
    }
    private void startWorkers() {
        while (running < workers && running < pending.size()) {
            running++;
            try { executor.execute(this::drain); }
            catch (RuntimeException rejected) { running--; return; } // sin hilos libres: el que ya corre seguirá con la cola
        }
    }
    private void drain() {
        String key = null;
        for (;;) {
            Runnable job;
            synchronized (this) {
                if (key != null) active.remove(key);
                if (pending.isEmpty()) { running--; return; }
                key = pending.keySet().iterator().next(); job = pending.remove(key);
                active.add(key);
            }
            try { job.run(); } catch (RuntimeException ignored) { /* una precarga nunca cambia el playbackError */ }
        }
    }
    /** Keep and promote selected work when the user starts a track; discard stale list prefetches. */
    synchronized void retainAndPrioritize(String... keys) {
        LinkedHashMap<String, Runnable> selected = new LinkedHashMap<>();
        for (String key : keys) {
            Runnable job = pending.get(key);
            if (job != null) selected.put(key, job);
        }
        pending.clear();
        pending.putAll(selected);
    }
    synchronized void clearPending() { pending.clear(); }
    synchronized int pendingCount() { return pending.size(); }
}
