package app.onda.music;

import android.content.Context;
import android.media.AudioAttributes;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import androidx.media3.common.util.UnstableApi;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Voz del DJ sin red: síntesis del sistema Android.
 * Guarda la misma promesa que la neuronal (resuelve cuando termina de hablar)
 * y mantiene el idioma/acento aproximado de cada preset de voz.
 */
@UnstableApi
final class LiviNativeTts implements TextToSpeech.OnInitListener {
    interface Done { void onDone(boolean ok); }

    private static final class Pending {
        final String text;
        final Locale locale;
        final Done done;
        Pending(String text, Locale locale, Done done) { this.text = text; this.locale = locale; this.done = done; }
    }

    private final Context context;
    private TextToSpeech tts;
    private boolean initializing;
    private boolean failed;
    private final Deque<Pending> pending = new ArrayDeque<>();
    private final Map<String, Done> inFlight = new HashMap<>();
    private int utteranceSeq;

    LiviNativeTts(Context context) { this.context = context.getApplicationContext(); }

    /** Acento aproximado por preset: coincide con las voces neurales del servidor. */
    static Locale localeForVoice(String voice) {
        if (voice == null) voice = "";
        switch (voice) {
            case "dalia": case "jorge": return Locale.forLanguageTag("es-MX");
            case "elena": return Locale.forLanguageTag("es-AR");
            case "ximena": return Locale.forLanguageTag("es-ES");
            default: return Locale.forLanguageTag("es-CO");
        }
    }

    synchronized void speak(String text, String voice, Done done) {
        if (failed) { done.onDone(false); return; }
        // Solo mantener el anuncio más reciente. Las cuñas atrasadas podían
        // reproducirse sobre otra canción después de que ya cambió la cola.
        clearPending();
        Pending next = new Pending(text, localeForVoice(voice), done);
        if (tts == null) {
            pending.addLast(next);
            if (!initializing) {
                initializing = true;
                try { tts = new TextToSpeech(context, this); }
                catch (Exception error) { failAll(); }
            }
            return;
        }
        stopInFlight();
        speakNow(next);
    }

    @Override public synchronized void onInit(int status) {
        initializing = false;
        if (status != TextToSpeech.SUCCESS || tts == null) { failAll(); return; }
        try {
            // Speech/TTS usage lets Android mix announcements with the music
            // session instead of treating every cuña as a new media player.
            tts.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build());
        } catch (Exception ignored) { /* algunos motores antiguos no aceptan atributos */ }
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String utteranceId) { /* noop */ }
            @Override public void onDone(String utteranceId) { finish(utteranceId, true); }
            @Override public void onError(String utteranceId) { finish(utteranceId, false); }
            @Override public void onStop(String utteranceId, boolean interrupted) { finish(utteranceId, false); }
        });
        while (!pending.isEmpty()) speakNow(pending.removeLast());
    }

    private void speakNow(Pending next) {
        if (tts == null || failed) { next.done.onDone(false); return; }
        Locale locale = next.locale;
        String id = null;
        try {
            if (tts.isLanguageAvailable(locale) < 0) locale = new Locale("es");
            tts.setLanguage(locale);
            tts.setSpeechRate(1.0f);
            tts.setPitch(1.02f);
            id = "livi-" + (++utteranceSeq) + "-" + Math.abs(next.text.hashCode());
            inFlight.put(id, next.done);
            setPlaybackSpeechActive(true);
            // QUEUE_FLUSH prevents an old cuña from lingering into a later song.
            if (tts.speak(next.text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) {
                finish(id, false);
            }
        } catch (Exception error) {
            if (id != null) finish(id, false);
            else next.done.onDone(false);
        }
    }

    synchronized void finish(String utteranceId, boolean ok) {
        Done done = inFlight.remove(utteranceId);
        if (done != null) {
            setPlaybackSpeechActive(false);
            done.onDone(ok);
        }
    }

    private void stopInFlight() {
        final Map<String, Done> remaining = new HashMap<>(inFlight);
        if (remaining.isEmpty()) return;
        inFlight.clear();
        try { if (tts != null) tts.stop(); } catch (Exception ignored) { /* noop */ }
        for (Done done : remaining.values()) {
            setPlaybackSpeechActive(false);
            done.onDone(false);
        }
    }

    synchronized void stop() {
        clearPending();
        stopInFlight();
    }

    synchronized void destroy() {
        clearPending();
        failed = true;
        final Map<String, Done> remaining = new HashMap<>(inFlight);
        inFlight.clear();
        try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Exception ignored) { /* noop */ }
        tts = null;
        for (Done done : remaining.values()) {
            setPlaybackSpeechActive(false);
            done.onDone(false);
        }
    }

    private void clearPending() {
        while (!pending.isEmpty()) pending.removeFirst().done.onDone(false);
    }

    private void failAll() {
        failed = true;
        initializing = false;
        try { if (tts != null) tts.shutdown(); } catch (Exception ignored) { /* noop */ }
        tts = null;
        clearPending();
    }

    private static void setPlaybackSpeechActive(boolean active) {
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service != null) service.setLiviSpeechActive(active);
    }
}
