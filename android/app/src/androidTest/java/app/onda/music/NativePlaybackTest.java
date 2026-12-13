package app.onda.music;

import android.os.Handler;
import android.os.Looper;
import androidx.annotation.OptIn;
import androidx.lifecycle.Lifecycle;
import androidx.media3.common.util.UnstableApi;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.junit.Assert.*;

/** Prueba real en Android: commit de descarga -> archivo privado -> Media3 -> segundo plano. */
@RunWith(AndroidJUnit4.class)
@OptIn(markerClass = UnstableApi.class)
public class NativePlaybackTest {
    @Test public void signatureInterpreterRunsInsideAndroid() {
        assertEquals("dcba", org.schabi.newpipe.extractor.utils.JavaScript.run("function signature(s) { return s.split('').reverse().join(''); }", "signature", "abcd"));
    }
    @Test public void downloadedWavePlaysWhenTheWebViewIsBackgrounded() throws Exception {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String key = "native-smoke:" + UUID.randomUUID(); String generation = UUID.randomUUID().toString();
        JSONObject track = new JSONObject().put("key", key).put("title", "Prueba de audio local").put("artists", new JSONArray()).put("durationMs", 4000);
        byte[] wav = wave();
        File partial = new File(DownloadStore.directory(context), DownloadStore.hash(key) + ".test.part");
        File target = new File(DownloadStore.directory(context), DownloadStore.hash(key) + ".wav");
        JSONArray playlists = new JSONArray().put(new JSONObject().put("id", "test-playlist").put("name", "Prueba").put("position", 0));
        DownloadStore.put(context, new JSONObject().put("key", key).put("generation", generation).put("track", track).put("playlists", playlists).put("status", "downloading"));
        AudioTransfer.copy(new ByteArrayInputStream(wav), partial, wav.length, "audio/wav", () -> false, (bytes, percent) -> {});
        assertTrue(DownloadStore.complete(context, key, generation, partial, target, "", "audio/wav", wav.length));
        assertNotNull(DownloadStore.completedFile(context, key));
        assertEquals("test-playlist", DownloadStore.get(context, key).getJSONArray("playlists").getJSONObject(0).getString("id"));
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            CountDownLatch playing = new CountDownLatch(1); CountDownLatch background = new CountDownLatch(1);
            final String[] failure = { null };
            Handler main = new Handler(Looper.getMainLooper());
            Runnable begin = new Runnable() {
                int attempts;
                @Override public void run() {
                    OndaPlaybackService service = OndaPlaybackService.instance;
                    if (service == null && attempts++ < 100) { main.postDelayed(this, 100); return; }
                    try {
                        if (service == null) throw new IllegalStateException("Servicio no iniciado");
                        service.control("autoplay", 0);
                        service.setPlaybackParameters(1.25, 3.0);
                        JSONObject tuning = service.snapshot(false);
                        assertEquals(1.25, tuning.getDouble("playbackSpeed"), 0.001);
                        assertEquals(3.0, tuning.getDouble("pitchSemitones"), 0.001);
                        service.setQueue(new JSONArray().put(track), 0, 0, true, "", "native-test");
                        main.post(new Runnable() {
                            int checks;
                            @Override public void run() {
                                JSONObject state = service.snapshot(false);
                                if (!state.isNull("error")) { failure[0] = state.optString("error"); playing.countDown(); background.countDown(); return; }
                                long position = state.optLong("positionMs");
                                if (position >= 300 && !state.optBoolean("paused")) playing.countDown();
                                if (position >= 1800 && !state.optBoolean("paused")) { background.countDown(); return; }
                                if (checks++ < 150) main.postDelayed(this, 100);
                            }
                        });
                    } catch (Exception error) { failure[0] = error.getClass().getSimpleName(); playing.countDown(); background.countDown(); }
                }
            };
            main.post(begin);
            assertTrue("Media3 no arrancó", playing.await(20, TimeUnit.SECONDS));
            assertNull(failure[0]);
            scenario.moveToState(Lifecycle.State.CREATED);
            assertTrue("El audio se detuvo al ocultar la interfaz", background.await(15, TimeUnit.SECONDS));
            assertNull(failure[0]);
            JSONObject[] jamPayload = { null };
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                OndaPlaybackService current = OndaPlaybackService.instance;
                try {
                    if (current == null) throw new IllegalStateException("Servicio no iniciado");
                    jamPayload[0] = current.jamHeartbeatPayload("ABC123", "native-test-host-token-123456");
                } catch (Exception error) { failure[0] = error.getClass().getSimpleName(); }
            });
            assertNull(failure[0]);
            assertNotNull("El servicio nativo no generó el snapshot de Jam", jamPayload[0]);
            assertEquals("heartbeat", jamPayload[0].getString("action"));
            assertEquals("ABC123", jamPayload[0].getString("code"));
            assertEquals(key, jamPayload[0].getJSONObject("track").getString("key"));
            assertEquals(key, jamPayload[0].getJSONArray("queue").getJSONObject(0).getString("key"));
            assertTrue("El latido debe conservar la posición real de Media3", jamPayload[0].getLong("positionMs") > 0);
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                if (OndaPlaybackService.instance != null) {
                    OndaPlaybackService.instance.control("pause", 0);
                    OndaPlaybackService.instance.setPlaybackParameters(1.0, 0.0);
                }
            });
        } finally {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                if (OndaPlaybackService.instance != null) OndaPlaybackService.instance.setPlaybackParameters(1.0, 0.0);
            });
            DownloadStore.remove(context, key); partial.delete();
        }
    }
    private byte[] wave() {
        int sampleRate = 22050, samples = sampleRate * 4, data = samples * 2;
        ByteBuffer buffer = ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(36 + data);
        buffer.put("WAVEfmt ".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1).putShort((short) 1);
        buffer.putInt(sampleRate).putInt(sampleRate * 2).putShort((short) 2).putShort((short) 16);
        buffer.put("data".getBytes(java.nio.charset.StandardCharsets.US_ASCII)).putInt(data);
        for (int i = 0; i < samples; i++) buffer.putShort((short) (Math.sin(i * 2 * Math.PI * 440 / sampleRate) * 1000));
        return buffer.array();
    }
}
