package app.onda.music;

import android.content.Context;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/** El teléfono resuelve y valida sus enlaces antes de Media3; Vercel queda como último respaldo. */
final class SongResolver {
    static final class SourceResolution {
        final Source source;
        final boolean cacheHit, joinedFlight;
        SourceResolution(Source source, boolean cacheHit, boolean joinedFlight) {
            this.source = source; this.cacheHit = cacheHit; this.joinedFlight = joinedFlight;
        }
    }
    static final class Source {
        final String videoId, url, mime, provider;
        final Map<String, String> headers;
        final long expiresAt;
        final java.util.Map<String, Long> timing;
        final String resolutionPath, searchPath;
        final boolean verified;
        /** Cuándo quedó verificada (0 = nunca). Las fuentes frescas se saltan el probe del play. */
        long verifiedAtMs;
        /** Cuándo se extrajo el enlace (reloj de pared). */
        final long extractedAtMs;
        Source(String videoId, String url, String mime) { this(videoId, url, mime, "legacy", AudioHttp.youtubeHeaders()); }
        Source(String videoId, String url, String mime, String provider, Map<String, String> headers) {
            this.timing = java.util.Collections.emptyMap(); this.resolutionPath = provider; this.searchPath = ""; this.verified = false; this.verifiedAtMs = 0;
            this.videoId = videoId; this.url = url; this.mime = mime; this.provider = provider; this.headers = Collections.unmodifiableMap(new java.util.LinkedHashMap<>(headers));
            this.extractedAtMs = System.currentTimeMillis();
            this.expiresAt = expiryFor(url, extractedAtMs);
        }
        /** Un enlace guardado en el teléfono (LinkStore): conserva cuándo se extrajo, para su vencimiento y la prueba. */
        Source(String videoId, String url, String mime, String provider, Map<String, String> headers, long extractedAtMs) {
            this.timing = java.util.Collections.emptyMap(); this.resolutionPath = "restored"; this.searchPath = ""; this.verified = false; this.verifiedAtMs = 0;
            this.videoId = videoId; this.url = url; this.mime = mime; this.provider = provider; this.headers = Collections.unmodifiableMap(new java.util.LinkedHashMap<>(headers));
            this.extractedAtMs = extractedAtMs;
            this.expiresAt = expiryFor(url, extractedAtMs);
        }
        Source(Source source, java.util.Map<String, Long> timing, String path) { this(source, timing, path, source.searchPath); }
        Source(Source source, java.util.Map<String, Long> timing, String path, String searchPath) { this(source, timing, path, searchPath, source.verified); }
        Source(Source source, java.util.Map<String, Long> timing, String path, String searchPath, boolean verified) {
            this.videoId = source.videoId; this.url = source.url; this.mime = source.mime; this.provider = source.provider;
            this.headers = source.headers; this.expiresAt = source.expiresAt;
            this.timing = java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(timing)); this.resolutionPath = path;
            this.searchPath = searchPath == null ? "" : searchPath; this.verified = verified;
            this.verifiedAtMs = source.verifiedAtMs; this.extractedAtMs = source.extractedAtMs;
        }
        Source markVerified() {
            if (verified) return this;
            Source confirmed = new Source(this, timing, resolutionPath, searchPath, true);
            confirmed.verifiedAtMs = System.currentTimeMillis();
            return confirmed;
        }
    }
    /**
     * Cuánto se guarda un enlace ya conseguido. YouTube los firma por ~6 h; guardarlos solo 10 min
     * obligaba a repetir búsqueda + extracción (~2 s) al volver a una canción poco después. Ahora
     * hasta 3 h (y 30 min antes de que venza). Los de más de 20 min pasan por una conexión de prueba
     * antes de sonar (PROBE_SKIP_WINDOW_MS) y al cambiar de red se descartan (forgetAllSources).
     */
    static long expiryFor(String url, long now) {
        Long expireSeconds = null;
        try {
            String raw = Uri.parse(url).getQueryParameter("expire");
            if (raw != null) expireSeconds = Long.parseLong(raw);
        } catch (Exception ignored) { /* TTL conservador */ }
        return expiryAt(expireSeconds, now);
    }
    /** Pura: sin «expire» en la URL, 10 min; con él, hasta 5 h y siempre 30 min antes de que venza. */
    static long expiryAt(Long expireSeconds, long now) {
        if (expireSeconds == null) return now + 10 * 60_000L;
        return Math.min(now + SIGNED_URL_KEEP_MS, expireSeconds * 1000L - 30 * 60_000L);
    }
    /**
     * Los enlaces de YouTube viven ~6 h. Guardarlos casi todo ese tiempo hace que, si YouTube
     * bloquea la red, las canciones ya preparadas sigan sonando (el audio no pasa por ese bloqueo).
     */
    static final long SIGNED_URL_KEEP_MS = 5L * 3600_000L;
    /** Wi-Fi ↔ datos: los enlaces firmados suelen ir atados a la conexión que los pidió. */
    static void forgetAllSources() { cache.clear(); verifiedCache.clear(); ExtractorDownloader.forgetVisitors(); clearProviderBlocked(); LinkStore.clear(); }
    final ConcurrentHashMap<String, JSONObject> tracks = new ConcurrentHashMap<>();
    private static final ResolutionCache<Source> cache = new ResolutionCache<>(600, source -> source.expiresAt);
    private static final ResolutionCache<Source> verifiedCache = new ResolutionCache<>(300, source -> source.expiresAt);
    private static volatile VideoMatchStore matches;
    private static final class MatchedVideo {
        final String id, searchPath; final long expires;
        MatchedVideo(String id, String searchPath) { this.id = id; this.searchPath = searchPath; expires = System.currentTimeMillis() + 24L * 3600000; }
    }
    private static final class SearchCandidate { final String id, path; SearchCandidate(String id, String path) { this.id = id; this.path = path; } }
    private static final ThreadLocal<String> lastSearchPath = new ThreadLocal<>();
    private static final ResolutionCache<MatchedVideo> videoCache = new ResolutionCache<>(1000, match -> match.expires);
    private static final java.util.concurrent.ThreadPoolExecutor resolutionWorkers = new java.util.concurrent.ThreadPoolExecutor(0, 12, 30, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.SynchronousQueue<>(), task -> { Thread thread = new Thread(task, "onda-audio-resolve"); thread.setDaemon(true); return thread; });
    private static final HedgedResolver<SearchCandidate> searchRace = new HedgedResolver<>(resolutionWorkers);
    private static final HedgedResolver<Source> sourceRace = new HedgedResolver<>(resolutionWorkers);
    volatile Source lastSource;
    private static final java.util.concurrent.ThreadPoolExecutor warmExecutor = new java.util.concurrent.ThreadPoolExecutor(0, 5, 30, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.SynchronousQueue<>(), runnable -> {
        Thread thread = new Thread(runnable, "onda-audio-warmup"); thread.setPriority(Thread.MIN_PRIORITY); thread.setDaemon(true); return thread;
    });
    /**
     * Hasta 12 filas pendientes y 4 resolviéndose a la vez: una pantalla trae ~8 canciones y cada
     * una tarda ~2 s (casi todo espera de red). Medido en el teléfono: con 2 a la vez la última fila
     * seguía sin preparar a los 4 s de quedarse quieta; con 4 la pantalla queda lista en ~4 s.
     */
    private static final WarmupQueue warmups = new WarmupQueue(12, 4, warmExecutor);
    /**
     * ¿La fuente cacheada puede sonar sin otro viaje de red? Solo si llegó de la caché
     * (o de una precarga en vuelo), no es offline, ya se verificó y el sello tiene
     * menos de PROBE_SKIP_WINDOW_MS. La siguiente canción se precarga cuando empieza la actual
     * (minutos antes de sonar): con la ventana vieja de 90 s casi todo cambio de pista pagaba
     * otra conexión de prueba. Si el enlace ya no abre, Media3 falla antes del primer audio y
     * onPlayerError re-resuelve limpio (startupPending → forget → requireVerified).
     */
    static final long PROBE_SKIP_WINDOW_MS = 20L * 60_000L;
    static boolean probeSkippable(boolean fromCacheOrFlight, boolean offlineResolution, boolean verified, long verifiedAtMs, long nowMs) {
        return fromCacheOrFlight && !offlineResolution && verified && verifiedAtMs > 0 && nowMs - verifiedAtMs < PROBE_SKIP_WINDOW_MS;
    }
    /**
     * Un enlace recién extraído (menos de un minuto) al que el reproductor se unió a mitad de camino
     * se trata como el arranque optimista: suena sin conexión de prueba previa (~120 ms menos). Si
     * no abre, onPlayerError re-resuelve verificado, igual que cuando no hubo precarga.
     */
    static final long FRESH_LINK_MS = 60_000L;
    static boolean freshLinkSkipsProbe(boolean fromCacheOrFlight, boolean offlineResolution, boolean optimisticStart, long extractedAtMs, long nowMs) {
        return fromCacheOrFlight && !offlineResolution && optimisticStart && extractedAtMs > 0 && nowMs >= extractedAtMs && nowMs - extractedAtMs < FRESH_LINK_MS;
    }
    /**
     * Un enlace que acaba de abrir bien (el reproductor o la precarga recibieron 200/206) queda
     * verificado igual que tras la conexión de prueba. Antes, volver a una canción ya escuchada
     * (o tocar una fila cuyo principio se precargó) pagaba esa prueba otra vez: medido en el
     * teléfono, 246 de los 365 ms que tardó en sonar.
     */
    static int confirmWorking(String url) {
        if (url == null || url.isEmpty()) return 0;
        return cache.update(source -> confirmedIfSame(source, url));
    }
    static Source confirmedIfSame(Source source, String url) {
        return url.equals(source.url) && !source.verified ? source.markVerified() : source;
    }
    /**
     * Al apoyar el dedo sobre una fila: se busca y se saca el enlace YA, como si fuera el play
     * (sin conexión de prueba). El toque llega ~100–150 ms después y se une a este trabajo.
     */
    static synchronized void initialize(Context context) {
        if (matches != null) return;
        matches = new VideoMatchStore(context);
        // Los enlaces que sobrevivieron a que Android cerrara la app vuelven a la memoria.
        LinkStore.load(context, cache::seed);
    }
    static String fingerprint(JSONObject track) {
        // La versión del scorer viaja en la huella: al mejorar las reglas, los emparejamientos
        // viejos (hechos con reglas flojas) se recalculan solos sin tocar el caché a mano.
        return DownloadStore.hash(track.optString("key") + "\n" + track.optString("title") + "\n" + artist(track)
                + "\n" + album(track) + "\n" + track.optLong("durationMs") + "\nscorer-v" + SongScorer.VERSION);
    }
    private static String sourceKey(JSONObject track, String backend) { return (backend == null ? "" : backend) + "|" + fingerprint(track) + "|" + track.optString("videoId"); }
    static boolean isCached(JSONObject track, String backend) {
        String key = sourceKey(track, backend);
        return cache.peek(key) != null || verifiedCache.peek(key) != null;
    }
    /**
     * Tope de TODO lo que se le pide a YouTube por adelantado (siguientes de la cola, sesión
     * restaurada): 8 enlaces por minuto y 60 por hora. Junto con lo que el usuario toca, la app queda
     * muy por debajo del ritmo que YouTube trata como bot (~300 videos por hora y por IP según
     * yt-dlp). Lo que el usuario toca nunca pasa por aquí.
     */
    static final int BACKGROUND_LINKS_PER_HOUR = 60, BACKGROUND_SEARCHES_PER_HOUR = 60;
    static final RequestBudget backgroundBudget = new RequestBudget(8, BACKGROUND_LINKS_PER_HOUR);
    static void prefetch(JSONObject track, String backend) {
        if (track == null || track.optString("key").isEmpty() || isCached(track, backend)) return;
        String key = sourceKey(track, backend);
        warmups.offer(key, () -> {
            long now = System.currentTimeMillis();
            // Con YouTube rechazando la red, nada adelantado: cada petición alarga el bloqueo.
            if (isCached(track, backend) || providerBlockedNow(now) || !backgroundBudget.tryTake(now)) return;
            try { resolveNetwork(track, backend); } catch (IOException ignored) { /* la acción play hará un reintento normal */ }
        });
    }
    /**
     * Búsquedas adelantadas (filas visibles y resultados de búsqueda): 10 por minuto y 60 por hora,
     * de una sola petición cada una. Antes eran hasta 200 por hora y dos peticiones por canción.
     */
    static final RequestBudget visibleBudget = new RequestBudget(10, BACKGROUND_SEARCHES_PER_HOUR);
    /**
     * Filas visibles: solo se busca CUÁL es el video (queda guardado en VideoMatchStore para
     * siempre), sin pedir su enlace de audio. Antes se pedía el enlace de hasta 8 filas cada vez
     * que la lista se detenía: cientos de peticiones de reproductor por hora para canciones que casi
     * nunca se tocan. Eso es lo que hace que YouTube trate la IP como bot y rechace TODO durante
     * horas (también lo que el usuario toca). Al tocar una fila solo falta extraer (~0,2–0,5 s).
     */
    static void prefetchVisible(List<JSONObject> tracks, String backend) {
        java.util.LinkedHashMap<String, Runnable> batch = new java.util.LinkedHashMap<>();
        VideoMatchStore store = matches;
        for (JSONObject track : tracks) {
            if (track == null || track.optString("key").isEmpty() || track.optString("videoId").matches("[A-Za-z0-9_-]{11}")) continue;
            if (isCached(track, backend) || (store != null && !store.get(fingerprint(track)).isEmpty())) continue;
            batch.put("match|" + fingerprint(track), () -> backgroundMatch(track, backend));
        }
        if (!batch.isEmpty()) warmups.offerFirst(batch);
    }
    static void prefetchMatch(JSONObject track, String backend) {
        if (track == null || track.optString("key").isEmpty() || track.optString("videoId").matches("[A-Za-z0-9_-]{11}")) return;
        VideoMatchStore store = matches;
        if (store != null && !store.get(fingerprint(track)).isEmpty()) return;
        warmups.offer("match|" + fingerprint(track), () -> backgroundMatch(track, backend));
    }
    static void clearPendingWarmups() { warmups.clearPending(); }
    static void prioritizePendingWarmup(JSONObject track, String backend) {
        if (track == null) { warmups.clearPending(); return; }
        String source = sourceKey(track, backend);
        String videoId = track.optString("videoId");
        if (videoId.matches("[A-Za-z0-9_-]{11}")) warmups.retainAndPrioritize(source);
        else warmups.retainAndPrioritize(source, "match|" + fingerprint(track));
    }
    private final Context context;
    volatile String backend = "";
    SongResolver(Context context) { this.context = context.getApplicationContext(); initialize(context); }
    static String validateBackend(String raw) throws IOException {
        try {
            URI url = new URI(raw);
            String path = url.getPath();
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null || url.getQuery() != null || url.getFragment() != null || (path != null && !path.isEmpty() && !"/".equals(path))) throw new IOException();
            if (url.getHost().equals("localhost") || url.getHost().equals("onda.local") || url.getHost().startsWith("127.") || url.getHost().equals("[::1]")) throw new IOException();
            return raw.replaceAll("/+$", "");
        } catch (Exception error) { throw new IOException("Configura una URL pública HTTPS de ONDA."); }
    }
    static String validateAudioUrl(String raw) throws IOException {
        try {
            URI url = new URI(raw);
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null) throw new IOException();
            return raw;
        } catch (Exception error) { throw new AudioFailure("extract", "AUDIO_INVALID_URL", "El proveedor no devolvió un archivo HTTPS válido."); }
    }
    static boolean isAudioMime(String mime) {
        if (mime == null) return false;
        String normalized = mime.toLowerCase(java.util.Locale.ROOT).split(";")[0].trim();
        return normalized.startsWith("audio/") || normalized.equals("video/mp4") || normalized.equals("video/webm") || normalized.equals("application/ogg");
    }
    static HttpURLConnection open(String raw) throws IOException { return open(raw, null); }
    static HttpURLConnection open(String raw, String range) throws IOException { return AudioHttp.open(raw, range, Collections.emptyMap(), 6000, 10000); }
    static JSONObject json(String url) throws IOException { return json(url, Collections.emptyMap()); }
    /** JSON del backend; `headers` permite enviar la sesión cifrada (solo al backend propio). */
    static JSONObject json(String url, java.util.Map<String, String> headers) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(validateAudioUrl(url)).openConnection();
        connection.setConnectTimeout(6_000);
        connection.setReadTimeout(10_000);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setRequestProperty("X-Onda-Native", "1");
        connection.setRequestProperty("Origin", "https://onda.local");
        connection.setRequestProperty("Accept", "application/json");
        for (java.util.Map.Entry<String, String> header : headers.entrySet()) {
            if (header.getValue() != null && !header.getValue().isEmpty()) connection.setRequestProperty(header.getKey(), header.getValue());
        }
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw AudioFailure.http(status, "backend");
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = input.read(buffer)) != -1) {
                    if (bytes.size() + count > 2 * 1024 * 1024) throw new IOException("Respuesta del proveedor demasiado grande.");
                    bytes.write(buffer, 0, count);
                }
                return new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
            } catch (org.json.JSONException error) { throw new AudioFailure("backend", "AUDIO_BACKEND_RESPONSE", "El servidor no devolvió la respuesta de música esperada. Revisa su despliegue y protección de acceso."); }
        } finally { connection.disconnect(); }
    }
    static String artist(JSONObject track) {
        JSONArray artists = track.optJSONArray("artists");
        JSONObject first = artists == null ? null : artists.optJSONObject(0);
        return first == null ? "" : first.optString("name");
    }
    static String album(JSONObject track) {
        JSONObject value = track == null ? null : track.optJSONObject("album");
        return value == null ? "" : value.optString("name", "");
    }
    /** Búsqueda escalonada: primero metadatos completos y luego quita álbum/ordena título-artista. */
    static List<String> searchQueries(JSONObject track) {
        String title = track == null ? "" : track.optString("title", "").trim();
        String artist = track == null ? "" : artist(track).trim();
        String album = track == null ? "" : album(track).trim();
        return searchQueries(title, artist, album);
    }
    static List<String> searchQueries(String title, String artist, String album) {
        title = title == null ? "" : title.trim();
        artist = artist == null ? "" : artist.trim();
        album = album == null ? "" : album.trim();
        String[] variants = {
                joinQuery(artist, title, album),
                joinQuery(artist, title),
                artist.isEmpty() ? title : joinQuery(title, artist)
        };
        Set<String> seen = new LinkedHashSet<>();
        List<String> queries = new ArrayList<>();
        for (String variant : variants) {
            String query = variant.replaceAll("\\s+", " ").trim();
            String normalized = SongScorer.normalize(query);
            if (!query.isEmpty() && seen.add(normalized)) queries.add(query);
        }
        return queries;
    }
    private static String joinQuery(String... parts) {
        StringBuilder query = new StringBuilder();
        for (String part : parts) if (part != null && !part.trim().isEmpty()) {
            if (query.length() > 0) query.append(' ');
            query.append(part.trim());
        }
        return query.toString();
    }
    static String encode(String value) { return Uri.encode(value); }
    /** Búsqueda adelantada: dentro del tope, con una sola petición (nadie espera, no hace falta carrera). */
    private static void backgroundMatch(JSONObject track, String backend) {
        long now = System.currentTimeMillis();
        VideoMatchStore store = matches;
        if (store != null && !store.get(fingerprint(track)).isEmpty()) return;
        if (providerBlockedNow(now) || !visibleBudget.tryTake(now)) return;
        backgroundSearch.set(Boolean.TRUE);
        try { resolveVideo(track, backend); } catch (IOException ignored) { /* el play hará su propia búsqueda */ }
        finally { backgroundSearch.remove(); }
    }
    private static final ThreadLocal<Boolean> backgroundSearch = new ThreadLocal<>();
    static String resolveVideo(JSONObject track, String backend) throws IOException {
        String explicit = track.optString("videoId");
        if (explicit.matches("[A-Za-z0-9_-]{11}")) { lastSearchPath.set("track-provided"); return explicit; }
        MatchedVideo match = videoCache.get(fingerprint(track), () -> resolveVideoUncached(track, backend));
        lastSearchPath.set(match.searchPath);
        return match.id;
    }
    static String takeLastSearchPath() {
        String path = lastSearchPath.get(); lastSearchPath.remove();
        return path == null || path.isEmpty() ? "unknown" : path;
    }
    /**
     * Canciones que no están en YouTube (búsquedas sin coincidencia), por 30 min: si la precarga de
     * la siguiente ya lo descubrió, el reproductor la salta al instante en vez de buscar otros ~4 s.
     */
    static final long NOT_FOUND_TTL_MS = 30L * 60_000L;
    private static final ConcurrentHashMap<String, Long> notFoundUntil = new ConcurrentHashMap<>();
    static boolean knownMissing(String fingerprint, long now) {
        Long until = notFoundUntil.get(fingerprint);
        if (until == null) return false;
        if (until > now) return true;
        notFoundUntil.remove(fingerprint);
        return false;
    }
    static void rememberMissing(String fingerprint, long now) {
        if (notFoundUntil.size() > 500) notFoundUntil.clear();
        notFoundUntil.put(fingerprint, now + NOT_FOUND_TTL_MS);
    }
    private static MatchedVideo resolveVideoUncached(JSONObject track, String backend) throws IOException {
        String id = track.optString("videoId");
        if (id.matches("[A-Za-z0-9_-]{11}")) return new MatchedVideo(id, "track-provided");
        VideoMatchStore store = matches;
        String key = fingerprint(track);
        if (store != null) {
            String saved = store.get(key);
            if (!saved.isEmpty()) return new MatchedVideo(saved, "persistent-match-cache");
        }
        if (knownMissing(key, System.currentTimeMillis()))
            throw new AudioFailure("search", "AUDIO_NOT_FOUND", "No encontramos un audio equivalente al título y artista de esta canción.");
        AudioFailure failed;
        try {
            SearchCandidate match = Boolean.TRUE.equals(backgroundSearch.get())
                    ? new SearchCandidate(NativeYoutube.search(track), "innertube-search")
                    : searchRace.resolve(
                            () -> new SearchCandidate(NativeYoutube.search(track), "innertube-search"),
                            () -> new SearchCandidate(YoutubeExtractor.search(track), "newpipe-search"), 500, 20000);
            if (store != null) store.put(key, match.id);
            return new MatchedVideo(match.id, match.path);
        } catch (IOException error) { failed = AudioFailure.from(error, "search"); }
        // Último respaldo existente; el acceso directo ya se probó en la carrera del teléfono.
        if (backend != null && !backend.isEmpty()) {
            try {
                JSONObject response = json(validateBackend(backend) + "/api/yt/resolve?t=" + encode(track.optString("title"))
                        + "&a=" + encode(artist(track)) + "&al=" + encode(album(track)) + "&d=" + track.optLong("durationMs"));
                id = response.optString("videoId");
                if (id.matches("[A-Za-z0-9_-]{11}")) {
                    if (store != null) store.put(key, id);
                    return new MatchedVideo(id, "backend-match");
                }
            } catch (IOException ignored) { /* mantener el diagnóstico del teléfono */ }
        }
        if ("AUDIO_NOT_FOUND".equals(failed.code)) rememberMissing(key, System.currentTimeMillis());
        throw failed;
    }
    /** Resuelve cada descarga con la calidad elegida, sin reutilizar cachés de playback. */
    static Source resolveForDownload(JSONObject track, String backend, String requestedQuality) throws IOException {
        String quality = DownloadQuality.normalizeSelectable(requestedQuality);
        String origin = backend == null || backend.isEmpty() ? "" : validateBackend(backend);
        String videoId = resolveVideo(track, origin);
        takeLastSearchPath();
        AudioFailure failed = new AudioFailure("extract", "AUDIO_NO_STREAM", "No hay un stream de esa calidad disponible.");
        try { return maintainedAudio(videoId, quality); }
        catch (IOException error) { failed = AudioFailure.from(error, "extract"); }
        // Con restricción de edad las demás fuentes responden lo mismo y tapaban el motivo.
        if (AudioFailure.isAgeRestricted(failed)) throw failed;
        try { return NativeYoutube.audio(videoId, quality); }
        catch (IOException error) { failed = AudioFailure.from(error, "extract"); }
        if (!origin.isEmpty()) for (String route : new String[] { "audio", "stream" }) {
            try {
                JSONObject result = json(origin + "/api/yt/" + route + "?videoId=" + videoId + "&quality=" + encode(quality) + "&fresh=1");
                String url = validateAudioUrl(result.optString("url"));
                String mime = result.optString("mime");
                if (!isAudioMime(mime) || !DownloadQuality.supports(mime, quality)) continue;
                Source candidate = new Source(videoId, url, mime.split(";")[0], "backend-" + route, AudioHttp.youtubeHeaders());
                return AudioHttp.verify(candidate);
            } catch (IOException ignored) { /* intentar la siguiente fuente con la misma calidad */ }
        }
        throw failed;
    }
    static Source resolveNetwork(JSONObject track, String backend) throws IOException {
        return resolveNetwork(track, backend, false);
    }
    static Source resolveNetwork(JSONObject track, String backend, boolean requireVerified) throws IOException {
        return resolveNetworkWithStatus(track, backend, requireVerified).source;
    }
    static SourceResolution resolveNetworkWithStatus(JSONObject track, String backend, boolean requireVerified) throws IOException {
        return resolveNetworkWithStatus(track, backend, requireVerified, false);
    }
    /**
     * optimistic: el usuario está esperando el primer sonido. Se devuelve la URL extraída sin
     * la conexión de prueba (que no cambia QUÉ canción se eligió, solo comprueba que abre):
     * Media3 la abre directamente y, si falla antes del primer audio, onPlayerError la olvida
     * y repite con requireVerified. Las precargas nunca son optimistas.
     */
    static SourceResolution resolveNetworkWithStatus(JSONObject track, String backend, boolean requireVerified, boolean optimistic) throws IOException {
        String key = sourceKey(track, backend);
        ResolutionCache<Source> selected = requireVerified ? verifiedCache : cache;
        java.util.concurrent.atomic.AtomicBoolean reusedOtherCache = new java.util.concurrent.atomic.AtomicBoolean();
        ResolutionCache.Lookup<Source> lookup = selected.getWithStatus(key, () -> {
            Source cached = requireVerified ? cache.peek(key) : verifiedCache.peek(key);
            if (cached != null && cached.verified) { reusedOtherCache.set(true); return cached; }
            return resolveUncached(track, backend, requireVerified, optimistic && !requireVerified);
        });
        // Un enlace recién conseguido queda también en el teléfono (sobrevive a que se cierre la app).
        if (!lookup.cacheHit && !lookup.joinedFlight && !reusedOtherCache.get()) LinkStore.put(key, lookup.value);
        return new SourceResolution(lookup.value, lookup.cacheHit || reusedOtherCache.get(), lookup.joinedFlight);
    }
    /** Fallos de cada ruta: se informa el que explica la causa y, en diagnóstico, todos. */
    private static final class Failures {
        AudioFailure best; final StringBuilder detail = new StringBuilder();
        /** Con restricción de edad no se prueban más rutas: todas reciben la misma respuesta. */
        void add(String route, IOException error) throws AudioFailure {
            AudioFailure failure = AudioFailure.from(error, "extract");
            diag(route + " falló " + failure.code + ": " + AudioFailure.describe(error));
            if (detail.length() > 0) detail.append(' ');
            detail.append(route).append('=').append(failure.code);
            if (best == null || AudioFailure.rank(failure) > AudioFailure.rank(best)) best = failure;
            if (AudioFailure.isAgeRestricted(failure)) throw result();
        }
        AudioFailure result() {
            AudioFailure failure = best != null ? best : new AudioFailure("extract", "AUDIO_NO_STREAM", "No hay una fuente de audio directa disponible.");
            return failure.withDetail(detail.toString());
        }
    }
    /**
     * Cuando YouTube rechaza esta red («confirma que no eres un bot») dos veces seguidas, con dos
     * identidades distintas, nada adelantado durante 3 min (antes 15: una sola respuesta mala frenaba
     * la cola un cuarto de hora). Lo que el usuario toca sigue intentándose. Un cambio de red o
     * cualquier audio conseguido lo levanta.
     */
    static final long BLOCKED_BACKOFF_MS = 3L * 60_000L;
    private static volatile long providerBlockedUntil;
    static boolean providerBlockedNow(long now) { return now < providerBlockedUntil; }
    static void noteProviderBlocked(long now) { providerBlockedUntil = now + BLOCKED_BACKOFF_MS; }
    static void clearProviderBlocked() { providerBlockedUntil = 0; }
    /** Registro del teléfono (adb logcat -s OndaAudio): qué ruta dio el audio o por qué falló. */
    static void diag(String message) {
        try { android.util.Log.w("OndaAudio", message); } catch (RuntimeException notOnAndroid) { /* pruebas en el PC */ }
    }
    private static Source resolveUncached(JSONObject track, String backend, boolean requireVerified, boolean optimistic) throws IOException {
        if (!optimistic && !requireVerified && providerBlockedNow(System.currentTimeMillis())) throw AudioFailure.providerBlocked("extract");
        try {
            return resolved(resolveRoutes(track, backend, requireVerified, optimistic));
        } catch (AudioFailure failure) {
            if (!"AUDIO_PROVIDER_BLOCKED".equals(failure.code)) throw failure;
            // Un «no eres un bot» suele ser de la identidad de visitante, no de la red: antes de dar la
            // red por bloqueada se pide la misma canción una vez más con una identidad nueva.
            if (!providerBlockedNow(System.currentTimeMillis()) && retryWithNewIdentity(System.currentTimeMillis())) {
                diag("YouTube rechazó la identidad: se repite la canción con otra antes de frenar");
                try {
                    Source source = resolved(resolveRoutes(track, backend, requireVerified, optimistic));
                    AudioEvents.record("retried", "el reintento con otra identidad trajo la canción");
                    return source;
                }
                catch (AudioFailure again) { if (!"AUDIO_PROVIDER_BLOCKED".equals(again.code)) throw again; failure = again; }
            }
            noteProviderBlocked(System.currentTimeMillis());
            AudioEvents.record("blocked", "red frenada " + (BLOCKED_BACKOFF_MS / 60_000L) + " min; lo que toques se sigue intentando");
            throw failure;
        }
    }
    private static Source resolved(Source source) {
        diag("audio por " + source.resolutionPath + " (" + source.provider + ") en " + source.timing.get("totalMs") + " ms");
        clearProviderBlocked();
        return source;
    }
    /**
     * Tope propio del reintento: no gasta el de {@code identityChanges}, que necesita la comprobación
     * de enlaces cortados (compartirlo dejaba sin identidades a una tanda de descargas). Y con la red
     * ya frenada no se reintenta: cada canción haría el doble de peticiones durante el bloqueo.
     */
    static RequestBudget identityRetries = new RequestBudget(1, 6);
    /** Suelta las identidades guardadas para el reintento, si su tope lo permite. */
    static boolean retryWithNewIdentity(long now) {
        if (!identityRetries.tryTake(now)) return false;
        ExtractorDownloader.forgetVisitors();
        return true;
    }
    private static Source resolveRoutes(JSONObject track, String backend, boolean requireVerified, boolean optimistic) throws IOException {
        String origin = backend == null || backend.isEmpty() ? "" : validateBackend(backend);
        long start = System.nanoTime();
        String videoId = resolveVideo(track, origin);
        String searchPath = takeLastSearchPath();
        long searched = elapsed(start);
        Failures failed = new Failures();
        // Cuando YouTube ya respondió «confirma que no eres un bot», las demás rutas del teléfono
        // salen por la misma IP y reciben lo mismo: antes eran ~7 peticiones (y ~3,5 s) por
        // intento, que además alargan el bloqueo. Se pasa directo a las rutas del servidor.
        boolean blocked = false;
        // Ahorro de datos: primero el stream de menor bitrate; si falla, la ruta normal.
        if (DataSaver.active()) {
            try { return timed(maintainedAudio(videoId, DownloadQuality.LOW), start, searched, "data-saver", searchPath); }
            catch (IOException error) { failed.add("data-saver", error); blocked = isProviderBlocked(error); }
            if (!blocked) {
                try { return timed(NativeYoutube.audio(videoId, DownloadQuality.LOW), start, searched, "data-saver-fallback", searchPath); }
                catch (IOException error) { failed.add("data-saver-fallback", error); blocked = isProviderBlocked(error); }
            }
        }
        if (optimistic && !blocked) {
            try {
                Source result = sourceRace.resolve(() -> firstQuickAudio(videoId), () -> firstMaintainedAudio(videoId), QUICK_HEDGE_MS, 60000);
                return timed(result, start, searched, isQuick(result) ? "quick-unprobed" : "optimistic-unprobed", searchPath);
            } catch (IOException error) { failed.add("optimistic", error); blocked = isProviderBlocked(error); }
        }
        // También en el reintento (requireVerified) y en las precargas: ambos candidatos salen
        // verificados, así un enlace rápido que no abre nunca gana la carrera.
        if (!blocked) {
            Source result = null;
            try {
                result = sourceRace.resolve(() -> verifiedQuickAudio(videoId), () -> maintainedAudio(videoId), QUICK_HEDGE_MS, 60000);
            } catch (IOException error) { failed.add("verified", error); blocked = isProviderBlocked(error); }
            if (result != null && result.verified) {
                java.util.Map<String, Long> timings = new java.util.LinkedHashMap<>(result.timing);
                timings.put("searchMs", searched); timings.put("sourceMs", Math.max(0, elapsed(start) - searched)); timings.put("totalMs", elapsed(start));
                return new Source(result, timings, isQuick(result) ? "quick-probed" : "maintained-probed", searchPath);
            }
        }
        // A failed optimistic Media3 open (or an explicit download) returns to the verified route.
        if (!blocked) {
            try { return timed(maintainedAudio(videoId), start, searched, "maintained-verified", searchPath); }
            catch (IOException error) { failed.add("maintained", error); blocked = isProviderBlocked(error); }
        }
        if (!blocked) {
            try { return timed(NativeYoutube.audio(videoId), start, searched, "legacy-verified-fallback", searchPath); }
            catch (IOException error) { failed.add("legacy", error); }
        }
        if (!origin.isEmpty()) {
            // Las dos rutas del servidor a la vez (antes una tras otra, ~0,4 s + ~0,9 s al fallar).
            try {
                Source result = sourceRace.resolve(() -> backendAudio(origin, "audio", videoId), () -> backendAudio(origin, "stream", videoId), 0, 30000);
                return timed(result, start, searched, "backend-verified-fallback", searchPath);
            } catch (IOException error) { failed.add("backend", error); /* nunca guardar un enlace inválido */ }
        }
        throw failed.result();
    }
    /** Enlace sacado por el servidor (otra IP: sirve cuando YouTube rechaza la del teléfono), ya probado. */
    private static Source backendAudio(String origin, String route, String videoId) throws IOException {
        JSONObject result = json(origin + "/api/yt/" + route + "?videoId=" + videoId + "&fresh=1");
        String url = validateAudioUrl(result.optString("url")); String mime = result.optString("mime");
        if (!isAudioMime(mime)) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "El servidor no devolvió audio.");
        return AudioHttp.verify(new Source(videoId, url, mime.split(";")[0], "backend-" + route, AudioHttp.youtubeHeaders()));
    }
    /** YouTube pidió «confirmar que no eres un bot»: el resto de rutas del teléfono recibirían lo mismo. */
    static boolean isProviderBlocked(Throwable error) {
        for (Throwable cause : AudioFailure.chain(error)) {
            if (cause instanceof AudioFailure && "AUDIO_PROVIDER_BLOCKED".equals(((AudioFailure) cause).code)) return true;
            for (Throwable other : cause.getSuppressed())
                if (other instanceof AudioFailure && "AUDIO_PROVIDER_BLOCKED".equals(((AudioFailure) other).code)) return true;
        }
        return false;
    }
    /**
     * Cuánto se le da a la ruta corta (una petición, ~0,2 s) antes de lanzar también el extractor
     * completo (~1,4 s). Si la corta falla antes, el completo arranca de inmediato.
     */
    static final long QUICK_HEDGE_MS = 900;
    private static boolean isQuick(Source source) { return "newpipe-quick".equals(source.provider); }
    private static Source firstQuickAudio(String videoId) throws IOException {
        long extract = System.nanoTime();
        java.util.List<Source> candidates = YoutubeExtractor.quickAudio(videoId);
        java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(); times.put("extractMs", elapsed(extract));
        return new Source(candidates.get(0), times, "quick-unprobed");
    }
    private static Source verifiedQuickAudio(String videoId) throws IOException {
        long extract = System.nanoTime();
        java.util.List<Source> candidates = YoutubeExtractor.quickAudio(videoId);
        long extractionMs = elapsed(extract);
        AudioFailure failed = new AudioFailure("probe", "AUDIO_NO_STREAM", "No se pudo abrir un audio de esta fuente.");
        long probe = System.nanoTime();
        for (Source candidate : candidates) {
            try {
                Source result = AudioHttp.verify(candidate);
                java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(); times.put("extractMs", extractionMs); times.put("verifyMs", elapsed(probe));
                return new Source(result, times, "quick");
            } catch (IOException error) { failed = AudioFailure.from(error, "probe"); }
        }
        throw failed;
    }
    /** Mejor candidato del extractor mantenido, sin probe (camino optimista). */
    private static Source firstMaintainedAudio(String videoId) throws IOException {
        long extract = System.nanoTime();
        java.util.List<Source> candidates = YoutubeExtractor.audio(videoId);
        if (candidates.isEmpty()) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "Esta fuente no ofrece audio público.");
        java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(); times.put("extractMs", elapsed(extract));
        return new Source(candidates.get(0), times, "maintained-unprobed");
    }
    private static Source maintainedAudio(String videoId, String quality) throws IOException {
        long extract = System.nanoTime();
        java.util.List<Source> candidates = YoutubeExtractor.audio(videoId, quality);
        long extractionMs = elapsed(extract);
        if (candidates.isEmpty()) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "Esta fuente no ofrece ese stream de audio.");
        AudioFailure failed = new AudioFailure("probe", "AUDIO_NO_STREAM", "No se pudo abrir un stream de esta calidad.");
        long probe = System.nanoTime();
        for (Source candidate : candidates) {
            try {
                Source result = AudioHttp.verify(candidate);
                java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(); times.put("extractMs", extractionMs); times.put("verifyMs", elapsed(probe));
                return new Source(result, times, "maintained-quality");
            } catch (IOException error) { failed = AudioFailure.from(error, "probe"); }
        }
        throw failed;
    }
    private static Source maintainedAudio(String videoId) throws IOException {
        long extract = System.nanoTime();
        java.util.List<Source> candidates = YoutubeExtractor.audio(videoId);
        long extractionMs = elapsed(extract);
        if (candidates.isEmpty()) throw new AudioFailure("extract", "AUDIO_NO_STREAM", "Esta fuente no ofrece audio público.");
        AudioFailure failed = new AudioFailure("probe", "AUDIO_NO_STREAM", "No se pudo abrir un audio de esta fuente.");
        long probe = System.nanoTime();
        for (Source candidate : candidates) {
            try {
                Source result = AudioHttp.verify(candidate);
                java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(); times.put("extractMs", extractionMs); times.put("verifyMs", elapsed(probe));
                return new Source(result, times, "maintained");
            } catch (IOException error) { failed = AudioFailure.from(error, "probe"); }
        }
        throw failed;
    }
    private static long elapsed(long start) { return java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start); }
    private static Source timed(Source result, long start, long searchMs, String path, String searchPath) {
        java.util.Map<String, Long> times = new java.util.LinkedHashMap<>(result.timing);
        times.put("searchMs", searchMs); times.put("sourceMs", Math.max(0, elapsed(start) - searchMs)); times.put("totalMs", elapsed(start));
        return new Source(result, times, path, searchPath);
    }
    Source resolveSource(String key) throws IOException { return resolveSource(key, false); }
    Source resolveSource(String key, boolean requireVerified) throws IOException { return resolveSourceWithStatus(key, requireVerified).source; }
    SourceResolution resolveSourceWithStatus(String key, boolean requireVerified) throws IOException {
        return resolveSourceWithStatus(key, requireVerified, false);
    }
    SourceResolution resolveSourceWithStatus(String key, boolean requireVerified, boolean bypassOffline) throws IOException {
        return resolveSourceWithStatus(key, requireVerified, bypassOffline, false);
    }
    SourceResolution resolveSourceWithStatus(String key, boolean requireVerified, boolean bypassOffline, boolean optimistic) throws IOException {
        if (!bypassOffline) {
            File saved = DownloadStore.completedFile(context, key);
            if (saved != null) {
                Source source = new Source("", Uri.fromFile(saved).toString(), "", "offline", Collections.emptyMap());
                lastSource = source; return new SourceResolution(source, false, false);
            }
        }
        JSONObject track = tracks.get(key);
        if (track == null) throw new AudioFailure("queue", "AUDIO_QUEUE", "La canción ya no está en la cola.");
        SourceResolution result = resolveNetworkWithStatus(track, backend, requireVerified, optimistic); lastSource = result.source; return result;
    }
    Uri resolve(String key) throws IOException { return Uri.parse(resolveSource(key).url); }
    static void forgetNetwork(JSONObject track, String backend) {
        if (track == null) return;
        String key = sourceKey(track, backend);
        cache.forget(key); verifiedCache.forget(key); LinkStore.forget(key);
    }
    void forget(String key) { forget(key, false); }
    void forget(String key, boolean rematch) {
        JSONObject track = tracks.get(key);
        if (track == null) return;
        forgetNetwork(track, backend);
        if (rematch) { videoCache.forget(fingerprint(track)); notFoundUntil.remove(fingerprint(track)); if (matches != null) matches.forget(fingerprint(track)); }
    }
}
