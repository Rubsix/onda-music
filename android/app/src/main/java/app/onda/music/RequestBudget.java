package app.onda.music;

import java.util.ArrayDeque;
import java.util.Iterator;

/**
 * Tope de peticiones adelantadas a YouTube. YouTube trata como bot a una IP que pide muchos videos
 * sin sesión (yt-dlp habla de ~300 por hora) y entonces rechaza TODO lo de esa red un rato, también
 * lo que el usuario toca. Las filas visibles son lo único que crece sin límite al recorrer una lista
 * larga; con este tope se quedan en una parte de ese margen. Lo que se toca no pasa por aquí.
 */
final class RequestBudget {
    static final long MINUTE_MS = 60_000L;
    static final long HOUR_MS = 60L * MINUTE_MS;
    private final int perMinute, perHour;
    private final ArrayDeque<Long> starts = new ArrayDeque<>();

    RequestBudget(int perMinute, int perHour) { this.perMinute = perMinute; this.perHour = perHour; }

    /** true y lo cuenta si cabe una petición más ahora; false si se pasaría del tope por minuto o por hora. */
    synchronized boolean tryTake(long now) {
        while (!starts.isEmpty() && now - starts.peekFirst() >= HOUR_MS) starts.pollFirst();
        if (starts.size() >= perHour) return false;
        int lastMinute = 0;
        for (Iterator<Long> it = starts.descendingIterator(); it.hasNext() && now - it.next() < MINUTE_MS; ) lastMinute++;
        if (lastMinute >= perMinute) return false;
        starts.addLast(now);
        return true;
    }
}
