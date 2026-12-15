package app.onda.music;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.DeviceInfo;
import androidx.media3.common.FlagSet;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Metadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Reproductor que ven la sesión multimedia, Android Auto y la notificación.
 *
 * <ul>
 *   <li>Anterior/siguiente siempre disponibles: así Android Auto no reacomoda los
 *   botones según haya o no una canción siguiente en la cola (pasaba sin internet).
 *   ONDA decide qué hacer (radio, reintentos, saltar ocultas).</li>
 *   <li>Metadatos de la canción con la «portada con letra» cuando está activa.</li>
 *   <li>Lo que Android Auto elige reproducir pasa por la cola de ONDA.</li>
 * </ul>
 */
@UnstableApi
final class CarSessionPlayer extends ForwardingPlayer {
    interface Hooks {
        void next();
        void previous();
        /** Metadatos a mostrar en lugar de los de la canción, o null. */
        @Nullable MediaMetadata metadataOverride(@Nullable MediaItem current);
        /** true si ONDA se encargó de cargar estos elementos en su cola. */
        boolean setQueueFromController(List<MediaItem> items, int startIndex, long startPositionMs);
    }

    private static final int[] ALWAYS_AVAILABLE = {
            COMMAND_SEEK_TO_NEXT, COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
            COMMAND_SEEK_TO_PREVIOUS, COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
    };

    private final Hooks hooks;
    private final Map<Player.Listener, Relay> relays = new HashMap<>();

    CarSessionPlayer(Player player, Hooks hooks) {
        super(player);
        this.hooks = hooks;
    }

    Commands augment(Commands base) {
        if (getWrappedPlayer().getMediaItemCount() == 0) return base;
        return base.buildUpon().addAll(ALWAYS_AVAILABLE).build();
    }

    @NonNull @Override public Commands getAvailableCommands() { return augment(super.getAvailableCommands()); }

    @Override public boolean isCommandAvailable(int command) {
        if (getWrappedPlayer().getMediaItemCount() > 0) for (int always : ALWAYS_AVAILABLE) if (always == command) return true;
        return super.isCommandAvailable(command);
    }

    @Override public void seekToNext() { hooks.next(); }
    @Override public void seekToNextMediaItem() { hooks.next(); }
    @Override public void seekToPrevious() { hooks.previous(); }
    @Override public void seekToPreviousMediaItem() { hooks.previous(); }

    @NonNull @Override public MediaMetadata getMediaMetadata() {
        MediaMetadata override = hooks.metadataOverride(getWrappedPlayer().getCurrentMediaItem());
        return override != null ? override : super.getMediaMetadata();
    }

    @Override public void setMediaItems(@NonNull List<MediaItem> mediaItems) {
        if (!hooks.setQueueFromController(mediaItems, 0, 0)) super.setMediaItems(mediaItems);
    }
    @Override public void setMediaItems(@NonNull List<MediaItem> mediaItems, boolean resetPosition) {
        if (!hooks.setQueueFromController(mediaItems, 0, 0)) super.setMediaItems(mediaItems, resetPosition);
    }
    @Override public void setMediaItems(@NonNull List<MediaItem> mediaItems, int startIndex, long startPositionMs) {
        if (!hooks.setQueueFromController(mediaItems, startIndex, startPositionMs)) super.setMediaItems(mediaItems, startIndex, startPositionMs);
    }

    @Override public void addListener(@NonNull Player.Listener listener) {
        if (relays.containsKey(listener)) return;
        Relay relay = new Relay(listener);
        relays.put(listener, relay);
        getWrappedPlayer().addListener(relay);
    }

    @Override public void removeListener(@NonNull Player.Listener listener) {
        Relay relay = relays.remove(listener);
        if (relay != null) getWrappedPlayer().removeListener(relay);
    }

    /** Avisa a la sesión (y a Android Auto) de que cambió la portada/letra mostrada. */
    void dispatchMetadataChanged() {
        MediaMetadata metadata = getMediaMetadata();
        Events events = new Events(new FlagSet.Builder().add(EVENT_MEDIA_METADATA_CHANGED).build());
        for (Relay relay : new ArrayList<>(relays.values())) {
            relay.target.onMediaMetadataChanged(metadata);
            relay.target.onEvents(this, events);
        }
    }

    /** Suelta los oyentes del reproductor real al dejar de usar este envoltorio. */
    void detach() {
        for (Relay relay : relays.values()) getWrappedPlayer().removeListener(relay);
        relays.clear();
    }

    /** Reenvía todos los eventos, presentándose como este envoltorio. */
    @SuppressWarnings("deprecation")
    private final class Relay implements Player.Listener {
        final Player.Listener target;
        Relay(Player.Listener target) { this.target = target; }

