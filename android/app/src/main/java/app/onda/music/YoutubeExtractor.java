package app.onda.music;

import org.json.JSONObject;
import com.grack.nanojson.JsonArray;
import com.grack.nanojson.JsonObject;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.search.SearchExtractor;
import org.schabi.newpipe.extractor.services.youtube.YoutubeJavaScriptPlayerManager;
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper;
import org.schabi.newpipe.extractor.services.youtube.YoutubeStreamHelper;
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
    interface Extraction { List<SongResolver.Source> run() throws IOException; }
    interface CutCheck { Boolean cutsOff(SongResolver.Source source); }
    /** Identidades que se prueban por intento. */
    static final int IDENTITIES_PER_TRY = 3;
    /**
     * Sin respuesta clara (red lenta, código raro) la comprobación se repetía en cada canción y
     * sumaba hasta su tiempo máximo al arranque de todas. Tras estas veces la identidad se da por buena.
     */
    static final int UNCLEAR_CHECKS = 2;
    /** Si YouTube cortara todas, cambiar sin parar sería justo lo que hace que bloquee la red. */
    static RequestBudget identityChanges = new RequestBudget(4, 20);
    /**
     * Medido el 19 y 20-dic-2026: YouTube asigna a algunas identidades anónimas enlaces que se cortan
     * (403 tras el principio), sea cual sea la canción. Como la identidad se guarda una hora, una mala
     * dejaba sin sonar todo lo que se tocara en esa hora. Cada identidad nueva se comprueba una vez.
     */
    static List<SongResolver.Source> withWorkingIdentity(Extraction extraction, CutCheck check) throws IOException {
        for (int attempt = 1; ; attempt++) {
            List<SongResolver.Source> sources = extraction.run();
            ExtractorDownloader.CachedVisitor identity = ExtractorDownloader.audioIdentity();
            if (identity == null || identity.proven) return sources;
            Boolean cutsOff = check.cutsOff(sources.get(0));
            if (cutsOff == null) { // sin respuesta clara no se acusa a la identidad
                if (identity.unclear.incrementAndGet() >= UNCLEAR_CHECKS) identity.proven = true;
                return sources;
            }
            if (!cutsOff) { identity.proven = true; return sources; }
            if (!identityChanges.tryTake(System.currentTimeMillis())) throw AudioFailure.http(403, "probe");
            SongResolver.diag("YouTube corta los enlaces de esta identidad: se pide otra");
            ExtractorDownloader.discard(identity);
            if (attempt >= IDENTITIES_PER_TRY) throw AudioFailure.http(403, "probe");
        }
    }
    private static List<SongResolver.Source> audioInternal(String id, String quality) throws IOException {
        return withWorkingIdentity(() -> audioOnce(id, quality), AudioHttp::cutsOff);
    }
    private static List<SongResolver.Source> audioOnce(String id, String quality) throws IOException {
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
    /**
     * Camino corto: de las 7 peticiones en fila de fetchPage() (ANDROID, VISIONOS y WEB con su
     * «visitor_id» cada uno, más «next»), solo la de VISIONOS trae enlaces directos de audio; ANDROID
     * llega sin enlaces y WEB/«next» son metadatos que la app no usa. Se pide solo esa, con las mismas
     * cabeceras y la misma identidad de visitante que usa NewPipe, y el enlace se arma igual que en
     * NewPipe (parámetro «n» y «cpn»). Medido en el PC: 0,15–0,23 s frente a 1,4 s del camino completo.
     * Si no sirve, la carrera de SongResolver sigue con el extractor completo.
     */
    static List<SongResolver.Source> quickAudio(String id) throws IOException {
        return withWorkingIdentity(() -> quickAudioOnce(id), AudioHttp::cutsOff);
    }
    private static List<SongResolver.Source> quickAudioOnce(String id) throws IOException {
        initialize();
        try {
            String cpn = YoutubeParsingHelper.generateContentPlaybackNonce();
            JsonObject response = YoutubeStreamHelper.getVisionOsPlayerResponse(NewPipe.getPreferredContentCountry(), NewPipe.getPreferredLocalization(), id, cpn);
            JsonObject status = response.getObject("playabilityStatus");
            String playability = status.getString("status", "");
            if (!"OK".equals(playability)) {
                String reason = status.getString("reason", "");
                SongResolver.diag("ruta rápida: YouTube respondió " + playability + " (" + reason + ")");
                AudioFailure failure = refusal(playability, reason);
                if ("AUDIO_PROVIDER_BLOCKED".equals(failure.code)) AudioEvents.record("refused", playability + (reason.isEmpty() ? " sin motivo" : ": " + reason));
                // Una identidad vieja puede ser la causa: que la siguiente petición pida una nueva.
                if (!AudioFailure.isAgeRestricted(failure)) ExtractorDownloader.forgetVisitors();
                throw failure;
            }
            List<SongResolver.Source> candidates = quickCandidates(id, response, cpn,
                    url -> YoutubeJavaScriptPlayerManager.getUrlWithThrottlingParameterDeobfuscated(id, url));
            if (candidates.isEmpty()) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "La ruta rápida no trajo un audio directo.");
            return candidates;
        } catch (IOException error) { throw error; }
        catch (Exception error) { throw AudioFailure.from(error, "extract"); }
    }
    /** Qué significa una respuesta distinta de OK: límite del video, rechazo de la red o ruta sin audio. */
    static AudioFailure refusal(String playability, String reason) {
        if ("LOGIN_REQUIRED".equals(playability)) {
            if (AudioFailure.isAgeCheck(reason)) return AudioFailure.ageRestricted("extract");
            if (reason == null || reason.isEmpty() || AudioFailure.isBotCheck(reason)) return AudioFailure.providerBlocked("extract");
        }
        return new AudioFailure("extract", "AUDIO_UNAVAILABLE", "La ruta rápida no ofrece audio para esta canción.");
    }
    interface UrlFixer { String fix(String url) throws Exception; }
    /** Audio directo (sin cifrado ni DRM), pista original, mp4 primero y luego mayor bitrate; hasta 4. */
    static List<SongResolver.Source> quickCandidates(String id, JsonObject response, String cpn, UrlFixer fixer) throws Exception {
        JsonObject streaming = response.getObject("streamingData");
        JsonArray formats = streaming.getArray("adaptiveFormats");
        List<JsonObject> audio = new ArrayList<>();
        for (Object item : formats) {
            if (!(item instanceof JsonObject)) continue;
            JsonObject format = (JsonObject) item;
            String mime = format.getString("mimeType", "");
            if (!mime.startsWith("audio/") || !format.has("url") || format.has("drmFamilies")) continue;
            JsonObject track = format.getObject("audioTrack");
            if (track.has("audioIsDefault") && !track.getBoolean("audioIsDefault")) continue;
            if (!SongResolver.isAudioMime(mime.split(";")[0])) continue;
            audio.add(format);
        }
        audio.sort(Comparator.comparingLong(YoutubeExtractor::quickScore).reversed());
        List<SongResolver.Source> candidates = new ArrayList<>();
        for (JsonObject format : audio) {
            String url = SongResolver.validateAudioUrl(fixer.fix(format.getString("url")) + "&cpn=" + cpn);
            candidates.add(new SongResolver.Source(id, url, format.getString("mimeType").split(";")[0].trim(), "newpipe-quick", AudioHttp.youtubeHeaders()));
            if (candidates.size() >= 4) break;
        }
        return candidates;
    }
    private static long quickScore(JsonObject format) {
        long bitrate = format.getLong("averageBitrate", format.getLong("bitrate", 0));
        return (format.getString("mimeType", "").contains("mp4") ? 10_000_000L : 0) + Math.max(0, bitrate);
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
