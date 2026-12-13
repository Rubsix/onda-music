package app.onda.music;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Contenedor real, no solo la etiqueta MIME enviada por un proveedor. */
final class AudioFile {
    private AudioFile() {}
    static String extension(String mime) {
        String type = mime.toLowerCase(Locale.ROOT).split(";")[0].trim();
        if (type.contains("mp4")) return "m4a";
        if (type.contains("aac")) return "aac";
        if (type.contains("webm")) return "webm";
        if (type.contains("ogg") || type.contains("opus")) return "ogg";
        if (type.contains("flac")) return "flac";
        if (type.contains("wav")) return "wav";
        return "mp3";
    }
    static boolean validHeader(byte[] bytes, int size, String mime) {
        if (bytes == null || size < 12 || bytes.length < size) return false;
        String format = extension(mime);
        String four = new String(bytes, 0, 4, StandardCharsets.US_ASCII);
        if (format.equals("m4a")) return "ftyp".equals(new String(bytes, 4, 4, StandardCharsets.US_ASCII));
        if (format.equals("webm")) return (bytes[0] & 255) == 0x1a && (bytes[1] & 255) == 0x45 && (bytes[2] & 255) == 0xdf && (bytes[3] & 255) == 0xa3;
        if (format.equals("ogg")) return four.equals("OggS");
        if (format.equals("flac")) return four.equals("fLaC");
        if (format.equals("wav")) return four.equals("RIFF") && "WAVE".equals(new String(bytes, 8, 4, StandardCharsets.US_ASCII));
        if (format.equals("aac")) return (bytes[0] & 255) == 0xff && (bytes[1] & 0xf6) == 0xf0;
        return four.startsWith("ID3") || ((bytes[0] & 255) == 0xff && (bytes[1] & 0xe0) == 0xe0);
    }
}
