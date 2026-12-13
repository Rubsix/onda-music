package app.onda.music;

import org.json.JSONObject;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamExtractor;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Extractor mantenido: resuelve las firmas del player desde la IP del teléfono. */
final class YoutubeExtractor {
    private static boolean initialized;
    private YoutubeExtractor() {}
    private static synchronized void initialize() {
        if (!initialized) { NewPipe.init(new ExtractorDownloader(), new Localization("es", "CO")); initialized = true; }
    }
    static List<SongResolver.Source> audio(String id) throws IOException { return audioInternal(id, null); }
    static List<SongResolver.Source> audio(String id, String requestedQuality) throws IOException { return audioInternal(id, DownloadQuality.normalize(requestedQuality)); }
    private static List<SongResolver.Source> audioInternal(String id, String quality) throws IOException {
        initialize();
        try {
            StreamExtractor extractor = ServiceList.YouTube.getStreamExtractor("https://www.youtube.com/watch?v=" + id);
            extractor.fetchPage();
            List<AudioStream> streams = new ArrayList<>();
            for (AudioStream stream : extractor.getAudioStreams()) {
                if (!stream.isUrl() || stream.getFormat() == null || stream.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP) continue;
                String mime = stream.getFormat().getMimeType();
                if (quality != null && !DownloadQuality.supports(mime, quality)) continue;
                if (stream.getAudioTrackType() != null && stream.getAudioTrackType() != AudioTrackType.ORIGINAL) continue;
                streams.add(stream);
            }
            if (quality == null) streams.sort(Comparator.comparingLong(YoutubeExtractor::legacyScore).reversed());
            else streams.sort((a, b) -> DownloadQuality.compare(
                    a.getAverageBitrate(), a.getFormat().getMimeType(),
                    b.getAverageBitrate(), b.getFormat().getMimeType(), quality));
            List<SongResolver.Source> candidates = new ArrayList<>();
            for (AudioStream stream : streams) {
                String mime = stream.getFormat().getMimeType();
                if (!SongResolver.isAudioMime(mime)) continue;
                candidates.add(new SongResolver.Source(id, SongResolver.validateAudioUrl(stream.getContent()), mime, "newpipe", AudioHttp.youtubeHeaders()));
                if (candidates.size() >= 4) break;
            }
            if (candidates.isEmpty()) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "Esta fuente no ofrece un archivo de audio público descargable.");
            return candidates;
        } catch (Exception error) { throw AudioFailure.from(error, "extract"); }
    }
    static long score(AudioStream stream) { return legacyScore(stream); }
    private static long legacyScore(AudioStream stream) {
        String mime = stream.getFormat() == null ? "" : stream.getFormat().getMimeType();
        return (mime.contains("mp4") ? 10_000_000L : 0) + Math.max(0, stream.getAverageBitrate());
    }
    static String search(JSONObject track) throws IOException {
        initialize();
        IOException last = new AudioFailure("search", "AUDIO_NOT_FOUND", "No encontramos un audio equivalente al título y artista de esta canción.");
        for (String query : SongResolver.searchQueries(track)) {
            try {
                SearchExtractor extractor = ServiceList.YouTube.getSearchExtractor((query + " audio").trim());
                extractor.fetchPage();
                List<InfoItem> entries = extractor.getInitialPage().getItems();
                String best = ""; double bestScore = 0;
                for (InfoItem entry : entries) {
                    if (!(entry instanceof StreamInfoItem)) continue;
                    StreamInfoItem video = (StreamInfoItem) entry;
                    String id = videoId(video.getUrl());
                    if (id.isEmpty()) continue;
                    double points = SongScorer.score(track.optString("title"), SongResolver.artist(track), track.optLong("durationMs"),
                            video.getName(), video.getUploaderName(), video.getDuration() * 1000,
                            false, SongResolver.album(track), "");
                    if (points > bestScore) { bestScore = points; best = id; }
                }
                if (!best.isEmpty() && SongScorer.accepts(bestScore)) return best;
            } catch (Exception error) { last = AudioFailure.from(error, "search"); }
        }
        throw last;
    }
    static String videoId(String raw) {
        try {
            URI uri = new URI(raw);
            String query = uri.getRawQuery();
            if (query != null) for (String parameter : query.split("&")) if (parameter.matches("v=[A-Za-z0-9_-]{11}")) return parameter.substring(2);
        } catch (Exception ignored) { /* URL inválida */ }
        return "";
    }
}
