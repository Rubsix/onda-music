import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import AppGate from "@/components/AppGate";
import MobileSettings from "@/components/MobileSettings";
import MobileUpdatePrompt from "@/components/MobileUpdatePrompt";
import { initializeBackend, getBackendUrl } from "@/lib/backend";
import { jamCodeFromAndroidUrl } from "@/lib/jam-links";
import { chatFriendFromAndroidUrl, friendCodeFromAndroidUrl } from "@/lib/social-types";
import { giftCodeFromAndroidUrl, partyCodeFromAndroidUrl, sharedTrackFromUrl } from "@/lib/public-web";
import { initializeClientSession } from "@/lib/session-client";
import { initializeConnectivity } from "@/lib/connectivity";
import { initializeDownloads } from "@/lib/downloads";
import { handleAndroidBack } from "@/hooks/useAndroidBack";
import { isAndroid } from "@/lib/native";
import "@/app/globals.css";
import "./styles.css";

function MobileApp() {
  const [settings, setSettings] = useState(isAndroid() && !getBackendUrl());
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const open = () => setSettings(true);
    window.addEventListener("onda:settings", open);
    return () => window.removeEventListener("onda:settings", open);
  }, []);
  return <>
    {(!isAndroid() || getBackendUrl()) && <AppGate key={generation} serverHasSession={false} forceLogin={false} error={new URLSearchParams(location.search).get("error")} />}
    {settings && <MobileSettings required={!getBackendUrl()} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); setGeneration((value) => value + 1); }} />}
    {isAndroid() && getBackendUrl() && <MobileUpdatePrompt key={getBackendUrl()} />}
  </>;
}
async function bootstrap() {
  // Si un init nativo cuelga o rechaza sin internet, la app NO debe quedar en negro:
  // cada promesa tiene su propio guardián y React siempre monta.
  const guard = (p: Promise<unknown>, label: string) =>
    p.catch((error) => console.warn(`[bootstrap] ${label} falló:`, error));
  await guard(initializeBackend(), "backend");
  if (isAndroid()) {
    document.documentElement.dataset.native = "android";
    // Inicializaciones independientes en paralelo: arranque en frío notablemente más rápido.
    await Promise.all([
      guard(initializeClientSession(), "sesión"),
      guard(initializeConnectivity(), "conectividad"),
      guard(initializeDownloads(), "descargas"),
    ]);
    // Atajos del launcher: onda://app/<vista> abre directamente una sección.
    const APP_VIEWS = new Set(["home", "search", "dj", "offline", "liked", "queue"]);
    const handleUrl = (raw: string) => {
      try {
        const u = new URL(raw);
        if (u.protocol === "onda:" && u.hostname === "app") {
          const view = u.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
          if (!APP_VIEWS.has(view)) return;
          // Por si el arranque en frío todavía no monta MusicApp: también se consume en Shell.
          try { sessionStorage.setItem("onda.pending.view", view); } catch { /* noop */ }
          window.dispatchEvent(new CustomEvent("onda:navigate", { detail: view }));
          return;
        }
      } catch {
        return;
      }
      const partyCode = partyCodeFromAndroidUrl(raw);
      if (partyCode) {
        try { sessionStorage.setItem("onda.pending.party", partyCode); } catch { /* noop */ }
        window.dispatchEvent(new CustomEvent("onda:open-party", { detail: partyCode }));
        return;
      }
      const giftCode = giftCodeFromAndroidUrl(raw);
      if (giftCode) {
        try { sessionStorage.setItem("onda.pending.gift", giftCode); } catch { /* noop */ }
        window.dispatchEvent(new CustomEvent("onda:open-gift", { detail: giftCode }));
        return;
      }
      const sharedTrack = sharedTrackFromUrl(raw);
      if (sharedTrack) {
        try { sessionStorage.setItem("onda.pending.track", raw); } catch { /* noop */ }
        history.replaceState(null, "", "/");
        window.dispatchEvent(new CustomEvent("onda:open-track", { detail: raw }));
        return;
      }
      // Aviso de un mensaje nuevo: abre esa conversación.
      const chatFriend = chatFriendFromAndroidUrl(raw);
      if (chatFriend) {
        try { sessionStorage.setItem("onda.pending.chat", chatFriend); } catch { /* noop */ }
        window.dispatchEvent(new CustomEvent("onda:open-chat", { detail: chatFriend }));
        return;
      }
      const friendCode = friendCodeFromAndroidUrl(raw);
      if (friendCode) {
        try { sessionStorage.setItem("onda.pending.friend", friendCode); } catch { /* noop */ }
        window.dispatchEvent(new CustomEvent("onda:add-friend", { detail: friendCode }));
        return;
      }
      const code = jamCodeFromAndroidUrl(raw);
      if (!code) return;
      history.replaceState(null, "", `/?jam=${encodeURIComponent(code)}`);
      window.dispatchEvent(new CustomEvent("onda:join-jam", { detail: code }));
    };
    try {
    const launch = await App.getLaunchUrl();
    if (launch?.url) handleUrl(launch.url);
    await App.addListener("appUrlOpen", ({ url }) => handleUrl(url));
    await App.addListener("backButton", () => {
      if (!handleAndroidBack()) void App.minimizeApp();
    });
    } catch (error) {
      console.warn("[bootstrap] listeners fallaron:", error);
    }
    // Abrir enlaces externos fuera del WebView: jamás cargar sitios ajenos con el bridge nativo.
    document.addEventListener("click", (event) => {
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!link || !/^https?:/.test(link.href)) return;
      if (new URL(link.href).origin === location.origin) return;
      event.preventDefault();
      void Browser.open({ url: link.href }).catch(() => undefined);
    });
  } else {
    // Solo sirve para probar la interfaz compartida en mobile:dev; el APK no usa SW.
    await initializeDownloads();
  }
  createRoot(document.getElementById("root")!).render(<StrictMode><MobileApp /></StrictMode>);
}
void bootstrap().catch(() => {
  // No mostrar excepciones de Keystore ni secretos en pantalla/logs.
  const root = document.getElementById("root")!;
  root.textContent = "No pudimos iniciar ONDA. Cierra la app y vuelve a abrirla. Si persiste, revisa el almacenamiento del dispositivo.";
});
