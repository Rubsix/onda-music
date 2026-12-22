"use client";

import { App } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { ChevronDown, Download, Loader2, PackageCheck, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { apiFetch, getBackendUrl } from "@/lib/backend";
import { isAndroid, Onda } from "@/lib/native";
import { publishAvailableUpdate, registerUpdateOpener } from "@/lib/update-store";
import { parseReleaseNotes, rememberPendingReleaseNotes, takeReleaseNotesFor, type PendingReleaseNotes } from "@/lib/release-notes";

/** Cambios visibles antes de «Ver todas»: el aviso no debe llenar la pantalla. */
export const RELEASE_NOTES_PREVIEW = 3;

/**
 * Novedades en lista: resumen en negrita y cada cambio con su viñeta. Muestra
 * los primeros y se despliega el resto; la lista se desplaza dentro del aviso.
 */
function ReleaseNotesList({ notes }: { notes: string }) {
  const { title, items } = parseReleaseNotes(notes);
  const [expanded, setExpanded] = useState(false);
  if (!title && items.length === 0) return null;
  const hidden = Math.max(0, items.length - RELEASE_NOTES_PREVIEW);
  const shown = expanded ? items : items.slice(0, RELEASE_NOTES_PREVIEW);
  return (
    <div className="mt-3 flex min-h-0 flex-col">
      {title && <p className="text-sm font-bold text-white">{title}</p>}
      {items.length > 0 && (
        <ul data-release-notes className="mt-2 min-h-0 space-y-1.5 overflow-y-auto overscroll-contain pr-1 text-[13px] leading-snug text-sub">
          {shown.map((item, index) => (
            <li key={index} className="flex gap-2"><span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-green" /><span>{item}</span></li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}
          className="mt-2 inline-flex items-center gap-1 self-start rounded-full px-2 py-1 text-xs font-bold text-green hover:bg-white/5">
          {expanded ? "Ver menos" : `Ver todas (${hidden} más)`}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
        </button>
      )}
    </div>
  );
}

interface AndroidUpdateManifest {
  versionCode: number;
  versionName: string;
  sha256: string;
  apkUrl: string;
  notes: string;
}

type UpdatePhase = "idle" | "downloading" | "ready" | "permission" | "installing";

/** Preferencia «Actualizar automáticamente» (encendida por defecto). */
export const AUTO_UPDATE_KEY = "onda.update.auto";
export function getAutoUpdate(): boolean {
  try { return localStorage.getItem(AUTO_UPDATE_KEY) !== "0"; } catch { return true; }
}
export function setAutoUpdate(on: boolean): void {
  try { localStorage.setItem(AUTO_UPDATE_KEY, on ? "1" : "0"); } catch { /* sin almacenamiento */ }
}
const RECHECK_MS = 6 * 60 * 60 * 1000;

async function onUnmeteredNetwork(): Promise<boolean> {
  try {
    const status = await Network.getStatus();
    return status.connected && status.connectionType === "wifi";
  } catch {
    return false;
  }
}

function parseManifest(value: unknown): AndroidUpdateManifest | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Partial<AndroidUpdateManifest> & { configured?: boolean; available?: boolean };
  if (
    data.configured !== true || data.available !== true ||
    !Number.isSafeInteger(data.versionCode) || (data.versionCode ?? 0) < 1 ||
    typeof data.versionName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/.test(data.versionName) ||
    typeof data.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(data.sha256) ||
    typeof data.apkUrl !== "string" || typeof data.notes !== "string"
  ) return null;
  try {
    const url = new URL(data.apkUrl);
    if (url.protocol !== "https:" || url.username || url.password) return null;
  } catch { return null; }
  return {
    versionCode: data.versionCode!,
    versionName: data.versionName,
    sha256: data.sha256.toLowerCase(),
    apkUrl: data.apkUrl,
    notes: data.notes.slice(0, 1200),
  };
}

/** Explica en palabras simples por qué Android no instaló la versión. */
export function installErrorMessage(status: string, message = ""): string {
  if (status === "conflict") return "Android no pudo actualizar encima de la versión instalada (otra firma o una versión en conflicto). Prueba con el instalador del sistema.";
  if (status === "storage") return "No hay espacio suficiente en el teléfono para instalar la actualización.";
  if (status === "incompatible") return "Esta actualización no es compatible con tu teléfono.";
  return `Android no instaló la actualización${message ? ` (${message.slice(0, 120)})` : ""}. Prueba con el instalador del sistema.`;
}

export default function MobileUpdatePrompt() {
  const [update, setUpdate] = useState<AndroidUpdateManifest | null>(null);
  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [progress, setProgress] = useState({ downloadedBytes: 0, totalBytes: 0, progress: -1 });
  const [error, setError] = useState("");
  /** El instalador no apareció: se ofrece el instalador clásico del sistema. */
  const [stuck, setStuck] = useState(false);
  const stuckTimer = useRef<number | null>(null);
  // «Novedades de esta versión»: se muestra una vez al abrir la versión recién instalada.
  const [whatsNew, setWhatsNew] = useState<PendingReleaseNotes | null>(null);
  useEffect(() => {
    if (!isAndroid()) return;
    let alive = true;
    void App.getInfo().then((info) => {
      const current = Number.parseInt(info.build, 10);
      if (!alive || !Number.isSafeInteger(current)) return;
      const notes = takeReleaseNotesFor(current);
      if (notes) setWhatsNew(notes);
    }).catch(() => { /* sin info de la app: no hay novedades que mostrar */ });
    return () => { alive = false; };
  }, []);
  const ignoredVersion = useRef<number | null>(null);
  /** Última versión nueva encontrada, aunque se haya cerrado el aviso («Más tarde»). */
  const latest = useRef<AndroidUpdateManifest | null>(null);
  const activeVersion = useRef<number | null>(null);
  /* Modo automático: descarga en segundo plano (Wi-Fi) y, si Android lo permite,
     instala al salir de la app cuando no está sonando música. */
  const [quiet, setQuiet] = useState(false);
  const [silent, setSilent] = useState(false);
  const autoState = useRef<{ update: AndroidUpdateManifest | null; ready: boolean; silent: boolean; busy: boolean }>({ update: null, ready: false, silent: false, busy: false });

  const checkForUpdate = useCallback(async () => {
    if (!isAndroid() || !getBackendUrl()) return;
    try {
      const appInfo = await App.getInfo();
      const currentVersionCode = Number.parseInt(appInfo.build, 10);
      if (!Number.isSafeInteger(currentVersionCode) || currentVersionCode < 0) return;
      // La copia de prueba (app.onda.music.test) sigue su propio canal.
      const channel = appInfo.id.endsWith(".test") ? "side" : "stable";
      const response = await apiFetch(`/api/mobile/update?currentVersionCode=${currentVersionCode}&channel=${channel}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) return;
      const manifest = parseManifest(await response.json());
      if (!manifest || manifest.versionCode <= currentVersionCode) {
        latest.current = null;
        publishAvailableUpdate(null);
        return;
      }
      // El botón de la barra superior sigue ofreciéndola aunque se haya pospuesto.
      if (latest.current?.versionCode !== manifest.versionCode) latest.current = manifest;
      if (ignoredVersion.current === manifest.versionCode) {
        publishAvailableUpdate({ versionName: manifest.versionName, ready: autoState.current.ready && autoState.current.update?.versionCode === manifest.versionCode });
        return;
      }
      if (activeVersion.current !== manifest.versionCode) {
        activeVersion.current = manifest.versionCode;
        setPhase("idle");
        setProgress({ downloadedBytes: 0, totalBytes: 0, progress: -1 });
        setError("");
      }
      setUpdate(manifest);
      // Se guardan antes de instalar para enseñarlas al abrir la versión nueva.
      rememberPendingReleaseNotes({ versionCode: manifest.versionCode, versionName: manifest.versionName, notes: manifest.notes });
      if (getAutoUpdate() && !autoState.current.busy && !autoState.current.ready && await onUnmeteredNetwork()) {
        autoState.current = { ...autoState.current, update: manifest, busy: true };
        setQuiet(true);
        setPhase("downloading");
        try {
          await Onda.downloadUpdate({ url: manifest.apkUrl, versionCode: manifest.versionCode, versionName: manifest.versionName, sha256: manifest.sha256 });
          const capabilities = await Onda.updateCapabilities().catch(() => ({ silent: false }));
          autoState.current = { update: manifest, ready: true, silent: capabilities.silent, busy: false };
          setSilent(capabilities.silent);
          setPhase("ready");
          // Sin instalación silenciosa: se muestra la ventana para confirmar con un toque.
          if (!capabilities.silent) setQuiet(false);
        } catch {
          autoState.current = { ...autoState.current, busy: false };
          setPhase("idle");
          setQuiet(false);
        }
      }
    } catch {
      // Un backend sin feed configurado no interrumpe el inicio normal de ONDA.
    }
  }, []);

  useEffect(() => {
    if (!isAndroid()) return;
    let alive = true;
    let stateListener: { remove: () => Promise<void> } | undefined;
    let progressListener: { remove: () => Promise<void> } | undefined;

    const initialCheck = window.setTimeout(() => { if (alive) void checkForUpdate(); }, 0);
    const recheck = window.setInterval(() => { if (alive) void checkForUpdate(); }, RECHECK_MS);
    void App.addListener("appStateChange", ({ isActive }) => {
      if (!alive) return;
      const auto = autoState.current;
      if (!isActive && auto.ready && auto.silent && auto.update && getAutoUpdate()) {
        // Al salir de ONDA: si no suena nada, se actualiza sola (Android 12+).
        const pending = auto.update;
        void Onda.getState().then((state) => {
          if (state.playing) return;
          return Onda.installUpdate({ versionCode: pending.versionCode, versionName: pending.versionName, sha256: pending.sha256 });
        }).catch(() => undefined);
        return;
      }
      if (isActive) {
        setPhase((current) => current === "installing" ? "ready" : current);
        void checkForUpdate();
      }
    }).then((listener) => {
      if (alive) stateListener = listener;
      else void listener.remove();
    }).catch(() => undefined);
    let installListener: { remove: () => Promise<void> } | undefined;
    void Onda.addListener("updateInstallStatus", ({ status, message }) => {
      if (!alive || status === "confirm" || status === "success") return;
      if (stuckTimer.current !== null) window.clearTimeout(stuckTimer.current);
      setPhase("ready");
      if (status === "cancelled") { setError("Se canceló la instalación. Puedes intentarlo otra vez."); return; }
      setStuck(true);
      setError(installErrorMessage(status, message));
    }).then((listener) => {
      if (alive) installListener = listener;
      else void listener.remove();
    }).catch(() => undefined);
    void Onda.addListener("updateDownloadProgress", (value) => {
      if (!alive) return;
      setProgress({
        downloadedBytes: Math.max(0, value.downloadedBytes || 0),
        totalBytes: Math.max(0, value.totalBytes || 0),
        progress: Number.isFinite(value.progress) ? value.progress : -1,
      });
    }).then((listener) => {
      if (alive) progressListener = listener;
      else void listener.remove();
    }).catch(() => undefined);

    return () => {
      alive = false;
      window.clearTimeout(initialCheck);
      window.clearInterval(recheck);
      void stateListener?.remove();
      void progressListener?.remove();
      void installListener?.remove();
      if (stuckTimer.current !== null) window.clearTimeout(stuckTimer.current);
    };
  }, [checkForUpdate]);

  // Botón de la barra superior: publica la versión pendiente y vuelve a abrir este aviso.
  useEffect(() => {
    const manifest = latest.current ?? update;
    publishAvailableUpdate(manifest ? { versionName: manifest.versionName, ready: phase === "ready" || phase === "permission" || phase === "installing" } : null);
  }, [update, phase]);
  useEffect(() => {
    registerUpdateOpener(() => {
      const manifest = latest.current;
      if (!manifest) return;
      ignoredVersion.current = null;
      setQuiet(false);
      setWhatsNew(null);
      setUpdate(manifest);
    });
    return () => { registerUpdateOpener(null); publishAvailableUpdate(null); };
  }, []);

  const dismiss = useCallback(() => {
    if (!update || phase === "downloading") return true;
    ignoredVersion.current = update.versionCode;
    setUpdate(null);
    setError("");
    return true;
  }, [phase, update]);
  useAndroidBack(Boolean(update), dismiss, 150);
  // Atrás de Android cierra «Novedades de esta versión».
  useAndroidBack(!update && Boolean(whatsNew), () => { setWhatsNew(null); return true; }, 150);

  const download = async () => {
    if (!update || phase === "downloading") return;
    setError("");
    setProgress({ downloadedBytes: 0, totalBytes: 0, progress: 0 });
    setPhase("downloading");
    try {
      await Onda.downloadUpdate({ url: update.apkUrl, versionCode: update.versionCode, versionName: update.versionName, sha256: update.sha256 });
      setPhase("ready");
      setProgress((current) => ({ ...current, progress: 100 }));
    } catch (failure) {
      setPhase("idle");
      setError(failure instanceof Error ? failure.message : "No se pudo descargar y verificar el APK. Inténtalo de nuevo.");
    }
  };

  const install = async (classic = false) => {
    if (!update || phase === "downloading" || phase === "installing") return;
    setError("");
    setPhase("installing");
    if (stuckTimer.current !== null) window.clearTimeout(stuckTimer.current);
    // Si en unos segundos no aparece nada (ONDA sigue a la vista), se ofrece otra vía.
    stuckTimer.current = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      setPhase((current) => (current === "installing" ? "ready" : current));
      setStuck(true);
      setError("Android no mostró el instalador. Prueba con el instalador del sistema.");
    }, 9_000);
    try {
      const result = await Onda.installUpdate({ versionCode: update.versionCode, versionName: update.versionName, sha256: update.sha256, classic });
      if (result.permissionRequired && stuckTimer.current !== null) window.clearTimeout(stuckTimer.current);
      setPhase(result.permissionRequired ? "permission" : "installing");
    } catch (failure) {
      if (stuckTimer.current !== null) window.clearTimeout(stuckTimer.current);
      setPhase("ready");
      setStuck(true);
      setError(failure instanceof Error ? failure.message : "Android no pudo abrir el instalador.");
    }
  };

  if (!update && whatsNew) {
    return <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/85 px-4 py-[max(1rem,env(safe-area-inset-top))] backdrop-blur-xl" onClick={() => setWhatsNew(null)}>
      <section role="dialog" aria-modal="true" aria-labelledby="whats-new-title" className="flex max-h-[min(34rem,calc(100dvh-2rem))] w-full max-w-sm flex-col rounded-3xl border border-white/10 bg-panel p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-green/15 text-green"><Sparkles className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold uppercase tracking-widest text-green">ONDA se actualizó</p>
            <h2 id="whats-new-title" className="mt-0.5 text-lg font-extrabold leading-tight">Novedades de la versión {whatsNew.versionName}</h2>
          </div>
        </div>
        <ReleaseNotesList notes={whatsNew.notes} />
        <button type="button" onClick={() => setWhatsNew(null)} className="mt-4 inline-flex h-11 w-full shrink-0 items-center justify-center rounded-full bg-green text-sm font-extrabold text-black">¡Entendido!</button>
      </section>
    </div>;
  }
  if (!update) return null;
  if (quiet && phase === "downloading") return null; // descarga automática en segundo plano
  if (quiet && phase === "ready" && silent) {
    return <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+150px)] z-[140] flex items-center gap-3 rounded-2xl border border-white/10 bg-panel/95 p-3 shadow-2xl backdrop-blur md:left-auto md:right-6 md:w-96" role="status">
      <PackageCheck className="h-5 w-5 shrink-0 text-green" />
      <p className="min-w-0 flex-1 text-xs leading-snug text-white">
        ONDA {update.versionName} está lista. Se instalará sola cuando salgas de la app sin música sonando.
      </p>
      <button type="button" onClick={() => { void install(); }} className="shrink-0 rounded-full bg-green px-3 py-1.5 text-xs font-black text-black">Ahora</button>
      <button type="button" onClick={dismiss} aria-label="Ocultar" className="tap relative grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-white/10"><X className="h-4 w-4" /></button>
    </div>;
  }
  const progressLabel = progress.progress >= 0
    ? `${progress.progress}%`
    : `${Math.max(0, Math.round(progress.downloadedBytes / 1024 / 1024))} MB descargados`;

  return <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/85 px-4 py-[max(1rem,env(safe-area-inset-top))] backdrop-blur-xl">
    <section role="dialog" aria-modal="true" aria-labelledby="android-update-title" className="flex max-h-[min(36rem,calc(100dvh-2rem))] w-full max-w-sm flex-col rounded-3xl border border-white/10 bg-panel p-5 shadow-2xl">
      <div className="flex shrink-0 items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-green/15 text-green"><PackageCheck className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-widest text-green">ONDA · Actualización</p>
          <h2 id="android-update-title" className="mt-0.5 text-lg font-extrabold leading-tight">Versión {update.versionName} disponible</h2>
        </div>
        <button type="button" disabled={phase === "downloading"} onClick={dismiss} aria-label="Más tarde" className="tap relative grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10 disabled:opacity-40"><X className="h-5 w-5" /></button>
      </div>

      {update.notes && <ReleaseNotesList notes={update.notes} />}
      <div className="shrink-0">
      {phase === "downloading" && <div className="mt-4" role="status" aria-live="polite">
        <div className="mb-2 flex justify-between text-xs text-sub"><span>Descargando y verificando el APK</span><span>{progressLabel}</span></div>
        {progress.progress >= 0
          ? <progress className="h-2 w-full accent-green" max={100} value={progress.progress} aria-label="Progreso de descarga" />
          : <div className="h-2 w-full overflow-hidden rounded-full bg-white/10"><div className="h-full w-1/3 animate-pulse rounded-full bg-green" /></div>}
      </div>}
      {phase === "ready" && <p className="mt-4 rounded-xl bg-green/10 p-3 text-xs leading-relaxed text-green" role="status">APK descargado y verificado. Puedes abrir el instalador de Android.</p>}
      {phase === "permission" && <p className="mt-4 rounded-xl bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100" role="status">Android abrió el ajuste para permitir que ONDA solicite actualizaciones. Actívalo, vuelve a la app y pulsa «Instalar actualización» otra vez.</p>}
      {phase === "installing" && <p className="mt-4 rounded-xl bg-green/10 p-3 text-xs leading-relaxed text-green" role="status">Se abrió el instalador del sistema. Confirma allí si quieres actualizar ONDA.</p>}
      {error && <p className="mt-4 rounded-xl bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-100" role="alert">{error}</p>}
      <p className="mt-3 text-[11px] leading-snug text-sub/80">Se descarga dentro de ONDA y se verifica su firma antes de instalar.</p>

      {phase === "ready" || phase === "permission" || phase === "installing" ? <button type="button" disabled={phase === "installing"} onClick={() => { void install(); }} className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black disabled:opacity-50">
        {phase === "installing" ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}{phase === "installing" ? "Abriendo instalador…" : "Instalar actualización"}
      </button> : <button type="button" disabled={phase === "downloading"} onClick={() => { void download(); }} className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black disabled:opacity-50">
        {phase === "downloading" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{phase === "downloading" ? "Descargando actualización…" : "Descargar actualización"}
      </button>}
      {stuck && (phase === "ready" || phase === "permission") && <button type="button" onClick={() => { void install(true); }} className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-extrabold text-white hover:bg-white/15">
        <PackageCheck className="h-4 w-4" />Abrir con el instalador del sistema
      </button>}
      {phase !== "downloading" && <button type="button" onClick={dismiss} className="mt-1 w-full rounded-full px-3 py-2 text-xs font-bold text-sub hover:bg-white/5">Más tarde</button>}
      </div>
    </section>
  </div>;
}
