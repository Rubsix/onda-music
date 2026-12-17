package app.onda.music;

import androidx.media3.common.util.UnstableApi;
import org.junit.Test;
import java.util.Collections;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

@UnstableApi
public class PlaybackMetricsTest {
    private static final class FakeClock implements PlaybackMetrics.Clock {
        long now;
        @Override public long elapsedRealtime() { return now; }
    }

    @Test public void recordsMatchingResolutionHttpBufferingReadyAndPlayingStages() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        clock.now = 1_000;
        metrics.begin("yt:track");
        String requestKey = metrics.requestKey("yt:track");
        clock.now = 1_035;
        metrics.resolved("yt:track", requestKey, 20, "maintained", "innertube-search", Collections.singletonMap("sourceMs", 18L), true);
        clock.now = 1_080;
        metrics.buffering("yt:track");
        clock.now = 1_085;
        metrics.transferInitializing(requestKey, true);
        clock.now = 1_090;
        metrics.transferStarted(requestKey, true);
        clock.now = 1_125;
        metrics.bytesTransferred(requestKey, true, 512);
        clock.now = 1_210;
        metrics.ready("yt:track", false);
        metrics.playing("yt:track");

        PlaybackMetrics.Snapshot snapshot = metrics.snapshotData("yt:track");
        assertEquals(Long.valueOf(20), snapshot.resolutionMs);
        assertEquals("maintained", snapshot.resolutionPath);
        assertEquals("innertube-search", snapshot.searchPath);
        assertEquals("yt:track", snapshot.startupTrackKey);
        assertEquals("yt:track", snapshot.currentTrackKey);
        assertTrue(snapshot.lastPlaybackMatchesCurrent);
        assertTrue(snapshot.cacheHit);
        assertEquals(Long.valueOf(80), snapshot.bufferingMs);
        assertEquals(Long.valueOf(130), snapshot.bufferingToReadyMs);
        assertEquals(Long.valueOf(0), snapshot.readyToPlayingMs);
        assertEquals(Long.valueOf(85), snapshot.httpOpenStartedMs);
        assertEquals(Long.valueOf(90), snapshot.mediaOpenMs);
        assertEquals(Long.valueOf(5), snapshot.httpOpenLatencyMs);
        assertEquals(Long.valueOf(125), snapshot.firstByteMs);
        assertEquals(Long.valueOf(35), snapshot.firstByteAfterOpenMs);
        assertEquals(Long.valueOf(210), snapshot.readyMs);
        assertEquals(Long.valueOf(210), snapshot.playingMs);
        assertEquals(1L, snapshot.networkTransfers);
        assertEquals(512L, snapshot.bytesReceived);
        assertEquals(85L, snapshot.sinceLastDataMs);
        assertTrue(snapshot.resolution.containsKey("sourceMs"));
        assertFalse(metrics.snapshotData("yt:different").lastPlaybackMatchesCurrent);

