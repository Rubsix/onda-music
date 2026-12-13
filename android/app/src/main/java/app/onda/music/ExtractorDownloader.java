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
    @Override public Response execute(Request request) throws IOException {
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