        @Override public void onEvents(@NonNull Player player, @NonNull Events events) { target.onEvents(CarSessionPlayer.this, events); }
        @Override public void onTimelineChanged(@NonNull Timeline timeline, int reason) { target.onTimelineChanged(timeline, reason); }
        @Override public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) { target.onMediaItemTransition(mediaItem, reason); }
        @Override public void onTracksChanged(@NonNull Tracks tracks) { target.onTracksChanged(tracks); }
        @Override public void onMediaMetadataChanged(@NonNull MediaMetadata mediaMetadata) { target.onMediaMetadataChanged(getMediaMetadata()); }
        @Override public void onPlaylistMetadataChanged(@NonNull MediaMetadata mediaMetadata) { target.onPlaylistMetadataChanged(mediaMetadata); }
        @Override public void onIsLoadingChanged(boolean isLoading) { target.onIsLoadingChanged(isLoading); }
        @Override public void onLoadingChanged(boolean isLoading) { target.onLoadingChanged(isLoading); }
        @Override public void onAvailableCommandsChanged(@NonNull Commands availableCommands) { target.onAvailableCommandsChanged(augment(availableCommands)); }
        @Override public void onTrackSelectionParametersChanged(@NonNull TrackSelectionParameters parameters) { target.onTrackSelectionParametersChanged(parameters); }
        @Override public void onPlayerStateChanged(boolean playWhenReady, int playbackState) { target.onPlayerStateChanged(playWhenReady, playbackState); }
        @Override public void onPlaybackStateChanged(int playbackState) { target.onPlaybackStateChanged(playbackState); }
        @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) { target.onPlayWhenReadyChanged(playWhenReady, reason); }
        @Override public void onPlaybackSuppressionReasonChanged(int reason) { target.onPlaybackSuppressionReasonChanged(reason); }
        @Override public void onIsPlayingChanged(boolean isPlaying) { target.onIsPlayingChanged(isPlaying); }
        @Override public void onRepeatModeChanged(int repeatMode) { target.onRepeatModeChanged(repeatMode); }
        @Override public void onShuffleModeEnabledChanged(boolean enabled) { target.onShuffleModeEnabledChanged(enabled); }
        @Override public void onPlayerError(@NonNull PlaybackException error) { target.onPlayerError(error); }
        @Override public void onPlayerErrorChanged(@Nullable PlaybackException error) { target.onPlayerErrorChanged(error); }
        @Override public void onPositionDiscontinuity(int reason) { target.onPositionDiscontinuity(reason); }
        @Override public void onPositionDiscontinuity(@NonNull PositionInfo oldPosition, @NonNull PositionInfo newPosition, int reason) { target.onPositionDiscontinuity(oldPosition, newPosition, reason); }
        @Override public void onPlaybackParametersChanged(@NonNull PlaybackParameters parameters) { target.onPlaybackParametersChanged(parameters); }
        @Override public void onSeekBackIncrementChanged(long ms) { target.onSeekBackIncrementChanged(ms); }
        @Override public void onSeekForwardIncrementChanged(long ms) { target.onSeekForwardIncrementChanged(ms); }
        @Override public void onMaxSeekToPreviousPositionChanged(long ms) { target.onMaxSeekToPreviousPositionChanged(ms); }
        @Override public void onAudioSessionIdChanged(int audioSessionId) { target.onAudioSessionIdChanged(audioSessionId); }
        @Override public void onAudioAttributesChanged(@NonNull AudioAttributes attributes) { target.onAudioAttributesChanged(attributes); }
        @Override public void onVolumeChanged(float volume) { target.onVolumeChanged(volume); }
        @Override public void onSkipSilenceEnabledChanged(boolean enabled) { target.onSkipSilenceEnabledChanged(enabled); }
        @Override public void onDeviceInfoChanged(@NonNull DeviceInfo deviceInfo) { target.onDeviceInfoChanged(deviceInfo); }
        @Override public void onDeviceVolumeChanged(int volume, boolean muted) { target.onDeviceVolumeChanged(volume, muted); }
        @Override public void onVideoSizeChanged(@NonNull VideoSize videoSize) { target.onVideoSizeChanged(videoSize); }
        @Override public void onSurfaceSizeChanged(int width, int height) { target.onSurfaceSizeChanged(width, height); }
        @Override public void onRenderedFirstFrame() { target.onRenderedFirstFrame(); }
        @Override public void onCues(@NonNull List<Cue> cues) { target.onCues(cues); }
        @Override public void onCues(@NonNull CueGroup cueGroup) { target.onCues(cueGroup); }
        @Override public void onMetadata(@NonNull Metadata metadata) { target.onMetadata(metadata); }
    }
}
