package app.onda.music;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.media3.common.util.UnstableApi;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

@androidx.annotation.OptIn(markerClass = UnstableApi.class)
public class MainActivity extends BridgeActivity {
    private static final int REQ_MIC = 4211;
    // Petición WebKit aparcada mientras el sistema muestra el diálogo del
    // micrófono: al contestar el usuario se concede o deniega al WebView.
    private PermissionRequest pendingMicRequest;
    // Con ONDA a la vista no se avisa de mensajes del chat: ya se ven en la app.
    private static volatile boolean visible;
    static boolean isVisible() { return visible; }

    @Override public void onResume() {
        super.onResume();
        visible = true;
    }

    @Override public void onPause() {
        super.onPause();
        visible = false;
        ChatCheckWorker.onAppHidden(getApplicationContext());
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(OndaPlugin.class);
        super.onCreate(savedInstanceState);


        // La app (https://onda.local) llama a la API HTTPS de ONDA en otro sitio.
        // Las cookies HttpOnly SameSite=None son la sesión persistente de Spotify;
        // WebView las bloquea por defecto en fetch cross-site salvo habilitar esto.
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(getBridge().getWebView(), true);

        // Con letra grande del sistema, el WebView agranda solo el texto (no el
        // resto del diseño) y la interfaz se descuadra con cortes y scroll
        // lateral. Se respeta la preferencia hasta un tope que el diseño tolera.
        android.webkit.WebSettings webSettings = getBridge().getWebView().getSettings();
        // Wrapped reproduce una banda sonora por lámina en un <audio> local
        // (no en la cola global). Permitir autoplay en la app evita que Android
        // WebView lo silencie al cambiar de tarjeta tras resolver el stream.
        webSettings.setMediaPlaybackRequiresUserGesture(false);
        if (webSettings.getTextZoom() > 110) {
            webSettings.setTextZoom(110);
        }
        // Búsqueda por voz (reconocer la canción que suena): el WebView pide el
        // micrófono y Android lo deniega por defecto. Se concede cuando el
        // permiso del sistema ya está dado y, si no, se solicita primero.
        getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override public void onPermissionRequest(PermissionRequest request) {
                boolean wantsMic = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) wantsMic = true;
                }
                if (!wantsMic) {
                    super.onPermissionRequest(request);
                    return;
                }
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.getResources());
                } else if (pendingMicRequest == null) {
                    pendingMicRequest = request;
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{ Manifest.permission.RECORD_AUDIO },
                        REQ_MIC
                    );
                } else {
                    request.deny();
                }
            }
        });
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_MIC) return;
        PermissionRequest pending = pendingMicRequest;
        pendingMicRequest = null;
        if (pending == null) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            pending.grant(pending.getResources());
        } else {
            pending.deny();
        }
    }
}
