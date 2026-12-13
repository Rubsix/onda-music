package app.onda.music;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Login explícito en Spotify, en una ventana SIN bridge ni acceso a APIs nativas. */
public final class SpotifyLoginActivity extends AppCompatActivity {
    private static final String LOGIN = "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F";
    private static final Pattern SESSION_COOKIE = Pattern.compile("(?:^|;)\\s*sp_dc=([^;]+)");
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private boolean completed;

    /** Solo limpia datos de Spotify; borrar todas las cookies cerraba ONDA en cada arranque. */
    static void clearAuthData(Runnable after) {
        String[] origins = {
            "https://accounts.spotify.com", "https://open.spotify.com",
            "https://www.spotify.com", "https://spotify.com"
        };
        WebStorage storage = WebStorage.getInstance();
        for (String origin : origins) storage.deleteOrigin(origin);

        CookieManager cookies = CookieManager.getInstance();
        Set<String> names = new LinkedHashSet<>();
        names.add("sp_dc");
        names.add("sp_key");
        for (String origin : origins) {
            String cookieUrl = origin + "/";
            String raw = cookies.getCookie(cookieUrl);
            if (raw == null) continue;
            for (String part : raw.split(";")) {
                int equals = part.indexOf('=');
                if (equals <= 0) continue;
                String name = part.substring(0, equals).trim();
                if (name.matches("[A-Za-z0-9_-]+")) names.add(name);
            }
        }

        List<String[]> removals = new ArrayList<>();
        for (String origin : origins) {
            String cookieUrl = origin + "/";
            for (String name : names) {
                removals.add(new String[] { cookieUrl, name + "=; Max-Age=0; Path=/; Secure" });
                removals.add(new String[] { cookieUrl, name + "=; Max-Age=0; Path=/; Domain=.spotify.com; Secure" });
            }
        }
        if (removals.isEmpty()) {
            cookies.flush();
            if (after != null) after.run();
            return;
        }

        AtomicInteger remaining = new AtomicInteger(removals.size());
        for (String[] removal : removals) {
            cookies.setCookie(removal[0], removal[1], ignored -> {
                if (remaining.decrementAndGet() == 0) {
                    cookies.flush();
                    if (after != null) after.run();
                }
            });
        }
    }
    @SuppressLint("SetJavaScriptEnabled") // Solo la web oficial; este WebView no tiene JavascriptInterface.
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout layout = new LinearLayout(this); layout.setOrientation(LinearLayout.VERTICAL); layout.setBackgroundColor(Color.rgb(18, 18, 18));
        LinearLayout bar = new LinearLayout(this); bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        TextView title = new TextView(this); title.setText("Spotify · iniciar sesión"); title.setTextColor(Color.WHITE); title.setTextSize(17); title.setPadding(16, 12, 8, 12);
        bar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button close = new Button(this); close.setText("Cerrar"); close.setOnClickListener(view -> finishLogin(null)); bar.addView(close);
        layout.addView(bar);
        TextView tip = new TextView(this); tip.setText("Usa tu correo y el código/contraseña de Spotify. Google/Apple pueden rechazar ventanas integradas. Tu sesión se validará en el servidor ONDA que elegiste."); tip.setTextColor(Color.LTGRAY); tip.setTextSize(12); tip.setPadding(16, 4, 16, 12); layout.addView(tip);
        web = new WebView(this); layout.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1)); setContentView(layout);
        ViewCompat.setOnApplyWindowInsetsListener(layout, (view, insets) -> {
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom); return insets;
        });
        web.getSettings().setJavaScriptEnabled(true); web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false); web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.getSettings().setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptCookie(true); CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl(); String host = uri.getHost();
                if ("https".equals(uri.getScheme()) && host != null && (host.equals("spotify.com") || host.endsWith(".spotify.com"))) return false;
                Toast.makeText(SpotifyLoginActivity.this, "Para este acceso usa el correo/código de Spotify o una clave de sesión copiada previamente.", Toast.LENGTH_LONG).show();
                return true; // No abrir dominios ajenos, intents ni URLs con un bridge de autenticación.
            }
            @Override public void onPageFinished(WebView view, String url) { checkCookie(); }
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { if (web.canGoBack()) web.goBack(); else finishLogin(null); }
        });
        clearAuthData(() -> { if (web != null && !completed && !isFinishing()) { web.loadUrl(LOGIN); handler.postDelayed(poll, 400); } });
    }
    private final Runnable poll = new Runnable() {
        @Override public void run() { if (completed) return; checkCookie(); if (!completed) handler.postDelayed(this, 400); }
    };
    private void checkCookie() {
        if (completed) return;
        String raw = CookieManager.getInstance().getCookie("https://open.spotify.com/");
        if (raw == null) return;
        Matcher matcher = SESSION_COOKIE.matcher(raw);
        if (matcher.find() && matcher.group(1).length() >= 20) finishLogin(matcher.group(1));
    }
    private void finishLogin(String spDc) {
        if (completed) return;
        completed = true; handler.removeCallbacks(poll); web.stopLoading(); web.clearCache(true);
        clearAuthData(() -> {
            if (spDc == null) setResult(RESULT_CANCELED);
            else setResult(RESULT_OK, new Intent().putExtra("spDc", spDc));
            finish();
        });
    }
    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (web != null) {
            web.stopLoading(); web.clearCache(true); web.destroy(); web = null;
        }
        if (!completed) clearAuthData(null);
        super.onDestroy();
    }
}
