package app.onda.music;

import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.TransferListener;
import com.getcapacitor.JSObject;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Timings de reproducción Media3; nunca guarda ni expone URLs firmadas. */
@UnstableApi
final class PlaybackMetrics implements TransferListener {
    private final Clock clock;
    private String key = "";
    private String activeRequestKey = "";
    /** Con caché, la capa HTTP ve la clave de caché en vez de la del pedido: se acepta como alias. */
    private String activeCacheKey = "";
    private String resolutionPath = "", searchPath = "", failedResolutionPath = "", failedErrorCode = "";
    private Map<String, Long> resolutionTiming = Collections.emptyMap(), failedResolutionTiming = Collections.emptyMap();
    private long failedResolutionMs = -1;
    private long commandedAt, generation;
    private long preloadLeadMs = -1;
    private long resolutionMs = -1, bufferingMs = -1, rebufferingMs = -1, rebufferReadyMs = -1;
    private long httpOpenStartedMs = -1, mediaOpenMs = -1, firstByteMs = -1, readyMs = -1, playingMs = -1;
    private boolean cacheHit, warmupJoin, preloadedBeforePlayback;
    private long bytes, lastDataAt;
    private long networkTransfers;
    private int sourceRetries;
    private long failedOpenMs = -1;
    /** Hitos del arranque (ms desde el toque): dónde se va el tiempo entre el enlace y el sonido. */
    private final Map<String, Long> timeline = new LinkedHashMap<>();

    interface Clock { long elapsedRealtime(); }
    private static final class SystemClockClock implements Clock {
        @Override public long elapsedRealtime() { return android.os.SystemClock.elapsedRealtime(); }
    }

    static final class Snapshot {
        final boolean hasTrack, lastPlaybackMatchesCurrent, cacheHit, warmupJoin, preloadedBeforePlayback;
        final Long preloadLeadMs;
        final String startupTrackKey, currentTrackKey, resolutionPath, searchPath;
        final Long startupMs, resolutionMs, bufferingMs, bufferingToReadyMs, rebufferingMs, rebufferToReadyMs;
        final Long httpOpenStartedMs, mediaOpenMs, httpOpenLatencyMs, firstByteMs, firstByteAfterOpenMs, readyMs, readyToPlayingMs, playingMs;
        final Map<String, Long> resolution;
        final int sourceRetries;
        final Long failedOpenMs, failedResolutionMs;
        final String failedResolutionPath, failedErrorCode;
        final Map<String, Long> failedResolution;
        final long networkTransfers, bytesReceived, sinceLastDataMs;
        Map<String, Long> timeline = Collections.emptyMap();

        Snapshot(boolean hasTrack, String startupTrackKey, String currentTrackKey, boolean lastPlaybackMatchesCurrent,
                boolean cacheHit, boolean warmupJoin, boolean preloadedBeforePlayback, Long preloadLeadMs, Long startupMs, Long resolutionMs, String resolutionPath, String searchPath, Map<String, Long> resolution,
                Long bufferingMs, Long bufferingToReadyMs, Long rebufferingMs, Long rebufferToReadyMs,
                Long httpOpenStartedMs, Long mediaOpenMs, Long httpOpenLatencyMs, Long firstByteMs, Long firstByteAfterOpenMs,
                Long readyMs, Long readyToPlayingMs, Long playingMs, int sourceRetries, Long failedOpenMs,
                Long failedResolutionMs, String failedResolutionPath, Map<String, Long> failedResolution, String failedErrorCode,
                long networkTransfers, long bytesReceived, long sinceLastDataMs) {
            this.hasTrack = hasTrack; this.startupTrackKey = startupTrackKey; this.currentTrackKey = currentTrackKey;
            this.lastPlaybackMatchesCurrent = lastPlaybackMatchesCurrent; this.cacheHit = cacheHit; this.warmupJoin = warmupJoin;
            this.preloadedBeforePlayback = preloadedBeforePlayback; this.preloadLeadMs = preloadLeadMs;
            this.startupMs = startupMs; this.resolutionMs = resolutionMs; this.resolutionPath = resolutionPath; this.searchPath = searchPath;
            this.resolution = resolution; this.bufferingMs = bufferingMs; this.bufferingToReadyMs = bufferingToReadyMs;
            this.rebufferingMs = rebufferingMs; this.rebufferToReadyMs = rebufferToReadyMs;
            this.httpOpenStartedMs = httpOpenStartedMs; this.mediaOpenMs = mediaOpenMs; this.httpOpenLatencyMs = httpOpenLatencyMs;
            this.firstByteMs = firstByteMs; this.firstByteAfterOpenMs = firstByteAfterOpenMs; this.readyMs = readyMs;
            this.readyToPlayingMs = readyToPlayingMs; this.playingMs = playingMs; this.sourceRetries = sourceRetries;
            this.failedOpenMs = failedOpenMs; this.failedResolutionMs = failedResolutionMs;
            this.failedResolutionPath = failedResolutionPath; this.failedResolution = failedResolution;
            this.failedErrorCode = failedErrorCode;
            this.networkTransfers = networkTransfers;
            this.bytesReceived = bytesReceived; this.sinceLastDataMs = sinceLastDataMs;
        }

