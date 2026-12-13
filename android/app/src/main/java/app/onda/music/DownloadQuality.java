package app.onda.music;

import java.util.Locale;

/** Selección de streams existentes para descargas; no convierte ni sintetiza audio. */
final class DownloadQuality {
    static final String LOW = "low";
    static final String STANDARD = "standard";
    static final String HIGH = "high";
    static final String FLAC = "flac";
    private static final long STANDARD_BITRATE = 128_000L;

    private DownloadQuality() {}

    static String normalize(String raw) {
        if (LOW.equals(raw) || STANDARD.equals(raw) || HIGH.equals(raw) || FLAC.equals(raw)) return raw;
        return HIGH;
    }

    /** FLAC is intentionally disabled in the app until a real lossless provider exists. */
    static String normalizeSelectable(String raw) {
        String quality = normalize(raw);
        return FLAC.equals(quality) ? HIGH : quality;
    }

    static boolean isLossless(String mime) {
        String value = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        return value.contains("flac") || value.contains("audio/wav") || value.contains("audio/wave") || value.contains("pcm");
    }

    static boolean supports(String mime, String quality) {
        String value = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        return FLAC.equals(normalize(quality)) ? value.contains("flac") : !isLossless(value);
    }

    /** Negative means stream A should be attempted before stream B. */
    static int compare(long aBitrate, String aMime, long bBitrate, String bMime, String requested) {
        String quality = normalize(requested);
        long a = Math.max(0L, aBitrate);
        long b = Math.max(0L, bBitrate);
        int order;
        if (LOW.equals(quality)) order = Long.compare(a, b);
        else if (STANDARD.equals(quality)) order = Long.compare(Math.abs(a - STANDARD_BITRATE), Math.abs(b - STANDARD_BITRATE));
        else order = Long.compare(b, a);
        if (order != 0) return order;
        return Integer.compare(formatPriority(bMime), formatPriority(aMime));
    }

    private static int formatPriority(String mime) {
        String value = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        if (value.contains("mp4a") || value.contains("m4a") || value.contains("aac") || value.contains("audio/mp4")) return 2;
        if (value.contains("opus") || value.contains("webm") || value.contains("ogg")) return 1;
        return 0;
    }
}
