package app.onda.music;

import java.io.IOException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import org.schabi.newpipe.extractor.services.youtube.YoutubeJavaScriptPlayerManager;

/** Reutiliza el intérprete mantenido. No acepta DRM ni URLs con firmas sin resolver. */
final class StreamUrlDecoder {
    interface Functions {
        String signature(String videoId, String value) throws Exception;
        String throttle(String videoId, String url) throws Exception;
    }
    private static final Functions FUNCTIONS = new Functions() {
        public String signature(String videoId, String value) throws Exception { return YoutubeJavaScriptPlayerManager.deobfuscateSignature(videoId, value); }
        public String throttle(String videoId, String url) throws Exception { return YoutubeJavaScriptPlayerManager.getUrlWithThrottlingParameterDeobfuscated(videoId, url); }
    };
    static String decode(String id, String direct, String cipher) throws IOException { return decode(id, direct, cipher, FUNCTIONS); }
    static String decode(String id, String direct, String cipher, Functions functions) throws IOException {
        try {
            String url = direct;
            if (url == null || url.isEmpty()) {
                Map<String, String> fields = new HashMap<>();
                if (cipher != null) for (String part : cipher.split("&")) {
                    String[] pair = part.split("=", 2);
                    if (pair.length == 2) fields.put(URLDecoder.decode(pair[0], "UTF-8"), URLDecoder.decode(pair[1], "UTF-8"));
                }
                url = fields.get("url"); String signature = fields.get("s"); String parameter = fields.getOrDefault("sp", "signature");
                if (signature == null || signature.isEmpty() || !parameter.matches("[A-Za-z0-9_]{1,24}")) throw new IOException();
                url = SongResolver.validateAudioUrl(url);
                url += (url.contains("?") ? "&" : "?") + parameter + "=" + URLEncoder.encode(functions.signature(id, signature), StandardCharsets.UTF_8.name());
            }
            return SongResolver.validateAudioUrl(functions.throttle(id, SongResolver.validateAudioUrl(url)));
        } catch (Exception error) { throw new AudioFailure("extract", "AUDIO_SIGNATURE", "No se pudo resolver la firma pública de esta fuente de audio."); }
    }
}