        JSObject toJsObject() {
            return new JSObject()
                    .put("hasTrack", hasTrack)
                    .put("startupTrackKey", jsonString(startupTrackKey))
                    .put("currentTrackKey", jsonString(currentTrackKey))
                    .put("lastPlaybackMatchesCurrent", lastPlaybackMatchesCurrent)
                    .put("cacheHit", cacheHit)
                    .put("warmupJoin", warmupJoin)
                    .put("preloadedBeforePlayback", preloadedBeforePlayback)
                    .put("preloadLeadMs", jsonValue(preloadLeadMs))
                    .put("startupMs", jsonValue(startupMs))
                    .put("resolutionMs", jsonValue(resolutionMs))
                    .put("resolutionPath", jsonString(resolutionPath))
                    .put("searchPath", jsonString(searchPath))
                    .put("resolution", new org.json.JSONObject(resolution))
                    .put("bufferingMs", jsonValue(bufferingMs))
                    .put("bufferingToReadyMs", jsonValue(bufferingToReadyMs))
                    .put("rebufferingMs", jsonValue(rebufferingMs))
                    .put("rebufferToReadyMs", jsonValue(rebufferToReadyMs))
                    .put("httpOpenStartedMs", jsonValue(httpOpenStartedMs))
                    .put("mediaOpenMs", jsonValue(mediaOpenMs))
                    .put("httpOpenLatencyMs", jsonValue(httpOpenLatencyMs))
                    .put("firstByteMs", jsonValue(firstByteMs))
                    .put("firstByteAfterOpenMs", jsonValue(firstByteAfterOpenMs))
                    .put("readyMs", jsonValue(readyMs))
                    .put("readyToPlayingMs", jsonValue(readyToPlayingMs))
                    .put("playingMs", jsonValue(playingMs))
                    .put("sourceRetries", sourceRetries)
                    .put("failedOpenMs", jsonValue(failedOpenMs))
                    .put("failedResolutionMs", jsonValue(failedResolutionMs))
                    .put("failedResolutionPath", jsonString(failedResolutionPath))
                    .put("failedResolution", new org.json.JSONObject(failedResolution))
                    .put("failedErrorCode", jsonString(failedErrorCode))
                    .put("networkTransfers", networkTransfers)
                    .put("bytesReceived", bytesReceived)
                    .put("sinceLastDataMs", sinceLastDataMs)
                    .put("timeline", new org.json.JSONObject(timeline));
        }

        private static Object jsonValue(Long value) { return value == null ? org.json.JSONObject.NULL : value; }
        private static Object jsonString(String value) { return value == null ? org.json.JSONObject.NULL : value; }
    }

    PlaybackMetrics() { this(new SystemClockClock()); }
    PlaybackMetrics(Clock clock) { this.clock = clock; }

    synchronized void begin(String currentKey) {
        key = currentKey == null ? "" : currentKey;
        activeRequestKey = "onda-playback-" + (++generation); activeCacheKey = "";
        commandedAt = clock.elapsedRealtime();
        preloadLeadMs = -1; preloadedBeforePlayback = false;
        resolutionPath = ""; searchPath = ""; failedResolutionPath = ""; failedErrorCode = "";
        resolutionTiming = Collections.emptyMap(); failedResolutionTiming = Collections.emptyMap(); failedResolutionMs = -1;
        resolutionMs = bufferingMs = rebufferingMs = rebufferReadyMs = -1;
        httpOpenStartedMs = mediaOpenMs = firstByteMs = readyMs = playingMs = -1;
        cacheHit = false; warmupJoin = false;
        bytes = lastDataAt = networkTransfers = 0;
        sourceRetries = 0; failedOpenMs = -1;
        timeline.clear();
    }

    /** Anota la primera vez que ocurre un hito del pedido en curso (los de pedidos viejos se ignoran). */
    synchronized void mark(String requestKey, String event) {
        if (event == null || !isActiveRequest(requestKey) || timeline.containsKey(event) || timeline.size() >= 24) return;
        timeline.put(event, elapsedSinceCommand());
    }

