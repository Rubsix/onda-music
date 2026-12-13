package app.onda.music;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Transferencia real probada sin Android: no confundir un 206 parcial con archivo completo. */
final class AudioTransfer {
    static final long MAX_BYTES = 200L * 1024 * 1024;
    interface Cancelled { boolean get(); }
    interface Progress { void update(long bytes, int percentage) throws IOException; }
    private AudioTransfer() {}
    static long expectedLength(int status, String contentRange, long length) throws IOException {
        if (status != 200 && status != 206) throw AudioFailure.http(status, "download");
        if (status == 206) {
            Matcher match = Pattern.compile("bytes 0-([0-9]+)/([0-9]+)").matcher(contentRange == null ? "" : contentRange.trim());
            if (!match.matches()) throw new AudioFailure("download", "AUDIO_PARTIAL_RESPONSE", "El proveedor solo devolvió una parte del audio.");
            try {
                long end = Long.parseLong(match.group(1)), total = Long.parseLong(match.group(2));
                if (end == Long.MAX_VALUE || end + 1 != total || total <= 0 || (length > 0 && length != total)) throw new NumberFormatException();
                length = total;
            } catch (NumberFormatException invalid) { throw new AudioFailure("download", "AUDIO_PARTIAL_RESPONSE", "El proveedor devolvió un archivo de audio incompleto."); }
        }
        if (length > MAX_BYTES) throw new AudioFailure("download", "AUDIO_SIZE_LIMIT", "El archivo supera el límite de 200 MB por canción.");
        return length;
    }
    static long copy(InputStream input, File partial, long expected, String mime, Cancelled cancelled, Progress progress) throws IOException {
        long bytes = 0, last = 0;
        try (FileOutputStream output = new FileOutputStream(partial)) {
            byte[] buffer = new byte[64 * 1024]; int count;
            while ((count = input.read(buffer)) != -1) {
                if (cancelled.get()) throw new AudioFailure("download", "AUDIO_CANCELLED", "Descarga cancelada.");
                bytes += count;
                if (bytes > MAX_BYTES) throw new AudioFailure("download", "AUDIO_SIZE_LIMIT", "El archivo supera el límite de 200 MB.");
                output.write(buffer, 0, count);
                long now = System.currentTimeMillis();
                if (now - last >= 750) { progress.update(bytes, expected > 0 ? (int) Math.min(99, bytes * 100 / expected) : 0); last = now; }
            }
            output.flush(); output.getFD().sync();
        }
        if (cancelled.get()) throw new AudioFailure("download", "AUDIO_CANCELLED", "Descarga cancelada.");
        if (bytes < 1024 || (expected > 0 && bytes != expected)) throw new AudioFailure("download", "AUDIO_INCOMPLETE", "La descarga está vacía o incompleta.");
        try (FileInputStream verify = new FileInputStream(partial)) {
            byte[] header = new byte[32]; int size = verify.read(header);
            if (!AudioFile.validHeader(header, size, mime)) throw new AudioFailure("download", "AUDIO_INVALID_BODY", "La fuente devolvió una página o un archivo que no es audio.");
        }
        return bytes;
    }
}
