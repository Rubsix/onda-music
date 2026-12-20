"use client";

import { apiFetch, getBackendUrl } from "@/lib/backend";

import { motion } from "framer-motion";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronRight,
  Copy,
  Disc3,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  Music2,
  Search,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isAndroid, Onda } from "@/lib/native";
import { setClientSession, type ClientSession } from "@/lib/session-client";
import type { SpotifyUserCandidate } from "@/lib/spotui-engine";

export function SpotifyLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.42 1.56-.299.421-1.02.599-1.56.3z" />
    </svg>
  );
}

const SPOTIFY_LOGIN_URL =
  "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F";
const SPOTIFY_ACCOUNT_URL = "https://www.spotify.com/account/overview/";

/**
 * Bookmarklet: arrástralo a la barra de favoritos y úsalo en open.spotify.com.
 * Al hacer clic copia la clave de sesión sp_dc al portapapeles.
 * No instala nada, no necesita F12, no necesita Premium.
 */
const BOOKMARKLET_HREF =
  "javascript:void((function(){var m=document.cookie.match(/(^|;)\\s*sp_dc\\s*=\\s*([^;]+)/);if(m&&m[2]){try{navigator.clipboard.writeText(m[2]).then(function(){alert('✅ Clave copiada. Vuelve a ONDA y pégala.');});}catch(e){prompt('Copia esta clave:',m[2]);}}else{alert('No hay clave de sesión. Inicia sesión en Spotify primero.');}})());";

type Step = "start" | "bookmarklet" | "choose" | "public";

