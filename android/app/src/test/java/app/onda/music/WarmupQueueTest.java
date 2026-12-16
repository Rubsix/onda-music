package app.onda.music;

import org.junit.Test;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import static org.junit.Assert.*;

public class WarmupQueueTest {
    @Test public void queueIsBoundedAndDoesNotDuplicateRows() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, dispatch::add);
        for (String key : Arrays.asList("1", "1", "2", "3", "4")) queue.offer(key, () -> ran.add(key));
        assertEquals(3, queue.pendingCount()); assertEquals(1, dispatch.size()); dispatch.get(0).run();
        assertEquals(Arrays.asList("2", "3", "4"), ran);
    }
    @Test public void clearingPendingWorkDoesNotFetchTheOldPlaylist() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, dispatch::add);
        queue.offer("old", () -> ran.add("old")); queue.clearPending(); queue.offer("new", () -> ran.add("new")); dispatch.get(0).run();
        assertEquals(Arrays.asList("new"), ran);
    }
    @Test public void selectedPlaybackWarmupIsRetainedAndMovedAheadOfStaleRows() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, dispatch::add);
        queue.offer("stale-first", () -> ran.add("stale-first"));
        queue.offer("selected", () -> ran.add("selected"));
        queue.offer("stale-last", () -> ran.add("stale-last"));

        queue.retainAndPrioritize("selected", "selected-match");
        assertEquals(1, queue.pendingCount());
        dispatch.get(0).run();
        assertEquals(Arrays.asList("selected"), ran);
    }
    @Test public void selectedMatchAndSourceWarmupsAreKeptInPriorityOrder() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, dispatch::add);
        queue.offer("stale", () -> ran.add("stale"));
        queue.offer("source", () -> ran.add("source"));
        queue.offer("match", () -> ran.add("match"));

        queue.retainAndPrioritize("source", "match");
        dispatch.get(0).run();
        assertEquals(Arrays.asList("source", "match"), ran);
    }

    @Test public void aFailureDoesNotBlockTheFollowingWarmup() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, dispatch::add);
        queue.offer("bad", () -> { throw new IllegalStateException("test only"); }); queue.offer("good", () -> ran.add("good")); dispatch.get(0).run();
        assertEquals(Arrays.asList("good"), ran);
    }

    @Test public void severalWorkersDrainVisibleRowsInParallelWithoutDuplicates() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(8, 2, dispatch::add);
        for (String key : Arrays.asList("a", "b", "c", "a")) queue.offer(key, () -> ran.add(key));
        assertEquals(2, dispatch.size()); // dos resoluciones a la vez, no tres
        dispatch.get(0).run(); dispatch.get(1).run();
        assertEquals(Arrays.asList("a", "b", "c"), ran);
        queue.offer("d", () -> ran.add("d"));
        assertEquals(3, dispatch.size()); // al quedar libres, un worker nuevo toma lo siguiente
    }

    @Test public void rowsSeenNowJumpAheadOfOlderListsAndPushOutTheOldest() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(4, 1, dispatch::add);
        for (String key : Arrays.asList("old1", "old2", "old3")) queue.offer(key, () -> ran.add(key));
        java.util.LinkedHashMap<String, Runnable> visible = new java.util.LinkedHashMap<>();
        for (String key : Arrays.asList("new1", "new2", "old2")) visible.put(key, () -> ran.add(key));
        queue.offerFirst(visible);
        dispatch.get(0).run();
        assertEquals(Arrays.asList("new1", "new2", "old2", "old1"), ran); // «old3» quedó fuera
    }

    @Test public void aFullQueueKeepsTheRowsSeenMostRecently() {
        List<Runnable> dispatch = new ArrayList<>(); List<String> ran = new ArrayList<>();
        WarmupQueue queue = new WarmupQueue(3, 1, dispatch::add);
        for (String key : Arrays.asList("1", "2", "3", "4", "5")) queue.offer(key, () -> ran.add(key));
        dispatch.get(0).run();
        assertEquals(Arrays.asList("3", "4", "5"), ran);
    }
}
