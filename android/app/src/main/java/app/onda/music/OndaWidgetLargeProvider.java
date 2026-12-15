package app.onda.music;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import androidx.media3.common.util.UnstableApi;

/**
 * Widget grande (4x2): portada amplia, título en dos líneas y botones grandes.
 * Comparte el pintado con OndaWidgetProvider; OndaPlaybackService actualiza ambos.
 */
@UnstableApi
public final class OndaWidgetLargeProvider extends AppWidgetProvider {
    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        OndaWidgetProvider.refresh(context, manager, appWidgetIds, R.layout.widget_onda_large);
    }

    @Override public void onEnabled(Context context) { OndaWidgetProvider.forget(); }
    @Override public void onDisabled(Context context) { OndaWidgetProvider.forget(); }
    @Override public void onDeleted(Context context, int[] appWidgetIds) { OndaWidgetProvider.forget(); }
}