/** Acepta tanto el valor de sp_dc como una cookie/JSON pegados en el formulario. */
export function extractSpDc(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("[") || value.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(value);
      const cookies = Array.isArray(parsed) ? parsed : [parsed];
      const cookie = cookies.find((item) => item && typeof item === "object" && "name" in item && item.name === "sp_dc" && "value" in item);
      if (cookie && typeof cookie.value === "string") value = cookie.value.trim();
    } catch {
      // Continúa con el formato de cookie en texto.
    }
  }
  const match = value.match(/(?:^|[;,\s"{])sp_dc\s*=\s*"?([^;"\s,}]+)/i);
  if (match?.[1]) return match[1].trim();
  return value.includes(";") || value.includes(",") ? "" : value;
}

export default function Login({
  error,
  onLoggedIn,
  onOffline,
}: {
  error?: string | null;
  onLoggedIn?: (s: ClientSession) => void;
  onOffline?: () => void;
}) {
  const [step, setStep] = useState<Step>("start");
  const [spDcInput, setSpDcInput] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(
    error ? "Tu sesión expiró. Vuelve a iniciar sesión." : null,
  );
  const [candidates, setCandidates] = useState<SpotifyUserCandidate[]>([]);

  const finishWithSession = async (session: ClientSession) => {
    await setClientSession(session);
    onLoggedIn?.(session);
    if (typeof window !== "undefined" && window.location.search) {
      window.history.replaceState(null, "", "/");
    }
  };

  const connectNative = async () => {
    const backend = getBackendUrl();
    setBusy(true); setErrMsg(null);
    try {
      const result = await Onda.beginSpotifyLogin();
      if (result.cancelled || !result.spDc) return;
      if (backend !== getBackendUrl()) throw new Error("El servidor cambió. Vuelve a conectar Spotify.");
      const response = await apiFetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spDc: result.spDc }) });
      const data = await response.json() as { error?: string; session?: ClientSession };
      if (!response.ok || !data.session) throw new Error(data.error || "No se pudo validar tu sesión Spotify.");
      if (backend !== getBackendUrl()) throw new Error("El servidor cambió. Vuelve a conectar Spotify.");
      await finishWithSession({
        ...data.session,
        // El shell ya tiene la clave original. Persistirla en Android aunque el
        // servidor no la refleje en el JSON de respuesta.
        ...(isAndroid() ? { spDc: result.spDc } : {}),
      });
    } catch (error) { setErrMsg(error instanceof Error ? error.message : "No se pudo conectar Spotify."); }
    finally { setBusy(false); }
  };

  /** Conexión completa con la clave de sesión sp_dc. */
  const connectFull = async (e: React.FormEvent) => {
    e.preventDefault();
    const backend = getBackendUrl();
    const clean = spDcInput.trim();
    const nativeSpDc = extractSpDc(clean);
    if (!clean || clean.length < 20) {
      setErrMsg("Pega tu clave de sesión completa (empieza por AQB…).");
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spDc: clean }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: ClientSession;
      };
      if (!res.ok || !data.session) {
        setErrMsg(data.error ?? "No pudimos validar tu clave de sesión.");
        setBusy(false);
        return;
      }
      if (isAndroid() && backend !== getBackendUrl()) throw new Error("El servidor cambió.");
      await finishWithSession({
        ...data.session,
        // En Android, no depender de que el servidor haga eco de la credencial:
        // conservar la que el usuario acaba de validar para siguientes aperturas.
        ...(isAndroid() && nativeSpDc ? { spDc: nativeSpDc } : {}),
      });
    } catch {
      setErrMsg("Error de red. Inténtalo de nuevo.");
      setBusy(false);
    }
  };

  /** Perfil público por usuario/correo (sin clave de sesión). */
  const searchAccount = async (raw: string) => {
    const clean = raw.trim();
    if (!clean) {
      setErrMsg("Escribe tu usuario, correo o enlace de tu perfil de Spotify.");
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: clean }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        chooseProfile?: boolean;
        candidates?: SpotifyUserCandidate[];
        session?: ClientSession;
      };
      if (!res.ok) {
        setErrMsg(data.error ?? "No pudimos encontrar tu cuenta. Inténtalo de nuevo.");
        setBusy(false);
        return;
      }
      if (data.chooseProfile && data.candidates?.length) {
        setCandidates(data.candidates);
        setStep("choose");
        setBusy(false);
        return;
      }
      if (data.session) {
        await finishWithSession(data.session);
        return;
      }
      await finishWithSession({ mode: "guest", userName: clean.split("@")[0] });
    } catch {
      await finishWithSession({ mode: "profile", userId: clean, userName: clean.split("@")[0] });
    }
  };

  const selectCandidate = async (c: SpotifyUserCandidate) => {
    setBusy(true);
    const session: ClientSession = {
      mode: "profile",
      userId: c.id,
      userName: c.displayName,
      userAvatar: c.avatar,
    };
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectUserId: c.id, selectName: c.displayName, selectAvatar: c.avatar }),
      });
    } catch {
      /* seguimos con sesión local */
    }
    await finishWithSession(session);
  };

  const enterGuest = async () => {
    setBusy(true);
    setErrMsg(null);
    await finishWithSession({ mode: "guest", userName: "Invitado" });
    try {
      await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest: true }),
      });
    } catch {
      /* noop */
    }
  };

  const title =
    step === "choose"
      ? "Elige tu cuenta"
      : step === "bookmarklet"
        ? "Conecta tu cuenta de Spotify"
        : step === "public"
          ? "Ver tu perfil público"
          : "Entra a ONDA";

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-y-auto bg-gradient-to-b from-[#1e1e1e] via-[#121212] to-black px-4 py-10">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
        className="w-full max-w-[480px] rounded-2xl bg-[#121212] px-6 py-8 shadow-[0_24px_80px_rgba(0,0,0,0.75)] ring-1 ring-white/10 sm:px-9 sm:py-10"
      >
        {isAndroid() && <button type="button" disabled={busy} onClick={() => window.dispatchEvent(new Event("onda:settings"))} className="mb-4 text-xs font-bold text-sub hover:text-white">Ajustes del servidor</button>}
        {onOffline && <button type="button" onClick={onOffline} className="mb-4 block w-full rounded-full border border-green/40 px-4 py-2.5 text-xs font-bold text-green">Escuchar mis descargas sin iniciar sesión</button>}
        <div className="flex flex-col items-center text-center">
          <SpotifyLogo className="mb-5 h-11 w-11 text-white" />
          <h1 className="text-2xl font-extrabold tracking-tight text-white sm:text-[28px]">{title}</h1>
          <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-sub">
            {step === "choose"
              ? "Encontramos estas cuentas en Spotify. Toca la tuya para entrar:"
              : step === "bookmarklet"
                ? "Conecta una clave de tu propia sesión. No compartas esta credencial."
                : step === "public"
                  ? "Solo tu perfil público de Spotify, sin clave de sesión."
                  : "Tu música, tu cuenta y tu historial, con reproducción gratis."}
          </p>
        </div>

        {errMsg && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-400/30 bg-red-400/10 px-3.5 py-2.5 text-left text-xs text-red-300">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errMsg}</span>
          </div>
        )}

        {/* ================= PANTALLA INICIAL ================= */}
        {step === "start" && (
          <div className="mt-7 space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (isAndroid()) { void connectNative(); return; }
                setStep("bookmarklet");
                setErrMsg(null);
              }}
              className="flex h-12 w-full items-center justify-center gap-2.5 rounded-full bg-green text-[15px] font-extrabold text-black transition-all hover:scale-[1.02] hover:bg-green-hi"
            >
              <SpotifyLogo className="h-5 w-5" />
              {busy ? "Conectando…" : "Iniciar sesión con mi cuenta"}
            </button>
            {isAndroid() && <button type="button" disabled={busy} onClick={() => setStep("bookmarklet")} className="block w-full text-center text-xs font-semibold text-sub underline">Ya tengo una clave de sesión</button>}
            <p className="text-center text-[11px] leading-relaxed text-dim">
              Accede a tus playlists privadas, Me gusta, historial y artistas.
              <br />
              Usas tu cuenta real de Spotify (Google, Apple o correo) sin Premium.
            </p>

            <div className="border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => {
                  setStep("public");
                  setErrMsg(null);
                }}
                className="w-full rounded-full border border-white/20 bg-white/5 py-3 text-sm font-bold text-white transition-colors hover:border-white hover:bg-white/10"
              >
                Ver solo mi perfil público
              </button>
              <p className="mt-2 text-center text-[11px] text-dim">
                Carga tus playlists públicas, sin clave de sesión.
              </p>
            </div>

            <div className="border-t border-white/10 pt-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void enterGuest()}
                className="w-full text-sm font-semibold text-sub transition-colors hover:text-white disabled:opacity-50"
              >
                Entrar ahora sin cuenta →
              </button>
            </div>
          </div>
        )}

        {/* ================= MÉTODO BOOKMARKLET ================= */}
        {step === "bookmarklet" && (
          <div className="mt-6 space-y-3">
            {/* Paso 1: login oficial */}
            <div className="rounded-xl border border-white/10 bg-[#181818] p-4">
              <p className="flex items-start gap-2.5 text-sm font-bold text-white">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-green text-[11px] font-black text-black">
                  1
                </span>
                Inicia sesión en Spotify
              </p>
              <p className="mt-1.5 pl-7.5 text-xs leading-relaxed text-sub">
                Entra a la página oficial de Spotify e inicia sesión con{" "}
                <b className="text-white">Google</b>, <b className="text-white">Apple</b> o tu correo:
              </p>
              <a
                href={SPOTIFY_LOGIN_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-2.5 ml-7.5 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/5 px-4 py-2 text-xs font-bold text-white transition-colors hover:border-white hover:bg-white/10"
              >
                <SpotifyLogo className="h-4 w-4" />
                Abrir Spotify
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            {!isAndroid() && <>
            {/* Paso 2: arrastrar el marcador */}
            <div className="rounded-xl border border-white/10 bg-[#181818] p-4">
              <p className="flex items-start gap-2.5 text-sm font-bold text-white">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-green text-[11px] font-black text-black">
                  2
                </span>
                Arrastra este botón a tu barra de favoritos
              </p>
              <p className="mt-1.5 pl-7.5 text-xs leading-relaxed text-sub">
                Mantén presionado el botón verde de abajo y <b className="text-white">arrástralo</b> a
                tu barra de marcadores (la de arriba del navegador). Solo tienes que hacerlo una vez.
              </p>
              <div className="mt-3 flex justify-center">
                <a
                  href={BOOKMARKLET_HREF}
                  onClick={(e) => {
                    e.preventDefault();
                    setErrMsg(
                      "⚠️ Arrastra el botón a tu barra de favoritos, no hagas clic en él. En móvil: mantén presionado y elige «Añadir a favoritos».",
                    );
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-green px-5 py-2.5 text-sm font-extrabold text-black shadow-lg transition-transform hover:scale-105"
                >
                  <Bookmark className="h-4 w-4" />
                  Copiar clave Spotify
                </a>
              </div>
              <p className="mt-2.5 text-center text-[11px] text-dim">
                👆 <b>Arrastra</b>, no hagas clic. (En móvil: mantén presionado → Añadir a favoritos)
              </p>
            </div>

            </>}
            {/* Paso 3: usar el marcador */}
            <div className="rounded-xl border border-white/10 bg-[#181818] p-4">
              <p className="flex items-start gap-2.5 text-sm font-bold text-white">
                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-green text-[11px] font-black text-black">
                  3
                </span>
                {isAndroid() ? "Pega tu clave de sesión Spotify" : "Úsalo en Spotify y pega aquí la clave"}
              </p>
              <p className="mt-1.5 pl-7.5 text-xs leading-relaxed text-sub">
                {isAndroid() ? "Si ya copiaste sp_dc de tu propia sesión en un navegador de confianza, pégala aquí. También puedes volver y usar el acceso integrado de Spotify; no hace falta instalar extensiones en el teléfono." : <>Vuelve a open.spotify.com. Si el marcador no puede leer la cookie (HttpOnly), usa el método manual de abajo.</>}
              </p>
              <form onSubmit={(e) => void connectFull(e)} className="mt-3 space-y-2.5">
                <div className="flex h-11 items-center gap-2 rounded-full border border-[#727272] bg-[#121212] px-3.5 focus-within:border-green">
                  <Lock className="h-4 w-4 shrink-0 text-sub" />
                  <input
                    type="password" autoComplete="off" autoCapitalize="none"
                    value={spDcInput}
                    onChange={(e) => {
                      setSpDcInput(e.target.value);
                      setErrMsg(null);
                    }}
                    placeholder="Pega aquí tu clave (Ctrl+V)"
                    aria-label="Clave sp_dc de Spotify"
                    spellCheck={false}
                    className="w-full bg-transparent font-mono text-sm text-white outline-none placeholder:font-sans placeholder:text-dim"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black transition-all hover:scale-[1.01] hover:bg-green-hi disabled:opacity-60"
                >
                  {busy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Conectando tu cuenta…
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      Conectar mi cuenta
                    </>
                  )}
                </button>
              </form>
              <p className="mt-2.5 flex items-start gap-1.5 text-[11px] leading-relaxed text-dim">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green" />
                {isAndroid() ? "La sesión se valida en tu servidor HTTPS y se guarda cifrada con Android Keystore. Las cookies de la ventana de acceso se limpian al terminar." : "Se guarda en este navegador. Usa solo un servidor de confianza y trata esta clave como una contraseña."}
              </p>
            </div>

            {/* Alternativa manual */}
            <details className="rounded-xl border border-white/5 bg-[#0e0e0e] p-3 text-xs text-sub">
              <summary className="cursor-pointer font-semibold text-white">
                ¿No puedes usar marcadores? Método manual con extensión
              </summary>
              <p className="mt-2 leading-relaxed">
                Si usas Chrome o Edge, instala la extensión{" "}
                <a
                  href="https://chrome.google.com/webstore/detail/cookie-editor/hlkenndednhfkekhgcdicdfddnkalmdm"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-green hover:underline"
                >
                  Cookie-Editor
                </a>{" "}
                (gratis). Entra a{" "}
                <a
                  href="https://open.spotify.com"
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-green hover:underline"
                >
                  open.spotify.com
                </a>
                , inicia sesión con Google/Apple/correo, abre la extensión, busca la cookie{" "}
                <code className="font-mono text-green-hi">sp_dc</code> y cópiala. Luego pégala arriba.
              </p>
            </details>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  setStep("start");
                  setErrMsg(null);
                }}
                className="flex items-center gap-1.5 text-xs font-semibold text-sub hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Volver
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep("public");
                  setErrMsg(null);
                }}
                className="text-xs font-semibold text-sub hover:text-white"
              >
                ¿Solo perfil público? →
              </button>
            </div>
          </div>
        )}

        {/* ================= PERFIL PÚBLICO ================= */}
        {step === "public" && (
          <div className="mt-7">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void searchAccount(identifier);
              }}
              className="flex gap-2"
            >
              <div className="flex h-11 flex-1 items-center gap-2 rounded-full border border-[#727272] bg-[#121212] px-3.5 focus-within:border-white">
                <Search className="h-4 w-4 shrink-0 text-sub" />
                <input
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    setErrMsg(null);
                  }}
                  placeholder="usuario, correo o link de tu perfil"
                  aria-label="Usuario, correo o enlace de tu perfil de Spotify"
                  autoComplete="username"
                  spellCheck={false}
                  className="w-full bg-transparent text-sm text-white outline-none placeholder:text-dim"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                aria-label="Entrar"
                className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-green px-5 text-sm font-bold text-black transition-all hover:bg-green-hi disabled:opacity-60"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Entrar"}
              </button>
            </form>
            <p className="mt-2.5 text-[11px] leading-relaxed text-dim">
              ¿No sabes tu usuario? En Spotify:{" "}
              <a href={SPOTIFY_ACCOUNT_URL} target="_blank" rel="noreferrer" className="font-semibold text-green hover:underline">
                Cuenta → Nombre de usuario
              </a>
              . Con esta opción solo cargamos tus playlists públicas.
            </p>
            <button
              type="button"
              onClick={() => {
                setStep("bookmarklet");
                setErrMsg(null);
              }}
              className="mt-5 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-sub hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Mejor conecto mi cuenta completa
            </button>
          </div>
        )}

        {/* ================= ELEGIR PERFIL ================= */}
        {step === "choose" && (
          <div className="mt-6">
            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void selectCandidate(c)}
                  className="flex w-full items-center gap-3.5 rounded-xl border border-white/10 bg-[#181818] p-3 text-left transition-all hover:border-green hover:bg-[#242424] disabled:opacity-50"
                >
                  {c.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.avatar} alt={c.displayName} className="h-12 w-12 shrink-0 rounded-full object-cover" />
                  ) : (
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-green/20 text-base font-extrabold text-green">
                      {c.displayName[0]?.toUpperCase() ?? "S"}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-white">{c.displayName}</span>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-sub">
                      <span className="inline-flex items-center gap-1">
                        <Music2 className="h-3 w-3 text-green" />
                        {c.playlistsCount} playlists
                      </span>
                      {c.artistsCount > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Disc3 className="h-3 w-3 text-sub" />
                          {c.artistsCount} artistas
                        </span>
                      )}
                    </span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-sub" />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setStep("public");
                setCandidates([]);
              }}
              className="mt-5 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-sub hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              No es ninguna de estas, buscar otra
            </button>
          </div>
        )}

        {step === "start" && (
          <p className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-dim">
            <ShieldCheck className="h-3.5 w-3.5 text-green" />
            Tu contraseña nunca se escribe aquí: el login ocurre dentro de Spotify.
          </p>
        )}
      </motion.div>
    </div>
  );
}
