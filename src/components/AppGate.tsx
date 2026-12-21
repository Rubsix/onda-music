"use client";

import { useEffect, useState } from "react";
import dynamic from "@/lib/lazy-view";
import Login, { SpotifyLogo } from "@/components/Login";
import BootSplash from "@/components/BootSplash";

// La app completa solo se descarga tras el login (code-splitting).
const MusicApp = dynamic(() => import("@/components/MusicApp"), {
  loading: () => (
    <div className="grid min-h-dvh place-items-center bg-canvas">
      <div className="flex flex-col items-center gap-4">
        <SpotifyLogo className="h-12 w-12 animate-pulse text-green" />
        <p className="text-sm text-sub">Cargando tu música…</p>
      </div>
    </div>
  ),
});
import { useOfflineIndex, useOnline } from "@/lib/offline";
import { needsNativeSpotifyReconnect, useClientSession } from "@/lib/session-client";
import { isAndroid } from "@/lib/native";
import { isAndroidBrowser, buildJamAppIntentUri, jamAppOpenAlreadyFellBack } from "@/lib/jam-app-open";
import { normalizeJamCode } from "@/lib/jam-links";

/**
 * Invitación Jam abierta en un NAVEGADOR Android: saltar a la app antes del
 * portón de sesión. JamManager solo se monta dentro de MusicApp (tras login),
 * así que sin esto un invitado sin sesión web nunca salta a la app instalada.
 * El intent:// no depende de que Google haya verificado el dominio; si la app
 * no está instalada, el fallback vuelve aquí con noapp=1 y no se reintenta.
 */
function useJamInviteAppJump(): void {
  useEffect(() => {
    if (typeof window === "undefined" || isAndroid()) return;
    if (!isAndroidBrowser(navigator.userAgent, false)) return;
    let code = "";
    try { code = normalizeJamCode(new URLSearchParams(window.location.search).get("jam")); } catch { return; }
    if (code.length < 4 || jamAppOpenAlreadyFellBack(window.location.search)) return;
    const uri = buildJamAppIntentUri(code, `${window.location.origin}/`);
    if (!uri) return;
    const timer = window.setTimeout(() => { window.location.href = uri; }, 500);
    return () => window.clearTimeout(timer);
  }, []);
}

export default function AppGate({
  serverHasSession,
  forceLogin,
  error,
}: {
  serverHasSession: boolean;
  forceLogin: boolean;
  error: string | null;
}) {
  useJamInviteAppJump();
  const clientSession = useClientSession();
  const saved = useOfflineIndex();
  const online = useOnline();
  const [offlineRequested, setOfflineRequested] = useState(false);
  const [showLoginOverride, setShowLoginOverride] = useState(forceLogin);

  const needsSpotifyReconnect = needsNativeSpotifyReconnect(clientSession, isAndroid());
  const isAuthed =
    !showLoginOverride &&
    !needsSpotifyReconnect &&
    error !== "sesion" &&
    (serverHasSession || Boolean(clientSession));

  /* La animación de inicio se monta ANTES que cualquier pantalla de carga o
     contenido: tapa el «Cargando tu música…» y las playlists mientras la app
     se prepara de fondo. */
  if (offlineRequested || (!online && saved.length > 0 && !showLoginOverride)) {
    return (
      <>
        <BootSplash />
        <MusicApp startOffline onSwitchAccount={() => { setOfflineRequested(false); setShowLoginOverride(true); }} />
      </>
    );
  }

  if (isAuthed) {
    return (
      <>
        <BootSplash />
        <MusicApp
          onSwitchAccount={() => setShowLoginOverride(true)}
        />
      </>
    );
  }

  return (
    <>
      <BootSplash />
      <Login
        error={needsSpotifyReconnect ? "sesion" : error}
        onOffline={saved.length ? () => setOfflineRequested(true) : undefined}
        onLoggedIn={() => setShowLoginOverride(false)}
      />
    </>
  );
}
