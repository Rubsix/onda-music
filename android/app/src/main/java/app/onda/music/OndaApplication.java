package app.onda.music;
import android.app.Application;
import androidx.annotation.NonNull;
import androidx.work.Configuration;
import java.util.concurrent.Executors;

/** Dos transferencias a la vez: no saturar el teléfono ni el servidor de música. */
public final class OndaApplication extends Application implements Configuration.Provider {
    @androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
    @Override public void onCreate() { super.onCreate(); SongResolver.initialize(this); LabDevices.register(this); }
    @NonNull @Override public Configuration getWorkManagerConfiguration() {
        return new Configuration.Builder().setExecutor(Executors.newFixedThreadPool(2)).build();
    }
}
