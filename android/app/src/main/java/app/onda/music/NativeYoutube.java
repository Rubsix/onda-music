package app.onda.music;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** HTTP nativo desde la IP del teléfono: evita CORS y URLs firmadas para la IP de Vercel. */
final class NativeYoutube {
    // Identificador público de cliente Innertube, ya utilizado por el motor web del proyecto.
    private static final String API_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";
    private static final String WEB_UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    private static JSONObject request(String endpoint, String clientName, int clientId, String version, String ua, JSONObject parameters) throws IOException {
        HttpURLConnection connection = null;
        AudioRequestScope scope = null;
        try {
            JSONObject client = new JSONObject().put("clientName", clientName).put("clientVersion", version).put("hl", "es").put("gl", "CO").put("userAgent", ua);
            if (clientName.equals("VISIONOS")) client.put("deviceMake", "Apple").put("deviceModel", "RealityDevice17,1").put("osName", "visionOS").put("osVersion", "26.5.23O471");
            if (clientName.equals("ANDROID")) client.put("androidSdkVersion", 30).put("osName", "Android").put("osVersion", "11");
            JSONObject body = new JSONObject(parameters.toString()).put("context", new JSONObject().put("client", client));
            connection = (HttpURLConnection) new URL("https://www.youtube.com/youtubei/v1/" + endpoint + "?key=" + API_KEY + "&prettyPrint=false").openConnection();
            scope = AudioRequestScope.register(connection);
            connection.setConnectTimeout(5000); connection.setReadTimeout(8000); connection.setRequestMethod("POST"); connection.setDoOutput(true);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Content-Type", "application/json"); connection.setRequestProperty("User-Agent", ua);
            connection.setRequestProperty("X-YouTube-Client-Name", String.valueOf(clientId)); connection.setRequestProperty("X-YouTube-Client-Version", version);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8); connection.setFixedLengthStreamingMode(bytes.length);
            try (java.io.OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            if (connection.getResponseCode() != 200) throw new IOException("YouTube no respondió.");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream data = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) {
                    if (data.size() + count > 3 * 1024 * 1024) throw new IOException("Respuesta de música demasiado grande.");
                    data.write(buffer, 0, count);
                }
                return new JSONObject(data.toString(StandardCharsets.UTF_8.name()));
            }
        } catch (IOException error) { throw error; }
        catch (Exception error) { throw new IOException("No se pudo resolver el audio desde el teléfono."); }
        finally { if (connection != null) { connection.disconnect(); AudioRequestScope.release(scope, connection); } }
    }
    /** Hilos para pedir a los clientes a la vez (cada uno es casi todo espera de red). */
    private static final java.util.concurrent.ExecutorService clientPool = java.util.concurrent.Executors.newCachedThreadPool(task -> {
        Thread thread = new Thread(task, "onda-yt-client"); thread.setDaemon(true); return thread;
    });
    private static final String VISION_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
    /** Mismos clientes de siempre; el orden solo decide qué error se informa si fallan todos. */
    static final String[][] FAST_CLIENTS = {
        { "VISIONOS", "101", "1.02", VISION_UA },
        { "ANDROID", "3", "21.26.364", "com.google.android.youtube/21.26.364 (Linux; U; Android 11) gzip" },
        { "TVHTML5", "7", "7.20260707.07.00", "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown" },
    };

    /**
     * Fast direct-player extraction only; SongResolver validates its candidate before caching or playback.
     *
     * Los clientes se piden A LA VEZ y gana el primero que entrega un enlace directo. Antes iban en
     * fila y el primero (ANDROID) responde «OK» pero sin ningún enlace usable (~0,5 s perdidos), el
     * segundo (TV) pide iniciar sesión, y solo el tercero servía: la primera canción esperaba de más.
     */
    static SongResolver.Source fastAudio(String videoId) throws IOException {
        java.util.concurrent.ExecutorCompletionService<SongResolver.Source> race = new java.util.concurrent.ExecutorCompletionService<>(clientPool);
        List<java.util.concurrent.Future<SongResolver.Source>> attempts = new ArrayList<>();
        IOException failure = new AudioFailure("extract", "AUDIO_NO_STREAM", "No hay audio directo disponible desde el teléfono.");
        try {
            for (String[] client : FAST_CLIENTS) attempts.add(race.submit(() -> fastAudioFrom(videoId, client)));
            for (int i = 0; i < attempts.size(); i++) {
                java.util.concurrent.Future<SongResolver.Source> done = race.poll(14, java.util.concurrent.TimeUnit.SECONDS);
                if (done == null) break;
                try { return done.get(); }
                catch (java.util.concurrent.ExecutionException error) {
                    Throwable cause = error.getCause();
                    failure = cause instanceof IOException ? (IOException) cause : AudioFailure.from(cause, "extract");
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("Búsqueda de audio cancelada.");
        } catch (java.util.concurrent.RejectedExecutionException rejected) {
            throw new IOException("No se pudo pedir el audio ahora.");
        } finally {
            for (java.util.concurrent.Future<SongResolver.Source> attempt : attempts) attempt.cancel(true);
        }
        throw failure;
    }

    private static SongResolver.Source fastAudioFrom(String videoId, String[] client) throws Exception {
        long started = System.nanoTime();
        JSONObject response = request("player", client[0], Integer.parseInt(client[1]), client[2], client[3],
                new JSONObject().put("videoId", videoId).put("contentCheckOk", true).put("racyCheckOk", true));
        JSONObject status = response.optJSONObject("playabilityStatus");
        if (status == null || !"OK".equals(status.optString("status")))
            throw new AudioFailure("extract", "AUDIO_UNAVAILABLE", "La alternativa no ofrece audio público para esta canción.");
        JSONObject streaming = response.optJSONObject("streamingData");
        JSONArray formats = streaming == null ? null : streaming.optJSONArray("adaptiveFormats");
        List<JSONObject> candidates = new ArrayList<>();
        if (formats != null) for (int i = 0; i < formats.length(); i++) {
            JSONObject format = formats.optJSONObject(i);
            if (format != null && format.optString("mimeType").startsWith("audio/") && !format.has("drmFamilies")) candidates.add(format);
        }
        candidates.sort(Comparator.comparingLong(NativeYoutube::formatScore).reversed());
        IOException failure = new AudioFailure("extract", "AUDIO_NO_STREAM", "No hay audio directo disponible desde el teléfono.");
        for (int i = 0; i < Math.min(2, candidates.size()); i++) {
            JSONObject format = candidates.get(i);
            try {
                String url = SongResolver.validateAudioUrl(StreamUrlDecoder.decode(videoId, format.optString("url"), format.optString("signatureCipher", format.optString("cipher"))));
                SongResolver.Source source = new SongResolver.Source(videoId, url, format.optString("mimeType").split(";")[0], "innertube-fast", AudioHttp.youtubeHeaders());
                java.util.Map<String, Long> timings = new java.util.LinkedHashMap<>();
                timings.put("extractMs", java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
                return new SongResolver.Source(source, timings, "innertube-fast");
            } catch (IOException error) { failure = error; }
        }
        throw failure;
    }
    static SongResolver.Source audio(String videoId) throws IOException { return audioInternal(videoId, null); }
    static SongResolver.Source audio(String videoId, String requestedQuality) throws IOException { return audioInternal(videoId, DownloadQuality.normalize(requestedQuality)); }
    private static SongResolver.Source audioInternal(String videoId, String quality) throws IOException {
        String[][] clients = {
            { "ANDROID", "3", "21.26.364", "com.google.android.youtube/21.26.364 (Linux; U; Android 11) gzip" },
            { "TVHTML5", "7", "7.20260707.07.00", "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown" },
        };
        for (String[] client : clients) {
            try {
                JSONObject response = request("player", client[0], Integer.parseInt(client[1]), client[2], client[3], new JSONObject().put("videoId", videoId).put("contentCheckOk", true).put("racyCheckOk", true));
                JSONObject status = response.optJSONObject("playabilityStatus");
                if (status == null || !"OK".equals(status.optString("status"))) continue;
                JSONObject data = response.optJSONObject("streamingData");
                JSONArray formats = data == null ? null : data.optJSONArray("adaptiveFormats");
                if (formats == null) continue;
                List<JSONObject> candidates = new ArrayList<>();
                for (int i = 0; i < formats.length(); i++) {
                    JSONObject format = formats.optJSONObject(i);
                    if (format == null || !format.optString("mimeType").startsWith("audio/") || format.has("drmFamilies")) continue;
                    if (quality != null && !DownloadQuality.supports(format.optString("mimeType"), quality)) continue;
                    candidates.add(format);
                }
                if (quality == null) candidates.sort(Comparator.comparingLong(NativeYoutube::formatScore).reversed());
                else candidates.sort((a, b) -> DownloadQuality.compare(
                        a.optLong("bitrate"), a.optString("mimeType"),
                        b.optLong("bitrate"), b.optString("mimeType"), quality));
                int candidateLimit = quality == null ? 2 : 4;
                for (int i = 0; i < Math.min(candidateLimit, candidates.size()); i++) {
                    JSONObject format = candidates.get(i);
                    try {
                        String url = StreamUrlDecoder.decode(videoId, format.optString("url"), format.optString("signatureCipher", format.optString("cipher")));
                        return AudioHttp.verify(new SongResolver.Source(videoId, url, format.optString("mimeType").split(";")[0], "innertube", AudioHttp.youtubeHeaders()));
                    } catch (IOException ignored) { /* siguiente formato público */ }
                }
            } catch (Exception ignored) { /* no firmas cifradas ni DRM: probar siguiente cliente / servidor */ }
        }
        throw new IOException("No hay audio directo disponible desde este dispositivo.");
    }
    private static long formatScore(JSONObject format) { return (format.optString("mimeType").contains("mp4") ? 1_000_000L : 0) + format.optLong("bitrate"); }
    /** Filtro "canciones" de YouTube Music: resultados de catálogo, no vídeos de usuarios. */
    private static final String SONGS_FILTER = "EgWKAQIIAWoKEAkQBRAKEAMQBA==";

    static String search(JSONObject track) throws IOException {
        // Metrolist separa la búsqueda musical de la de videos. Conservamos esa
        // prioridad y ampliamos de metadatos completos a título/artista sin álbum.
        List<String> queries = SongResolver.searchQueries(track);
        IOException last = new IOException("No encontramos un audio equivalente desde el teléfono.");
        for (String query : queries) {
            try {
                String musicHit = searchMusicSongs(track, query);
                if (!musicHit.isEmpty()) return musicHit;
            } catch (IOException error) { last = error; }
        }
        for (String query : queries) {
            try {
                String videoHit = searchVideos(track, query + " audio");
                if (!videoHit.isEmpty()) return videoHit;
            } catch (IOException error) { last = error; }
        }
        throw last;
    }
    private static String searchVideos(JSONObject track, String query) throws IOException {
        JSONObject parameters;
        try { parameters = new JSONObject().put("query", query.trim()); }
        catch (Exception error) { throw new IOException("No se pudo preparar la búsqueda de YouTube."); }
        JSONObject root = request("search", "WEB", 1, "2.20260708.00.00", WEB_UA, parameters);
        List<JSONObject> videos = new ArrayList<>(); collect(root, "videoRenderer", videos, 0);
        double bestScore = 0; String best = "";
        for (JSONObject video : videos) {
            String id = video.optString("videoId");
            if (!id.matches("[A-Za-z0-9_-]{11}")) continue;
            double points = SongScorer.score(track.optString("title"), SongResolver.artist(track), track.optLong("durationMs"),
                    text(video.optJSONObject("title")), text(video.optJSONObject("ownerText")),
                    duration(text(video.optJSONObject("lengthText"))), false, SongResolver.album(track), "");
            if (points > bestScore) { bestScore = points; best = id; }
        }
        return !best.isEmpty() && SongScorer.accepts(bestScore) ? best : "";
    }
    /** Busca en YouTube Music (WEB_REMIX + filtro canciones) y puntúa con el bonus de catálogo. */
    private static String searchMusicSongs(JSONObject track, String query) throws IOException {
        String wantedTitle = track.optString("title");
        String wantedArtist = SongResolver.artist(track);
        String wantedAlbum = SongResolver.album(track);
        JSONObject parameters;
        try {
            parameters = new JSONObject().put("query", query.trim()).put("params", SONGS_FILTER);
        } catch (Exception impossible) { return ""; } // put() nunca falla con claves fijas
        JSONObject root = request("search", "WEB_REMIX", 67, "1.20250310.01.00", WEB_UA, parameters);
        List<JSONObject> items = new ArrayList<>();
        collect(root, "musicResponsiveListItemRenderer", items, 0);
        double bestScore = 0; String best = ""; int inspected = 0;
        for (JSONObject item : items) {
            if (inspected >= 15) break;
            JSONArray cols = item.optJSONArray("flexColumns");
            if (cols == null || cols.length() < 1) continue;
            JSONObject col0 = cols.optJSONObject(0);
            JSONObject flex0 = col0 == null ? null : col0.optJSONObject("musicResponsiveListItemFlexColumnRenderer");
            JSONObject titleNode = flex0 == null ? null : flex0.optJSONObject("text");
            String foundTitle = text(titleNode);
            if (foundTitle.isEmpty()) continue;
            String videoId = "";
            JSONArray titleRuns = titleNode.optJSONArray("runs");
            if (titleRuns != null && titleRuns.length() > 0) {
                JSONObject run0 = titleRuns.optJSONObject(0);
                JSONObject nav = run0 == null ? null : run0.optJSONObject("navigationEndpoint");
                JSONObject watch = nav == null ? null : nav.optJSONObject("watchEndpoint");
                if (watch != null) videoId = watch.optString("videoId");
            }
            if (videoId.isEmpty()) {
                JSONObject itemData = item.optJSONObject("playlistItemData");
                if (itemData != null) videoId = itemData.optString("videoId");
            }
            if (!videoId.matches("[A-Za-z0-9_-]{11}")) continue;
            StringBuilder byline = new StringBuilder(); long actualMs = 0;
            if (cols.length() > 1) {
                JSONObject col1 = cols.optJSONObject(1);
                JSONObject flex1 = col1 == null ? null : col1.optJSONObject("musicResponsiveListItemFlexColumnRenderer");
                JSONObject text1 = flex1 == null ? null : flex1.optJSONObject("text");
                byline.append(text(text1));
                JSONArray runs = text1 == null ? null : text1.optJSONArray("runs");
                if (runs != null) {
                    for (int i = 0; i < runs.length(); i++) {
                        JSONObject run = runs.optJSONObject(i);
                        String piece = run == null ? "" : run.optString("text");
                        if (piece.matches("\\d{1,2}(:\\d{2}){1,2}")) { actualMs = duration(piece); break; }
                    }
                }
            }
            inspected++;
            String foundAlbum = albumFromMusicByline(byline.toString());
            double points = SongScorer.score(wantedTitle, wantedArtist, track.optLong("durationMs"),
                    foundTitle, byline.toString(), actualMs, true, wantedAlbum, foundAlbum);
            if (points > bestScore) { bestScore = points; best = videoId; }
        }
        return !best.isEmpty() && SongScorer.accepts(bestScore) ? best : "";
    }

    static String albumFromMusicByline(String byline) {
        String[] sections = byline.split("\\s*[•·]\\s*");
        for (int i = 1; i < sections.length; i++) {
            String part = sections[i].trim();
            if (part.matches("\\d{1,2}(:\\d{2}){1,2}") || part.matches("(?:19|20)\\d{2}")) continue;
            if (!part.isEmpty()) return part;
        }
        return "";
    }

    static JSONArray radio(String videoId) throws IOException {
        try {
            JSONObject root = request("next", "WEB", 1, "2.20260708.00.00", WEB_UA, new JSONObject().put("videoId", videoId).put("playlistId", "RD" + videoId));
            List<JSONObject> videos = new ArrayList<>(); collect(root, "playlistPanelVideoRenderer", videos, 0);
            JSONArray tracks = new JSONArray(); Set<String> seen = new HashSet<>(); seen.add(videoId);
            for (JSONObject video : videos) {
                String id = video.optString("videoId");
                if (!id.matches("[A-Za-z0-9_-]{11}") || !seen.add(id)) continue;
                String title = text(video.optJSONObject("title"));
                if (title.isEmpty()) continue;
                String artist = text(video.optJSONObject("shortBylineText"));
                JSONObject track = new JSONObject().put("key", "yt:" + id).put("spotifyId", JSONObject.NULL).put("uri", JSONObject.NULL)
                        .put("videoId", id).put("title", title).put("artists", new JSONArray().put(new JSONObject().put("id", JSONObject.NULL).put("name", artist)))
                        .put("album", JSONObject.NULL).put("image", "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg")
                        .put("durationMs", duration(text(video.optJSONObject("lengthText")))).put("explicit", false).put("source", "youtube").put("isRecommended", true).put("recommendBadge", "Radio");
                tracks.put(track); if (tracks.length() >= 25) break;
            }
            return tracks;
        } catch (Exception error) { throw new IOException("No se pudo crear la radio desde este dispositivo."); }
    }
    private static void collect(Object value, String renderer, List<JSONObject> result, int depth) {
        if (depth > 40 || result.size() > 60) return;
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            JSONObject found = object.optJSONObject(renderer);
            if (found != null) result.add(found);
            java.util.Iterator<String> keys = object.keys();
            while (keys.hasNext()) collect(object.opt(keys.next()), renderer, result, depth + 1);
        } else if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            for (int i = 0; i < array.length(); i++) collect(array.opt(i), renderer, result, depth + 1);
        }
    }
    private static String text(JSONObject value) {
        if (value == null) return "";
        if (value.has("simpleText")) return value.optString("simpleText");
        JSONArray runs = value.optJSONArray("runs"); StringBuilder result = new StringBuilder();
        if (runs != null) for (int i = 0; i < runs.length(); i++) { JSONObject run = runs.optJSONObject(i); if (run != null) result.append(run.optString("text")); }
        return result.toString();
    }
    private static long duration(String time) {
        try { long seconds = 0; for (String part : time.split(":")) seconds = seconds * 60 + Long.parseLong(part); return seconds * 1000; }
        catch (Exception ignored) { return 0; }
    }
}
