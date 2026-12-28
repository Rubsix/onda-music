package app.onda.music;

import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

/** Peticiones NewPipe en el teléfono. No comparte CookieManager ni sesiones Spotify. */
final class ExtractorDownloader extends Downloader {
    interface Connections { HttpURLConnection open(URL url) throws IOException; }
    private final Connections connections;
    ExtractorDownloader() { this(url -> (HttpURLConnection) url.openConnection()); }
    ExtractorDownloader(Connections connections) { this.connections = connections; }
    /**
     * NewPipe pide una identidad de visitante («visitor_id») antes de CADA petición de player: 3
     * de los 7 viajes por canción. Es la misma identidad anónima durante horas, así que se guarda
     * por cliente (VISIONOS, ANDROID, WEB…) una hora y se descarta si YouTube deja de aceptarla
     * o al cambiar de red.
     */
    static final long VISITOR_TTL_MS = 60L * 60_000L;
    private static final java.util.concurrent.ConcurrentHashMap<String, CachedVisitor> visitors = new java.util.concurrent.ConcurrentHashMap<>();
    static final class CachedVisitor {
        final Response response; final long expiresAt;
        /** Ya se comprobó que sus enlaces bajan enteros. */
        volatile boolean proven;
        /** Comprobaciones sin respuesta clara: tras {@link YoutubeExtractor#UNCLEAR_CHECKS} se deja de preguntar. */
        final java.util.concurrent.atomic.AtomicInteger unclear = new java.util.concurrent.atomic.AtomicInteger();
        CachedVisitor(Response response, long expiresAt) { this.response = response; this.expiresAt = expiresAt; }
    }
    static void forgetVisitors() { visitors.clear(); }
    /** Identidad en uso para pedir el audio (cliente VISIONOS), o null si no hay ninguna vigente. */
    static CachedVisitor audioIdentity() {
        for (Map.Entry<String, CachedVisitor> entry : visitors.entrySet())
            if (entry.getKey().startsWith("VISIONOS|") && entry.getValue().expiresAt > System.currentTimeMillis()) return entry.getValue();
        return null;
    }
    /** Suelta solo esa identidad: otra ruta pudo haber guardado ya una nueva. */
    static void discard(CachedVisitor identity) { visitors.values().remove(identity); }
    private static final java.util.regex.Pattern REASON = java.util.regex.Pattern.compile("\"reason\"\\s*:\\s*\"([^\"]*)\"");
    /** Un video con restricción de edad también responde LOGIN_REQUIRED, pero la identidad sigue sirviendo. */
    static boolean rejectsVisitor(String body) {
        if (body == null || !body.contains("\"playabilityStatus\"") || !body.contains("\"LOGIN_REQUIRED\"")) return false;
        java.util.regex.Matcher reason = REASON.matcher(body);
        return !reason.find() || !AudioFailure.isAgeCheck(reason.group(1));
    }
    /** Clave de caché para una petición «visitor_id» (cliente + versión), o null si no lo es. */
    static String visitorKey(String url, byte[] body) {
        if (url == null || !url.matches("https://(www|music)\\.youtube\\.com/youtubei/v1/visitor_id([?].*)?")) return null;
        String text = body == null ? "" : new String(body, StandardCharsets.UTF_8);
        java.util.regex.Matcher name = java.util.regex.Pattern.compile("\"clientName\"\\s*:\\s*\"([^\"]+)\"").matcher(text);
        java.util.regex.Matcher version = java.util.regex.Pattern.compile("\"clientVersion\"\\s*:\\s*\"([^\"]+)\"").matcher(text);
        if (!name.find()) return null;
        return name.group(1) + "|" + (version.find() ? version.group(1) : "");
    }
    @Override public Response execute(Request request) throws IOException {
        String visitor = visitorKey(request.url(), request.dataToSend());
        if (visitor != null) {
            CachedVisitor cached = visitors.get(visitor);
            if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
                SongResolver.diag("identidad reutilizada " + visitor + ", guardada hace " + (VISITOR_TTL_MS - (cached.expiresAt - System.currentTimeMillis())) / 1000 + " s");
                return cached.response;
            }
        }
        Response response = fetch(request);
        if (visitor != null && response.responseCode() == 200 && response.responseBody().contains("\"visitorData\""))
            visitors.put(visitor, new CachedVisitor(response, System.currentTimeMillis() + VISITOR_TTL_MS));
        // Si YouTube pide verificar la identidad, no se reutiliza: la siguiente petición pide una
        // nueva, como hace NewPipe por defecto (una identidad rechazada no debe quedarse una hora).
        else if (visitor == null && rejectsVisitor(response.responseBody())) {
            SongResolver.diag("YouTube pidió verificar (LOGIN_REQUIRED) en " + request.url().replaceAll("[?].*", "") + "; se descartan las identidades guardadas");
            java.util.regex.Matcher reason = REASON.matcher(response.responseBody());
            AudioEvents.record("refused", "LOGIN_REQUIRED (extractor completo)" + (reason.find() ? ": " + reason.group(1) : " sin motivo"));
            forgetVisitors();
        }
        return response;
    }
    private Response fetch(Request request) throws IOException {
        String url = SongResolver.validateAudioUrl(request.url());
        String method = request.httpMethod();
        byte[] body = request.dataToSend();
        for (int redirect = 0; redirect < 5; redirect++) {
            HttpURLConnection connection = connections.open(new URL(url));
            AudioRequestScope scope = AudioRequestScope.register(connection);
            try {
                connection.setConnectTimeout(6000); connection.setReadTimeout(10000); connection.setInstanceFollowRedirects(false);
                connection.setRequestMethod(method);
                connection.setRequestProperty("User-Agent", AudioHttp.USER_AGENT);
                for (Map.Entry<String, List<String>> header : request.headers().entrySet()) {
                    // El extractor puede aportar sus cookies públicas de consentimiento, nunca las de la app.
                    if (header.getKey().equalsIgnoreCase("Accept-Encoding")) continue;
                    connection.setRequestProperty(header.getKey(), String.join(header.getKey().equalsIgnoreCase("Cookie") ? "; " : ", ", header.getValue()));
                }
                connection.setRequestProperty("Accept-Encoding", "identity");
                if (body != null && body.length > 0) {
                    connection.setDoOutput(true); connection.setFixedLengthStreamingMode(body.length);
                    try (java.io.OutputStream output = connection.getOutputStream()) { output.write(body); }
                }
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400 && status != 304) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new AudioFailure("extract", "AUDIO_REDIRECT", "La fuente devolvió una redirección inválida.");
                    url = SongResolver.validateAudioUrl(new URL(new URL(url), location).toString());
                    if (status == 303 || ((status == 301 || status == 302) && method.equals("POST"))) { method = "GET"; body = null; }
                    continue;
                }
                if (status == 429) throw AudioFailure.http(status, "extract");
                InputStream raw = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
                String text = "";
                if (raw != null && !method.equals("HEAD")) {
                    String encoding = connection.getContentEncoding();
                    InputStream decoded = "gzip".equalsIgnoreCase(encoding) ? new GZIPInputStream(raw) : "deflate".equalsIgnoreCase(encoding) ? new InflaterInputStream(raw) : raw;
                    try (InputStream input = decoded; ByteArrayOutputStream data = new ByteArrayOutputStream()) {
                        byte[] buffer = new byte[8192]; int count;
                        while ((count = input.read(buffer)) != -1) {
                            if (Thread.currentThread().isInterrupted()) throw new java.io.InterruptedIOException();
                            if (data.size() + count > 16 * 1024 * 1024) throw new AudioFailure("extract", "AUDIO_RESPONSE_LIMIT", "La respuesta de música supera el límite permitido.");
                            data.write(buffer, 0, count);
                        }
                        text = data.toString(StandardCharsets.UTF_8.name());
                    }
                } else if (raw != null) raw.close();
                return new Response(status, connection.getResponseMessage(), connection.getHeaderFields(), text, url);
            } finally { connection.disconnect(); AudioRequestScope.release(scope, connection); }
        }
        throw new AudioFailure("extract", "AUDIO_REDIRECT", "Demasiadas redirecciones de la fuente.");
    }
}
