package app.onda.music;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.util.List;

import org.junit.Test;

/**
 * El congelamiento de la 1.1.148/149: con YouTube bloqueando la red, Media3 entregaba
 * «PlaybackException → IOException → AudioFailure» y from() le ponía el envoltorio como causa al
 * AudioFailure de dentro. La cadena quedaba circular y onPlayerError giraba para siempre en el
 * hilo principal («la app no responde»).
 */
public class AudioFailureChainTest {
    @Test(timeout = 2000) public void mappingAWrappedFailureNeverClosesACircle() {
        AudioFailure blocked = AudioFailure.providerBlocked("extract");
        IOException media3 = new IOException("Source error", new IOException("open failed", blocked));

        AudioFailure mapped = AudioFailure.from(media3, "playback");

        assertSame("se usa el fallo que ya venía dentro", blocked, mapped);
        assertNotSame("el fallo de dentro no adopta a su envoltorio como causa", media3, blocked.getCause());
        int steps = 0;
        for (Throwable cause = media3; cause != null; cause = cause.getCause()) assertTrue("la cadena termina", ++steps < 10);
        assertTrue(SongResolver.isProviderBlocked(media3));
    }

    @Test(timeout = 2000) public void aNewFailureStillKeepsTheOriginalAsItsCause() {
        IOException timeout = new IOException("wrap", new java.net.SocketTimeoutException("lento"));
        AudioFailure mapped = AudioFailure.from(timeout, "extract");
        assertEquals("AUDIO_TIMEOUT", mapped.code);
        assertSame(timeout, mapped.getCause());
    }

    @Test(timeout = 2000) public void anAlreadyCircularChainIsWalkedOnceAndEnds() {
        IOException outer = new IOException("outer");
        AudioFailure inner = new AudioFailure("search", "AUDIO_NOT_FOUND", "no está");
        outer.initCause(inner);
        inner.initCause(outer); // círculo hecho a propósito

        List<Throwable> chain = AudioFailure.chain(outer);
        assertEquals(2, chain.size());
        assertTrue(AudioFailure.isNotFound(outer));
        assertTrue(DefinitiveFailurePolicy.isDefinitive(outer));
        assertEquals("AUDIO_NOT_FOUND", AudioFailure.from(outer, "playback").code);
        assertTrue(AudioFailure.describe(outer).length() > 0);
    }

    @Test(timeout = 2000) public void aVeryLongChainIsCapped() {
        Throwable error = new IOException("0");
        for (int i = 1; i < 500; i++) error = new IOException(String.valueOf(i), error);
        assertEquals(AudioFailure.MAX_CHAIN, AudioFailure.chain(error).size());
    }
}
