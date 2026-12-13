package app.onda.music;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RectF;
import android.os.SystemClock;
import android.widget.RemoteViews;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;

/**
 * Widget de pantalla de inicio v2: dos caras de contenido en un ViewFlipper
 * (el cambio de canción anima con fundido cruzado), cronómetro en vivo con la
 * posición, transporte completo y botón de Me gusta. Toda actualización sale
 * de OndaPlaybackService (updatePeriodMillis = 0).
 */
@UnstableApi
public final class OndaWidgetProvider extends AppWidgetProvider {
    static final String ACTION_PREV = "app.onda.music.action.WIDGET_PREV";
    static final String ACTION_TOGGLE = "app.onda.music.action.WIDGET_TOGGLE";
    static final String ACTION_NEXT = "app.onda.music.action.WIDGET_NEXT";
    static final String ACTION_LIKE = "app.onda.music.action.WIDGET_LIKE";

    private static final int[] TITLE = {R.id.widget_title_a, R.id.widget_title_b};
    private static final int[] ARTIST = {R.id.widget_artist_a, R.id.widget_artist_b};
    private static final int[] TIME = {R.id.widget_time_a, R.id.widget_time_b};
    private static final int[] ART = {R.id.widget_art_a, R.id.widget_art_b};
    private static final int[] PREV = {R.id.widget_prev_a, R.id.widget_prev_b};
    private static final int[] TOGGLE = {R.id.widget_toggle_a, R.id.widget_toggle_b};
    private static final int[] NEXT = {R.id.widget_next_a, R.id.widget_next_b};
    private static final int[] LIKE = {R.id.widget_like_a, R.id.widget_like_b};

    private static String lastMediaId = "";
    private static int lastContentChild = 0;
    private static String lastWidgetSignature = "";
    private static String lastArtworkMediaId = "";
    private static Bitmap lastArtwork;

    /** IDs cacheados: getAppWidgetIds es una llamada IPC y pushUpdate corre en cada evento del reproductor. */
    private static int[] cachedIds;

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        cachedIds = null;
        lastWidgetSignature = "";
        for (int id : appWidgetIds) manager.updateAppWidget(id, build(context, null, false));
    }

    @Override public void onEnabled(Context context) { cachedIds = null; lastWidgetSignature = ""; }
    @Override public void onDisabled(Context context) { cachedIds = null; lastWidgetSignature = ""; }
    @Override public void onDeleted(Context context, int[] appWidgetIds) { cachedIds = null; }

    /** Lo invoca OndaPlaybackService ante cualquier cambio del reproductor. */
    static void pushUpdate(Context context, Player player, boolean liked) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = cachedIds;
        if (ids == null) ids = cachedIds = manager.getAppWidgetIds(new ComponentName(context, OndaWidgetProvider.class));
        if (ids.length == 0) { lastWidgetSignature = ""; return; }
        MediaItem item = player == null ? null : player.getCurrentMediaItem();
        MediaMetadata metadata = player == null ? null : player.getMediaMetadata();
        String signature = (item == null ? "" : item.mediaId) + "|" + (metadata == null ? "" : metadata.title) + "|" + (metadata == null ? "" : metadata.artist)
                + "|" + (player == null ? Player.STATE_IDLE : player.getPlaybackState())
                + "|" + (player != null && player.isPlaying()) + "|" + liked;
        if (signature.equals(lastWidgetSignature)) return;
        RemoteViews views = build(context, player, liked);
        for (int id : ids) manager.updateAppWidget(id, views);
        lastWidgetSignature = signature;
    }

    private static RemoteViews build(Context context, Player player, boolean liked) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_onda);
        Intent open = new Intent(context, MainActivity.class);
        views.setOnClickPendingIntent(R.id.widget_root,
                PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        if (player == null || player.getMediaItemCount() == 0) {
            lastMediaId = "";
            views.setDisplayedChild(R.id.widget_flipper, 2);
            return views;
        }

        MediaItem item = player.getCurrentMediaItem();
        String mediaId = item == null ? "" : item.mediaId;
        // Alternar entre las dos caras: el flip anima el cambio de canción.
        if (!mediaId.equals(lastMediaId)) {
            lastMediaId = mediaId;
            lastContentChild = 1 - lastContentChild;
        }
        views.setDisplayedChild(R.id.widget_flipper, lastContentChild);
        int i = lastContentChild;

        MediaMetadata meta = player.getMediaMetadata();
        CharSequence title = meta.title != null && meta.title.length() > 0 ? meta.title : "ONDA";
        boolean playing = player.isPlaying();
        long base = SystemClock.elapsedRealtime() - Math.max(0, player.getCurrentPosition());

        views.setTextViewText(TITLE[i], title);
        views.setTextViewText(ARTIST[i], meta.artist != null ? meta.artist : "");
        views.setChronometer(TIME[i], base, null, playing);
        views.setImageViewResource(TOGGLE[i], playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        views.setImageViewResource(LIKE[i], liked ? R.drawable.ic_heart_filled : R.drawable.ic_heart_outline);
        Bitmap art = artwork(mediaId, meta.artworkData);
        if (art != null) views.setImageViewBitmap(ART[i], art);
        else views.setImageViewResource(ART[i], R.mipmap.ic_launcher);

        views.setOnClickPendingIntent(PREV[i], service(context, ACTION_PREV, 1));
        views.setOnClickPendingIntent(TOGGLE[i], service(context, ACTION_TOGGLE, 2));
        views.setOnClickPendingIntent(NEXT[i], service(context, ACTION_NEXT, 3));
        views.setOnClickPendingIntent(LIKE[i], service(context, ACTION_LIKE, 4));
        return views;
    }

    private static PendingIntent service(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, OndaPlaybackService.class).setAction(action);
        return PendingIntent.getService(context, requestCode, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static Bitmap artwork(String mediaId, byte[] data) {
        if (mediaId.equals(lastArtworkMediaId) && (lastArtwork != null || data == null)) return lastArtwork;
        lastArtworkMediaId = mediaId;
        lastArtwork = null;
        if (data == null) return null;
        Bitmap decoded = BitmapFactory.decodeByteArray(data, 0, data.length);
        if (decoded != null) {
            lastArtwork = rounded(decoded);
            decoded.recycle();
        }
        return lastArtwork;
    }

    /** Portada redimensionada y cacheada: decodificar portadas grandes en cada evento del reproductor bloqueaba el hilo principal. */
    private static Bitmap rounded(Bitmap src) {
        final int size = 256;
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setColor(0xFFFFFFFF);
        float radius = size * 0.18f;
        canvas.drawRoundRect(new RectF(0, 0, size, size), radius, radius, paint);
        paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
        canvas.drawBitmap(src, null, new RectF(0, 0, size, size), paint);
        return out;
    }
}
