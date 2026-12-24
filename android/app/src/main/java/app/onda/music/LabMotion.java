package app.onda.music;

import androidx.media3.common.util.UnstableApi;

import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.util.ArrayDeque;

/**
 * Laboratorio · gestos y ritmo con el acelerómetro (sin permisos especiales):
 *  - agitar el teléfono dos veces → siguiente canción; tres veces → la anterior;
 *  - pasar la mano dos veces sobre la pantalla (sensor de proximidad) → pausa o sigue;
 *  - boca abajo sobre la mesa → pausa; al voltearlo (hasta 30 min) → sigue;
 *  - modo correr: cuenta pasos por minuto y los avisa a la app.
 * Solo escucha el sensor mientras el servicio de música existe y hay algo activado.
 */
@UnstableApi
final class LabMotion implements SensorEventListener {
    interface Listener {
        void onCadence(int stepsPerMinute);
        void onGesture(String name);
    }

    static volatile Listener listener;
    private static LabMotion instance;

    private final SensorManager sensors;
    private final Sensor accelerometer;
    private final Sensor proximity;
    private boolean proximityRegistered;
    private final SharedPreferences prefs;
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean registered;

    // Agitar.
    private final GestureRules.ShakeBurst burst = new GestureRules.ShakeBurst();
    private long lastShakeAt;
    private final GestureRules.WaveDetector waveDetector = new GestureRules.WaveDetector();
    // Boca abajo.
    private long faceDownSince, flipPausedAt;
    // Pasos.
    private float smooth = SensorManager.GRAVITY_EARTH, mean = SensorManager.GRAVITY_EARTH, previous = SensorManager.GRAVITY_EARTH;
    private boolean rising;
    private long lastStepAt, lastCadenceAt;
    private final ArrayDeque<Long> steps = new ArrayDeque<>();

    private LabMotion(Context context) {
        Context app = context.getApplicationContext();
        sensors = (SensorManager) app.getSystemService(Context.SENSOR_SERVICE);
        accelerometer = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        proximity = sensors == null ? null : sensors.getDefaultSensor(Sensor.TYPE_PROXIMITY);
        prefs = app.getSharedPreferences("onda-lab", Context.MODE_PRIVATE);
    }

    static synchronized LabMotion get(Context context) {
        if (instance == null) instance = new LabMotion(context);
        return instance;
    }

    void configure(boolean shake, boolean flip, boolean running, boolean shakeBack, boolean wave) {
        prefs.edit().putBoolean("shake", shake).putBoolean("flip", flip).putBoolean("running", running)
                .putBoolean("shakeBack", shakeBack).putBoolean("wave", wave).apply();
        if (!running) steps.clear();
        refresh();
    }

    boolean shake() { return prefs.getBoolean("shake", false); }
    boolean flip() { return prefs.getBoolean("flip", false); }
    boolean running() { return prefs.getBoolean("running", false); }
    boolean shakeBack() { return prefs.getBoolean("shakeBack", false); }
    boolean wave() { return prefs.getBoolean("wave", false); }
    boolean hasProximity() { return proximity != null; }

    /** Registra o suelta el sensor según los ajustes y si hay servicio de música. */
    void refresh() {
        main.post(() -> {
            boolean service = OndaPlaybackService.instance != null;
            boolean want = accelerometer != null && service && (shake() || shakeBack() || flip() || running());
            if (want && !registered) registered = sensors.registerListener(this, accelerometer, SensorManager.SENSOR_DELAY_GAME, main);
            else if (!want && registered) { sensors.unregisterListener(this, accelerometer); registered = false; }
            boolean wantProximity = proximity != null && service && wave();
            if (wantProximity && !proximityRegistered) proximityRegistered = sensors.registerListener(this, proximity, SensorManager.SENSOR_DELAY_NORMAL, main);
            else if (!wantProximity && proximityRegistered) { sensors.unregisterListener(this, proximity); proximityRegistered = false; }
        });
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    @Override public void onSensorChanged(SensorEvent event) {
        long now = SystemClock.elapsedRealtime();
        if (event.sensor.getType() == Sensor.TYPE_PROXIMITY) {
            boolean near = event.values[0] < Math.min(3f, event.sensor.getMaximumRange());
            if (waveDetector.proximity(near, now)) toggleByWave();
            return;
        }
        float x = event.values[0], y = event.values[1], z = event.values[2];
        float magnitude = (float) Math.sqrt(x * x + y * y + z * z);
        boolean running = running();
        if (flip()) detectFlip(x, y, z, now);
        // Al correr el teléfono se sacude a cada paso: no confundirlo con «agitar».
        if ((shake() || shakeBack()) && !running) detectShake(magnitude, now);
        if (running) detectStep(magnitude, now);
    }

    private void detectShake(float magnitude, long now) {
        if (now - lastShakeAt < 1_500) return;
        if (magnitude / SensorManager.GRAVITY_EARTH >= 2.7f) burst.spike(now);
        int hits = burst.settle(now);
        if (hits < 2) return;
        lastShakeAt = now;
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service == null || !service.labHasQueue()) return;
        if (hits >= 3 && shakeBack()) {
            service.control("previous", 0);
            emit("shakeBack");
        } else if (shake()) {
            service.control("next", 0);
            emit("shake");
        }
    }

    private void toggleByWave() {
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service == null || !service.labHasQueue() || faceDownSince != 0) return;
        boolean playing = service.labIsPlaying();
        service.control(playing ? "pause" : "play", 0);
        emit(playing ? "wavePause" : "waveResume");
    }

    private void detectFlip(float x, float y, float z, long now) {
        OndaPlaybackService service = OndaPlaybackService.instance;
        if (service == null) return;
        boolean faceDown = z < -8.2f && Math.abs(x) < 3f && Math.abs(y) < 3f;
        if (faceDown) {
            if (faceDownSince == 0) faceDownSince = now;
            if (now - faceDownSince > 1_200 && flipPausedAt == 0 && service.labIsPlaying()) {
                service.control("pause", 0);
                flipPausedAt = now;
                emit("flipPause");
            }
            return;
        }
        faceDownSince = 0;
        if (flipPausedAt != 0 && z > 6.5f) {
            boolean recent = now - flipPausedAt < 30 * 60_000L;
            flipPausedAt = 0;
            if (recent && !service.labIsPlaying()) {
                service.control("play", 0);
                emit("flipResume");
            }
        }
    }

    /** Pico de la aceleración suavizada sobre su media = un paso (máx. ~230 pasos/min). */
    private void detectStep(float magnitude, long now) {
        smooth += 0.25f * (magnitude - smooth);
        mean += 0.02f * (smooth - mean);
        boolean nowRising = smooth > previous;
        if (rising && !nowRising && smooth > mean + 1.1f && now - lastStepAt > 260) {
            lastStepAt = now;
            steps.addLast(now);
        }
        rising = nowRising;
        previous = smooth;
        while (!steps.isEmpty() && now - steps.peekFirst() > 10_000) steps.removeFirst();
        if (now - lastCadenceAt >= 2_000) {
            lastCadenceAt = now;
            Listener current = listener;
            if (current != null) current.onCadence(steps.size() * 6);
        }
    }

    private void emit(String name) {
        Listener current = listener;
        if (current != null) current.onGesture(name);
    }
}