    synchronized boolean beginIfDifferent(String currentKey) {
        String nextKey = currentKey == null ? "" : currentKey;
        if (key.equals(nextKey)) return false;
        begin(nextKey);
        return true;
    }

    /** Rebase an already-ready crossfade preload to the point at which it becomes audible. */
    synchronized void promote(String currentKey) {
        if (key.isEmpty() || !key.equals(currentKey) || preloadedBeforePlayback) return;
        preloadLeadMs = elapsedSinceCommand();
        preloadedBeforePlayback = true;
        commandedAt = clock.elapsedRealtime();
        // The incoming player is READY before the fade starts; these values describe the audible hand-off.
        bufferingMs = 0; readyMs = 0; playingMs = -1;
        rebufferingMs = rebufferReadyMs = -1;
        // HTTP work already completed belongs to preloading, not to time since the crossfade became audible.
        httpOpenStartedMs = mediaOpenMs = firstByteMs = -1;
        timeline.clear();
    }

    synchronized void aliasRequest(String cacheKey) { activeCacheKey = cacheKey == null ? "" : cacheKey; }
    synchronized String requestKey(String currentKey) {
        return !key.isEmpty() && key.equals(currentKey) ? activeRequestKey : null;
    }

    /** Starts a fresh transfer attempt without losing the command-to-playing clock. */
    synchronized void retry(String currentKey) { retry(currentKey, ""); }
    synchronized void retry(String currentKey, String errorCode) {
        if (key.isEmpty() || !key.equals(currentKey)) return;
        if (httpOpenStartedMs >= 0) {
            long openEnd = mediaOpenMs >= 0 ? mediaOpenMs : elapsedSinceCommand();
            long failedAttempt = Math.max(0, openEnd - httpOpenStartedMs);
            failedOpenMs = failedOpenMs < 0 ? failedAttempt : failedOpenMs + failedAttempt;
        }
        if (resolutionMs >= 0 || !resolutionPath.isEmpty()) {
            failedResolutionMs = resolutionMs; failedResolutionPath = resolutionPath;
            failedResolutionTiming = resolutionTiming;
        }
        sourceRetries++;
        failedErrorCode = errorCode == null ? "" : errorCode;
        if (!timeline.containsKey("retry") && timeline.size() < 24) timeline.put("retry", elapsedSinceCommand());
        activeRequestKey = "onda-playback-" + (++generation); activeCacheKey = "";
        resolutionPath = ""; searchPath = ""; resolutionTiming = Collections.emptyMap();
        resolutionMs = -1; cacheHit = false; warmupJoin = false;
        httpOpenStartedMs = mediaOpenMs = firstByteMs = -1;
    }

    synchronized void resolved(String currentKey, String requestKey, long durationMs, String path, String usedSearchPath,
            Map<String, Long> timing, boolean hit) {
        resolved(currentKey, requestKey, durationMs, path, usedSearchPath, timing, hit, false);
    }
    synchronized void resolved(String currentKey, String requestKey, long durationMs, String path, String usedSearchPath,
            Map<String, Long> timing, boolean hit, boolean joinedWarmup) {
        if (!isCurrentRequest(currentKey, requestKey)) return;
        resolutionMs = Math.max(0, durationMs);
        resolutionPath = path == null ? "" : path;
        searchPath = usedSearchPath == null ? "" : usedSearchPath;
        resolutionTiming = timing == null ? Collections.emptyMap() : Collections.unmodifiableMap(new LinkedHashMap<>(timing));
        cacheHit = hit; warmupJoin = joinedWarmup;
    }

    synchronized void resolutionFailed(String currentKey, String requestKey, long durationMs) {
        if (!isCurrentRequest(currentKey, requestKey)) return;
        resolutionMs = Math.max(0, durationMs);
        resolutionPath = "failed";
        searchPath = "";
        resolutionTiming = Collections.emptyMap();
        cacheHit = false; warmupJoin = false;
    }

    synchronized void buffering(String currentKey) {
        if (!key.equals(currentKey)) return;
        long elapsed = elapsedSinceCommand();
        if (readyMs < 0) {
            if (bufferingMs < 0) bufferingMs = elapsed;
        } else if (rebufferingMs < 0) {
            rebufferingMs = elapsed;
        }
    }

    synchronized void ready(String currentKey, boolean played) {
        if (!key.equals(currentKey)) return;
        long elapsed = elapsedSinceCommand();
        if (readyMs < 0) readyMs = elapsed;
        else if (rebufferingMs >= 0 && rebufferReadyMs < 0) rebufferReadyMs = elapsed;
        if (played && playingMs < 0) playingMs = elapsed;
    }