        clock.now = 1_300;
        metrics.buffering("yt:track");
        clock.now = 1_350;
        metrics.ready("yt:track", false);
        PlaybackMetrics.Snapshot afterRebuffer = metrics.snapshotData("yt:track");
        assertEquals(Long.valueOf(300), afterRebuffer.rebufferingMs);
        assertEquals(Long.valueOf(50), afterRebuffer.rebufferToReadyMs);
    }

    @Test public void secondaryTransitionDoesNotResetItsPreparedRequestKey() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        metrics.begin("track-incoming");
        String requestKey = metrics.requestKey("track-incoming");
        clock.now = 25;

        assertFalse(metrics.beginIfDifferent("track-incoming"));
        assertEquals(requestKey, metrics.requestKey("track-incoming"));
        assertTrue(metrics.beginIfDifferent("track-next"));
        assertFalse(requestKey.equals(metrics.requestKey("track-next")));
    }

    @Test public void bufferingIncludesTimeSpentResolvingBeforeMedia3OpensTheStream() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        metrics.begin("yt:slow-resolution");
        String requestKey = metrics.requestKey("yt:slow-resolution");
        clock.now = 4_800;
        metrics.buffering("yt:slow-resolution");
        metrics.resolved("yt:slow-resolution", requestKey, 4_700, "parallel-fast", "track-provided", Collections.emptyMap(), false);
        clock.now = 5_100;
        metrics.transferInitializing(requestKey, true);
        PlaybackMetrics.Snapshot snapshot = metrics.snapshotData("yt:slow-resolution");

        assertEquals(Long.valueOf(4_800), snapshot.bufferingMs);
        assertEquals(Long.valueOf(4_700), snapshot.resolutionMs);
        assertEquals(Long.valueOf(5_100), snapshot.httpOpenStartedMs);
    }

    @Test public void recordsWarmupJoinSeparatelyFromCompletedCacheHit() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        metrics.begin("track-warmup");
        String requestKey = metrics.requestKey("track-warmup");
        metrics.resolved("track-warmup", requestKey, 15, "maintained-probed", "newpipe-search", Collections.emptyMap(), false, true);

        PlaybackMetrics.Snapshot snapshot = metrics.snapshotData("track-warmup");
        assertFalse(snapshot.cacheHit);
        assertTrue(snapshot.warmupJoin);
    }

    @Test public void promotingReadyCrossfadePreloadRebasesTheAudibleStartupClock() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        clock.now = 1_000;
        metrics.begin("track-incoming");
        String requestKey = metrics.requestKey("track-incoming");
        clock.now = 1_100;
        metrics.resolved("track-incoming", requestKey, 80, "maintained-probed", "track-provided",
                Collections.singletonMap("verifyMs", 70L), false);
        metrics.buffering("track-incoming");
        clock.now = 1_200;
        metrics.transferInitializing(requestKey, true);
        clock.now = 1_210;
        metrics.transferStarted(requestKey, true);
        clock.now = 1_220;
        metrics.bytesTransferred(requestKey, true, 64);
        clock.now = 1_300;
        metrics.ready("track-incoming", false);

        clock.now = 2_000;
        metrics.promote("track-incoming");
        clock.now = 2_025;
        metrics.playing("track-incoming");
        clock.now = 2_030;
        metrics.transferInitializing(requestKey, true);
        clock.now = 2_035;
        metrics.transferStarted(requestKey, true);
        clock.now = 2_040;
        metrics.bytesTransferred(requestKey, true, 128);

        PlaybackMetrics.Snapshot snapshot = metrics.snapshotData("track-incoming");
        assertTrue(snapshot.preloadedBeforePlayback);
        assertEquals(Long.valueOf(1_000), snapshot.preloadLeadMs);
        assertEquals(Long.valueOf(80), snapshot.resolutionMs);
        assertEquals("maintained-probed", snapshot.resolutionPath);
        assertEquals(Long.valueOf(0), snapshot.bufferingMs);
        assertEquals(Long.valueOf(0), snapshot.readyMs);
        assertEquals(Long.valueOf(25), snapshot.startupMs);
        assertEquals(Long.valueOf(25), snapshot.readyToPlayingMs);
        assertEquals(Long.valueOf(30), snapshot.httpOpenStartedMs);
        assertEquals(Long.valueOf(35), snapshot.mediaOpenMs);
        assertEquals(Long.valueOf(40), snapshot.firstByteMs);
        assertEquals(2L, snapshot.networkTransfers);
        assertEquals(192L, snapshot.bytesReceived);
    }

    @Test public void retryKeepsEndToEndStartupAndSeparatesFailedHttpOpenFromFallback() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        metrics.begin("track-retry");
        String firstRequest = metrics.requestKey("track-retry");
        clock.now = 40;
        metrics.resolved("track-retry", firstRequest, 35, "parallel-fast-probed", "track-provided",
                Collections.singletonMap("verifyMs", 20L), false);
        clock.now = 60;
        metrics.transferInitializing(firstRequest, true);
        clock.now = 130;
        metrics.retry("track-retry", "AUDIO_HTTP_403");
        String fallbackRequest = metrics.requestKey("track-retry");
        assertFalse(firstRequest.equals(fallbackRequest));

        // Late callbacks from the first player source must not leak into the fallback measurements.
        metrics.transferStarted(firstRequest, true);
        metrics.bytesTransferred(firstRequest, true, 4096);
        clock.now = 180;
        metrics.resolved("track-retry", fallbackRequest, 45, "maintained-verified", "newpipe-search", Collections.emptyMap(), false);
        clock.now = 190;
        metrics.transferInitializing(fallbackRequest, true);
        clock.now = 205;
        metrics.transferStarted(fallbackRequest, true);
        clock.now = 220;
        metrics.bytesTransferred(fallbackRequest, true, 256);
        clock.now = 250;
        metrics.ready("track-retry", true);

        PlaybackMetrics.Snapshot snapshot = metrics.snapshotData("track-retry");
        assertEquals(1, snapshot.sourceRetries);
        assertEquals(Long.valueOf(70), snapshot.failedOpenMs);
        assertEquals(Long.valueOf(35), snapshot.failedResolutionMs);
        assertEquals("parallel-fast-probed", snapshot.failedResolutionPath);
        assertEquals("AUDIO_HTTP_403", snapshot.failedErrorCode);
        assertEquals(Long.valueOf(20), snapshot.failedResolution.get("verifyMs"));
        assertEquals(Long.valueOf(190), snapshot.httpOpenStartedMs);
        assertEquals(Long.valueOf(205), snapshot.mediaOpenMs);
        assertEquals(Long.valueOf(15), snapshot.httpOpenLatencyMs);
        assertEquals(Long.valueOf(250), snapshot.startupMs);
        assertEquals(1L, snapshot.networkTransfers);
        assertEquals(256L, snapshot.bytesReceived);
        assertEquals("maintained-verified", snapshot.resolutionPath);
    }

    @Test public void ignoresLateTransfersFromAnOlderPlaybackAttemptEvenForTheSameSong() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        clock.now = 1_000;
        metrics.begin("track-a");
        String oldRequest = metrics.requestKey("track-a");
        clock.now = 2_000;
        metrics.begin("track-a");
        String currentRequest = metrics.requestKey("track-a");
        assertFalse(oldRequest.equals(currentRequest));

        metrics.resolved("track-a", oldRequest, 99, "wrong-attempt", "old-search", Collections.emptyMap(), true);
        metrics.transferInitializing(oldRequest, true);
        metrics.transferStarted(oldRequest, true);
        metrics.bytesTransferred(oldRequest, true, 512);
        PlaybackMetrics.Snapshot first = metrics.snapshotData("track-b");
        assertFalse(first.lastPlaybackMatchesCurrent);
        assertEquals("track-a", first.startupTrackKey);
        assertEquals("track-b", first.currentTrackKey);
        assertNull(first.startupMs);
        assertNull(first.resolutionMs);
        assertEquals(0L, first.networkTransfers);
        assertEquals(0L, first.bytesReceived);
        assertNull(first.httpOpenStartedMs);
        assertNull(first.firstByteMs);

        clock.now = 2_100;
        metrics.transferInitializing(currentRequest, false);
        metrics.transferStarted(currentRequest, false);
        metrics.bytesTransferred(currentRequest, false, 512);
        PlaybackMetrics.Snapshot second = metrics.snapshotData("track-a");
        assertTrue(second.hasTrack);
        assertTrue(second.lastPlaybackMatchesCurrent);
        assertEquals(0L, second.networkTransfers);
        assertEquals(0L, second.bytesReceived);
        assertNull(second.playingMs);

        metrics.transferStarted(currentRequest, true);
        metrics.bytesTransferred(currentRequest, true, 128);
        PlaybackMetrics.Snapshot third = metrics.snapshotData("track-a");
        assertEquals(1L, third.networkTransfers);
        assertEquals(128L, third.bytesReceived);
    }

    @Test public void theStartupTimelineKeepsTheFirstTimeOfEachStepOfTheCurrentRequest() {
        FakeClock clock = new FakeClock();
        PlaybackMetrics metrics = new PlaybackMetrics(clock);
        clock.now = 5_000;
        metrics.begin("yt:a");
        String requestKey = metrics.requestKey("yt:a");
        clock.now = 5_010; metrics.mark(requestKey, "resolverStart");
        clock.now = 5_200; metrics.mark(requestKey, "resolverEnd");
        clock.now = 5_700; metrics.mark(requestKey, "firstReadCall");
        clock.now = 5_900; metrics.mark(requestKey, "firstReadCall");
        metrics.mark("onda-playback-viejo", "openEnd");
        metrics.mark(null, "openEnd");
        java.util.Map<String, Long> timeline = metrics.snapshotData("yt:a").timeline;
        assertEquals(Long.valueOf(10), timeline.get("resolverStart"));
        assertEquals(Long.valueOf(200), timeline.get("resolverEnd"));
        assertEquals("la primera vez cuenta", Long.valueOf(700), timeline.get("firstReadCall"));
        assertFalse("hitos de otros pedidos no se mezclan", timeline.containsKey("openEnd"));
        metrics.begin("yt:b");
        assertTrue("cada canción empieza su propia línea de tiempo", metrics.snapshotData("yt:b").timeline.isEmpty());
    }
}
