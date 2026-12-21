package app.onda.music;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Headers, apertura HTTP y validación de rango compartidos por resolución, reproducción, diagnóstico y descarga. */
final class AudioHttp {
    static final String USER_AGENT = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
    static Map<String, String> youtubeHeaders() {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("User-Agent", USER_AGENT); headers.put("Referer", "https://www.youtube.com/"); headers.put("Origin", "https://www.youtube.com");
        return Collections.unmodifiableMap(headers);
    }
    static HttpURLConnection open(String raw, String range, Map<String, String> headers, int connectTimeout, int readTimeout) throws IOException {
        String next = SongResolver.validateAudioUrl(raw);
        for (int redirects = 0; redirects < 5; redirects++) {
            HttpURLConnection connection = (HttpURLConnection) new URL(next).openConnection();
            AudioRequestScope scope = AudioRequestScope.register(connection);
            try {
                connection.setConnectTimeout(connectTimeout); connection.setReadTimeout(readTimeout); connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("User-Agent", USER_AGENT); connection.setRequestProperty("Accept-Encoding", "identity");
                for (Map.Entry<String, String> header : headers.entrySet()) connection.setRequestProperty(header.getKey(), header.getValue());
                if (range != null) connection.setRequestProperty("Range", range);
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new AudioFailure("probe", "AUDIO_REDIRECT", "Redirección de audio inválida.");
                    next = SongResolver.validateAudioUrl(new URL(new URL(next), location).toString());
                    connection.disconnect(); AudioRequestScope.release(scope, connection); continue;
                }
                return connection;
            } catch (IOException error) { connection.disconnect(); AudioRequestScope.release(scope, connection); throw error; }
        }
        throw new AudioFailure("probe", "AUDIO_REDIRECT", "Demasiadas redirecciones del proveedor.");
    }
    static SongResolver.Source verify(SongResolver.Source source) throws IOException {
        // Match Media3/download's open-ended byte range so a tiny closed range cannot mask a broken stream endpoint.
        HttpURLConnection connection = open(source.url, "bytes=0-", source.headers, 5000, 7000);
        try {
            int status = connection.getResponseCode();
            if (status != 200 && status != 206) throw AudioFailure.http(status, "probe");
            String type = connection.getContentType();
            if (type != null && !SongResolver.isAudioMime(type) && !genericMime(type)) throw new AudioFailure("probe", "AUDIO_INVALID_BODY", "La fuente devolvió una página, no audio.");
            try (InputStream input = connection.getInputStream()) {
                byte[] header = new byte[32]; int size = 0, count;
                while (size < header.length && (count = input.read(header, size, header.length - size)) != -1) size += count;
                if (!AudioFile.validHeader(header, size, source.mime)) throw new AudioFailure("probe", "AUDIO_INVALID_BODY", "El enlace no contiene un archivo de audio válido.");
            }
            return source.markVerified();
        } finally { connection.disconnect(); }
    }
    /**
     * ¿YouTube corta este enlace? Con algunas identidades entrega enlaces que abren los primeros
     * bytes y responden 403 en el resto: se pide el último byte. null si no se pudo saber.
     */
    static Boolean cutsOff(SongResolver.Source source) {
        try {
            HttpURLConnection connection = open(source.url, endRange(source.url), source.headers, 2000, 2000);
            try {
                int status = connection.getResponseCode();
                return status == 403 ? Boolean.TRUE : status == 200 || status == 206 ? Boolean.FALSE : null;
            } finally { connection.disconnect(); }
        } catch (IOException unknown) { return null; }
    }
    private static final java.util.regex.Pattern LENGTH = java.util.regex.Pattern.compile("[?&]clen=([0-9]{1,12})(?:&|$)");
    static String endRange(String url) {
        java.util.regex.Matcher length = LENGTH.matcher(url);
        long last = length.find() ? Long.parseLong(length.group(1)) - 1 : -1;
        return last > 0 ? "bytes=" + last + "-" + last : "bytes=0-";
    }
    static boolean genericMime(String type) {
        String mime = type.toLowerCase(java.util.Locale.ROOT).split(";")[0].trim();
        return mime.equals("application/octet-stream") || mime.equals("binary/octet-stream");
    }
}