    synchronized void playing(String currentKey) {
        if (key.equals(currentKey) && playingMs < 0) playingMs = elapsedSinceCommand();
    }

    @Override public void onTransferInitializing(DataSource source, DataSpec dataSpec, boolean isNetwork) {
        transferInitializing(dataSpec == null ? null : dataSpec.key, isNetwork);
    }
    synchronized void transferInitializing(String requestKey, boolean isNetwork) {
        if (isNetwork && isActiveRequest(requestKey) && httpOpenStartedMs < 0) httpOpenStartedMs = elapsedSinceCommand();
    }

    @Override public void onTransferStart(DataSource source, DataSpec dataSpec, boolean isNetwork) {
        transferStarted(dataSpec == null ? null : dataSpec.key, isNetwork);
    }
    synchronized void transferStarted(String requestKey, boolean isNetwork) {
        if (!isNetwork || !isActiveRequest(requestKey)) return;
        networkTransfers++;
        if (mediaOpenMs < 0) mediaOpenMs = elapsedSinceCommand();
    }

    @Override public void onBytesTransferred(DataSource source, DataSpec dataSpec, boolean isNetwork, int count) {
        bytesTransferred(dataSpec == null ? null : dataSpec.key, isNetwork, count);
    }
    synchronized void bytesTransferred(String requestKey, boolean isNetwork, int count) {
        if (!isNetwork || count <= 0 || !isActiveRequest(requestKey)) return;
        if (firstByteMs < 0) firstByteMs = elapsedSinceCommand();
        lastDataAt = clock.elapsedRealtime();
        bytes += count;
    }

    @Override public void onTransferEnd(DataSource source, DataSpec dataSpec, boolean isNetwork) {}

    synchronized Snapshot snapshotData() { return snapshotData(key); }
    synchronized Snapshot snapshotData(String currentTrackKey) {
        String current = currentTrackKey == null ? "" : currentTrackKey;
        Long sinceLastDataMs = lastDataAt == 0 ? 0L : Math.max(0, clock.elapsedRealtime() - lastDataAt);
        Long buffering = nullable(bufferingMs), ready = nullable(readyMs), playing = nullable(playingMs);
        Long rebuffering = nullable(rebufferingMs), rebufferReady = nullable(rebufferReadyMs);
        return withTimeline(new Snapshot(!key.isEmpty(), key.isEmpty() ? null : key, current.isEmpty() ? null : current,
                !key.isEmpty() && key.equals(current), cacheHit, warmupJoin, preloadedBeforePlayback, nullable(preloadLeadMs),
                nullable(playingMs), nullable(resolutionMs),
                resolutionPath.isEmpty() ? null : resolutionPath, searchPath.isEmpty() ? null : searchPath,
                Collections.unmodifiableMap(new LinkedHashMap<>(resolutionTiming)), buffering, difference(buffering, ready),
                rebuffering, difference(rebuffering, rebufferReady), nullable(httpOpenStartedMs), nullable(mediaOpenMs),
                difference(nullable(httpOpenStartedMs), nullable(mediaOpenMs)), nullable(firstByteMs),
                difference(nullable(mediaOpenMs), nullable(firstByteMs)), ready, difference(ready, playing), playing,
                sourceRetries, nullable(failedOpenMs), nullable(failedResolutionMs),
                failedResolutionPath.isEmpty() ? null : failedResolutionPath,
                Collections.unmodifiableMap(new LinkedHashMap<>(failedResolutionTiming)), failedErrorCode, networkTransfers, bytes, sinceLastDataMs));
    }
    private Snapshot withTimeline(Snapshot snapshot) {
        snapshot.timeline = Collections.unmodifiableMap(new LinkedHashMap<>(timeline));
        return snapshot;
    }

    JSObject snapshot() { return snapshotData().toJsObject(); }
    JSObject snapshot(String currentTrackKey) { return snapshotData(currentTrackKey).toJsObject(); }

    private boolean isCurrentRequest(String currentKey, String requestKey) {
        return key.equals(currentKey) && isActiveRequest(requestKey);
    }
    private boolean isActiveRequest(String requestKey) {
        return requestKey != null && !requestKey.isEmpty() && (activeRequestKey.equals(requestKey) || activeCacheKey.equals(requestKey));
    }
    private static Long difference(Long start, Long end) { return start == null || end == null || end < start ? null : end - start; }
    private Long nullable(long value) { return value < 0 ? null : value; }
    private long elapsedSinceCommand() { return Math.max(0, clock.elapsedRealtime() - commandedAt); }
}
