package app.onda.music;

import org.junit.Test;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import static org.junit.Assert.*;

public class HedgedResolverTest {
    @Test public void aFastPrimaryDoesNotStartAnotherRequest() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2); AtomicInteger alternate = new AtomicInteger();
        try { assertEquals("primary", new HedgedResolver<String>(workers).resolve(() -> "primary", () -> { alternate.incrementAndGet(); return "alternate"; }, 150, 2000)); assertEquals(0, alternate.get()); }
        finally { workers.shutdownNow(); }
    }
    @Test public void slowPrimaryCannotForceWaitingAfterVerifiedAlternateWins() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2); CountDownLatch neverFinish = new CountDownLatch(1); AtomicBoolean disconnected = new AtomicBoolean();
        HttpURLConnection connection = new HttpURLConnection(new URL("https://media.example/audio")) {
            public void connect() {} public boolean usingProxy() { return false; } public void disconnect() { disconnected.set(true); neverFinish.countDown(); }
        };
        try {
            String result = new HedgedResolver<String>(workers).resolve(() -> {
                AudioRequestScope.register(connection);
                try { neverFinish.await(3, TimeUnit.SECONDS); } catch (InterruptedException stopped) { throw new IOException(stopped); }
                return "slow";
            }, () -> "verified-fast", 40, 2000);
            assertEquals("verified-fast", result); assertTrue(disconnected.get());
        } finally { neverFinish.countDown(); workers.shutdownNow(); }
    }
    @Test public void failedAlternateDoesNotCancelAWorkingPrimary() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2); CountDownLatch release = new CountDownLatch(1);
        try {
            assertEquals("primary", new HedgedResolver<String>(workers).resolve(() -> { try { release.await(2, TimeUnit.SECONDS); } catch (InterruptedException error) { throw new IOException(error); } return "primary"; }, () -> { release.countDown(); throw new IOException("no alternate"); }, 20, 2000));
        } finally { release.countDown(); workers.shutdownNow(); }
    }
    @Test public void aPrimaryFailureImmediatelyTriesTheAlternative() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2);
        try { assertEquals("alternative", new HedgedResolver<String>(workers).resolve(() -> { throw new IOException("primary failed"); }, () -> "alternative", 5000, 6000)); }
        finally { workers.shutdownNow(); }
    }
    @Test public void anAgeRestrictionDoesNotSpendRequestsOnTheOtherRoute() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2); AtomicInteger alternate = new AtomicInteger();
        try {
            try { new HedgedResolver<String>(workers).resolve(() -> { throw AudioFailure.ageRestricted("extract"); }, () -> { alternate.incrementAndGet(); return "alternate"; }, 5000, 6000); fail(); }
            catch (AudioFailure expected) { assertTrue(AudioFailure.isAgeRestricted(expected)); }
            assertEquals(0, alternate.get());
        } finally { workers.shutdownNow(); }
    }
    @Test public void bothFailuresKeepThePrimaryDiagnostic() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2);
        try {
            try { new HedgedResolver<String>(workers).resolve(() -> { throw new AudioFailure("extract", "AUDIO_PROVIDER_BLOCKED", "Test"); }, () -> { throw new IOException("secondary"); }, 20, 2000); fail(); }
            catch (AudioFailure expected) { assertEquals("AUDIO_PROVIDER_BLOCKED", expected.code); }
        } finally { workers.shutdownNow(); }
    }
    @Test public void deadlineStopsUnboundedWaiting() throws Exception {
        ExecutorService workers = Executors.newFixedThreadPool(2); CountDownLatch release = new CountDownLatch(1);
        HedgedResolver.Attempt<String> blocked = () -> { try { release.await(3, TimeUnit.SECONDS); } catch (InterruptedException error) { throw new IOException(error); } return "too late"; };
        try {
            try { new HedgedResolver<String>(workers).resolve(blocked, blocked, 20, 100); fail(); }
            catch (AudioFailure expected) { assertEquals("AUDIO_TIMEOUT", expected.code); }
        } finally { release.countDown(); workers.shutdownNow(); }
    }
    @Test public void foregroundStillRunsIfTheBackgroundPoolIsFull() throws Exception {
        ExecutorService workers = Executors.newSingleThreadExecutor(); workers.shutdown();
        assertEquals("foreground", new HedgedResolver<String>(workers).resolve(() -> "foreground", () -> "not used", 20, 200));
    }
}
