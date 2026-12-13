package app.onda.music;

import java.util.LinkedHashMap;
import java.util.concurrent.Executor;

/** Una precarga en ejecución y una cola muy pequeña; nunca cargar una playlist entera. */
final class WarmupQueue {
    private final Executor executor;
    private final int capacity;
    private final LinkedHashMap<String, Runnable> pending = new LinkedHashMap<>();
    private String active;
    private boolean draining;
    WarmupQueue(int capacity, Executor executor) { if (capacity < 1) throw new IllegalArgumentException(); this.capacity = capacity; this.executor = executor; }
    synchronized void offer(String key, Runnable job) {
        if (key.equals(active) || pending.containsKey(key)) return;
        while (pending.size() >= capacity) pending.remove(pending.keySet().iterator().next());
        pending.put(key, job);
        if (!draining) { draining = true; executor.execute(this::drain); }
    }
    private void drain() {
        for (;;) {
            Runnable job;
            synchronized (this) {
                if (pending.isEmpty()) { active = null; draining = false; return; }
                active = pending.keySet().iterator().next(); job = pending.remove(active);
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
