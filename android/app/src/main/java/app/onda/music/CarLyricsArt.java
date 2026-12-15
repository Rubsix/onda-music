package app.onda.music;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Shader;
import android.graphics.Typeface;

import androidx.annotation.Nullable;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;

/**
 * Dibuja la «portada con letra» que Android Auto muestra en grande: la portada
 * difuminada y oscurecida de fondo, el verso actual grande en el centro y el
 * anterior/siguiente atenuados. Android Auto no admite vistas propias, pero sí
 * la imagen de la canción, y esa imagen es la que cambia con cada verso.
 */
final class CarLyricsArt {
    static final int SIZE = 720;
    private static final int CURRENT_CHARS = 18;
    private static final int SIDE_CHARS = 30;

    private CarLyricsArt() {}

    /** Descarga y reduce la portada para usarla de fondo (null si no hay red o URL). */
    @Nullable static Bitmap loadCover(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(6_000);
            connection.setReadTimeout(8_000);
            if (connection.getResponseCode() != 200) return null;
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (out.size() + read > 4_000_000) return null;
                    out.write(buffer, 0, read);
                }
                byte[] data = out.toByteArray();
                return BitmapFactory.decodeByteArray(data, 0, data.length);
            }
        } catch (Exception error) {
            return null;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /**
     * @param current verso actual; si es null se muestra {@code status} (p. ej. «Letra no disponible»).
     * @return JPEG listo para MediaMetadata.artworkData.
     */
    static byte[] render(@Nullable Bitmap cover, @Nullable String previous, @Nullable String current,
                         @Nullable String next, @Nullable String status, String title, String artist) {
        Bitmap bitmap = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        drawBackground(canvas, cover);

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setShadowLayer(10f, 0f, 3f, Color.argb(200, 0, 0, 0));

        // Cabecera pequeña: de qué canción es la letra.
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        paint.setTextSize(30f);
        paint.setColor(Color.argb(190, 255, 255, 255));
        canvas.drawText(ellipsize(title, 34), SIZE / 2f, 70f, paint);
        paint.setTypeface(Typeface.DEFAULT);
        paint.setTextSize(26f);
        paint.setColor(Color.argb(150, 255, 255, 255));
        canvas.drawText(ellipsize(artist, 40), SIZE / 2f, 108f, paint);

        if (current == null) {
            paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
            paint.setTextSize(52f);
            paint.setColor(Color.WHITE);
            drawBlock(canvas, paint, CarLyrics.wrap(status == null ? "" : status, 20, 3), SIZE / 2f, 64f);
            return encode(bitmap);
        }

        // Verso actual: grande y centrado. Anterior y siguiente: atenuados.
        paint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        paint.setTextSize(58f);
        paint.setColor(Color.WHITE);
        List<String> currentLines = CarLyrics.wrap(current, CURRENT_CHARS, 4);
        float lineHeight = 70f;
        float blockHeight = currentLines.size() * lineHeight;
        float top = SIZE / 2f - blockHeight / 2f + 20f;
        drawBlockFrom(canvas, paint, currentLines, top, lineHeight);

        paint.setTypeface(Typeface.DEFAULT);
        paint.setTextSize(34f);
        paint.setColor(Color.argb(140, 255, 255, 255));
        if (previous != null) {
            List<String> before = CarLyrics.wrap(previous, SIDE_CHARS, 2);
            drawBlockFrom(canvas, paint, before, top - 28f - before.size() * 42f, 42f);
        }
        if (next != null) {
            List<String> after = CarLyrics.wrap(next, SIDE_CHARS, 2);
            drawBlockFrom(canvas, paint, after, top + blockHeight + 34f, 42f);
        }
        return encode(bitmap);
    }

    private static void drawBackground(Canvas canvas, @Nullable Bitmap cover) {
        if (cover != null) {
            // Difuminado barato: reducir mucho y volver a agrandar con filtrado.
            Bitmap tiny = Bitmap.createScaledBitmap(cover, 24, 24, true);
            Bitmap blurred = Bitmap.createScaledBitmap(tiny, SIZE, SIZE, true);
            canvas.drawBitmap(blurred, null, new Rect(0, 0, SIZE, SIZE), new Paint(Paint.FILTER_BITMAP_FLAG));
            tiny.recycle();
            blurred.recycle();
        } else {
            Paint gradient = new Paint();
            gradient.setShader(new LinearGradient(0, 0, SIZE, SIZE, Color.rgb(16, 74, 42), Color.rgb(10, 10, 14), Shader.TileMode.CLAMP));
            canvas.drawRect(0, 0, SIZE, SIZE, gradient);
        }
        canvas.drawColor(Color.argb(150, 0, 0, 0));
    }

    private static void drawBlock(Canvas canvas, Paint paint, List<String> lines, float centerX, float lineHeight) {
        float top = SIZE / 2f - lines.size() * lineHeight / 2f + lineHeight * 0.7f;
        for (int i = 0; i < lines.size(); i++) canvas.drawText(lines.get(i), centerX, top + i * lineHeight, paint);
    }

    private static void drawBlockFrom(Canvas canvas, Paint paint, List<String> lines, float top, float lineHeight) {
        for (int i = 0; i < lines.size(); i++) canvas.drawText(lines.get(i), SIZE / 2f, top + (i + 1) * lineHeight - lineHeight * 0.25f, paint);
    }

    private static String ellipsize(String text, int max) {
        if (text == null) return "";
        return text.length() <= max ? text : text.substring(0, max - 1) + "…";
    }

    private static byte[] encode(Bitmap bitmap) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 86, out);
        bitmap.recycle();
        return out.toByteArray();
    }
}
