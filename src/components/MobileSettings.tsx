"use client";
import { CheckCircle2, Loader2, Server, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { checkBackend, getBackendUrl, setBackendUrl } from "@/lib/backend";
import { isAndroid, Onda, type AudioDiagnostic } from "@/lib/native";
import { clearClientSession } from "@/lib/session-client";
import { normalizeBackendUrl } from "@/lib/backend-url";
import { DOWNLOAD_QUALITY_OPTIONS, getDownloadQuality, setDownloadQuality } from "@/lib/download-quality";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import AudioEventsHistory from "@/components/AudioEventsHistory";

export default function MobileSettings({ required = false, onClose, onSaved }: { required?: boolean; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState(getBackendUrl());
  const [quality, setQuality] = useState(getDownloadQuality());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [diagnostic, setDiagnostic] = useState<AudioDiagnostic | null>(null);
  const [testing, setTesting] = useState(false);
  const testAudio = async () => {
    setTesting(true); setDiagnostic(null);
    try { setDiagnostic(await Onda.checkAudio({ backend: getBackendUrl() })); }
    catch { setError("No se pudo ejecutar el diagnóstico nativo. Cierra y vuelve a abrir ONDA."); }
    finally { setTesting(false); }
  };
  const [legal, setLegal] = useState<string | null>(null);
  const showLegal = async (name = "THIRD_PARTY_NOTICES.md") => {
    setLegal("Cargando avisos…");
    try {
      const response = await fetch(`/licenses/${name}`, { credentials: "omit" });
      if (!response.ok) throw new Error();
      setLegal(await response.text());
    } catch { setLegal("No se pudo abrir el aviso. Los textos se incluyen en el APK y en THIRD_PARTY_NOTICES.md del repositorio."); }
  };
  useAndroidBack(legal !== null, () => { setLegal(null); return true; }, 120);
  useAndroidBack(!required, () => { onClose(); return true; }, 100);
  const formatMs = (value?: number | null) => typeof value === "number" ? `${Math.round(value)} ms` : "sin dato";
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const normalized = normalizeBackendUrl(url);
      await checkBackend(normalized);
      const old = getBackendUrl();
      // Borrar ANTES de cambiar el origen (también durante await / refetches).
      if (old && old !== normalized) clearClientSession();
      await setBackendUrl(normalized);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No pudimos conectar. Comprueba la URL, la conexión a internet y que el servidor ONDA esté disponible.");
    } finally { setBusy(false); }
  };
  return <div className="fixed inset-0 z-[110] flex items-start justify-center overflow-y-auto bg-black/90 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,calc(env(safe-area-inset-top)+1rem))] backdrop-blur-xl">
    <form onSubmit={(event) => { void save(event); }} className="my-auto w-full max-w-md rounded-3xl border border-white/10 bg-panel p-6 shadow-2xl">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-green/15 text-green"><Server className="h-6 w-6" /></span>
        <div className="flex-1"><p className="text-xs font-extrabold uppercase tracking-widest text-green">ONDA · Android</p><h1 className="mt-1 text-xl font-extrabold">{required ? "Conecta tu servidor" : "Ajustes del servidor"}</h1></div>
        {!required && <button type="button" onClick={onClose} aria-label="Cerrar ajustes" className="tap relative grid h-9 w-9 place-items-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>}
      </div>
      <p className="mb-5 text-sm leading-relaxed text-sub">La interfaz y tus descargas viven en el teléfono. La URL que aparece abajo es el servidor que recibirá tus solicitudes; puedes cambiarla por otro servidor HTTPS de confianza.</p>
      <label htmlFor="backend-url" className="mb-2 block text-xs font-bold">URL HTTPS de ONDA</label>
      <input id="backend-url" type="url" required value={url} onChange={(event) => setUrl(event.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://spotv3.vercel.app" className="h-12 w-full rounded-xl border border-white/15 bg-black/40 px-3 text-sm outline-none focus:border-green" />
      <p className="mt-3 flex gap-2 text-xs leading-relaxed text-sub"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green" /> Usa solo un servidor que controles o en el que confíes: recibirá tu sesión de Spotify. Cambiarlo cierra la sesión actual. No pongas claves en la URL.</p>
      {error && <p role="alert" className="mt-4 rounded-xl bg-amber-400/10 p-3 text-xs leading-relaxed text-amber-200">{error}</p>}
      <button type="submit" disabled={busy} className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black disabled:opacity-50">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}{busy ? "Comprobando servidor…" : "Comprobar y guardar"}
      </button>
      <p className="mt-4 text-center text-[11px] text-sub">Sin servidor configurado no se pueden buscar ni descargar canciones nuevas.</p>
      {isAndroid() && <section aria-labelledby="download-quality-heading" className="mt-5 border-t border-white/10 pt-4">
        <h2 id="download-quality-heading" className="text-sm font-extrabold">Calidad de descarga</h2>
        <p className="mt-1 text-xs leading-relaxed text-sub">Se elige un stream disponible de la fuente; ONDA no lo convierte ni inventa calidades.</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {DOWNLOAD_QUALITY_OPTIONS.map((option) => <button key={option.value} type="button" aria-pressed={quality === option.value}
            onClick={() => { if (setDownloadQuality(option.value)) setQuality(option.value); }}
            className={`min-h-11 rounded-xl border px-2 py-2 text-xs font-bold ${quality === option.value ? "border-green bg-green/15 text-green" : "border-white/10 bg-black/20 text-sub"}`}>
            {option.label}
          </button>)}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-sub">{DOWNLOAD_QUALITY_OPTIONS.find((option) => option.value === quality)?.description} Solo afecta descargas nuevas; los archivos existentes se conservan sin cambios.</p>
        <button type="button" disabled aria-disabled="true" aria-describedby="flac-unavailable" className="mt-3 w-full cursor-not-allowed rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 text-left text-xs font-bold text-sub opacity-70">FLAC · No disponible</button>
        <p id="flac-unavailable" className="mt-1 text-[11px] leading-relaxed text-sub">La fuente actual no ofrece audio FLAC lossless. No convertimos audio con pérdida a FLAC.</p>
      </section>}
      {isAndroid() && getBackendUrl() && <div className="mt-5 border-t border-white/10 pt-4">
        <button type="button" disabled={testing} onClick={() => { void testAudio(); }} className="w-full rounded-full border border-green/30 px-3 py-2.5 text-xs font-bold text-green disabled:opacity-50">{testing ? "Comprobando fuente de audio…" : "Diagnóstico de reproducción y descargas"}</button>
        {diagnostic && <div className="mt-3 rounded-xl bg-black/30 p-3 text-xs leading-relaxed text-sub" role="status">
          <p className={diagnostic.ok ? "text-green" : "text-amber-200"}>{diagnostic.message}</p>
          {diagnostic.timing && <p className="mt-2">{diagnostic.cacheHit ? "Resolución original del enlace (ahora en caché)" : diagnostic.warmupJoin ? "Resolución unida a una precarga en curso" : "Resolución de esta comprobación"}: búsqueda {formatMs(diagnostic.timing.searchMs)} · fuente {formatMs(diagnostic.timing.sourceMs)} · sondeo HTTP de esta prueba {formatMs(diagnostic.timing.probeMs)}{diagnostic.searchPath ? ` · búsqueda vía ${diagnostic.searchPath}` : ""}.</p>}
          {diagnostic.lastPlayback?.hasTrack && <div className="mt-1 space-y-1">
            <p>Último arranque hasta isPlaying: {typeof diagnostic.lastPlayback.startupMs === "number" ? `${(diagnostic.lastPlayback.startupMs / 1000).toFixed(2)} s` : "aún no ha empezado a sonar"} · {diagnostic.lastPlayback.lastPlaybackMatchesCurrent ? "misma canción que la prueba" : "pista distinta; no comparar"}{diagnostic.lastPlayback.preloadedBeforePlayback ? ` · crossfade: precarga iniciada ${formatMs(diagnostic.lastPlayback.preloadLeadMs)} antes del inicio audible` : ""}</p>
            {diagnostic.lastPlayback.lastPlaybackMatchesCurrent && <>
              <p>URL de playback: {formatMs(diagnostic.lastPlayback.resolutionMs)} · {diagnostic.lastPlayback.resolutionPath || "ruta sin dato"} · búsqueda vía {diagnostic.lastPlayback.searchPath || "sin dato"} · caché lista {diagnostic.lastPlayback.cacheHit ? "sí" : "no"} · se unió a precarga en curso {diagnostic.lastPlayback.warmupJoin ? "sí" : "no"}.</p>
              {diagnostic.lastPlayback.preloadedBeforePlayback && <p>Esta pista llegó desde el reproductor secundario: resolución y bytes pueden incluir su preparación previa; READY/isPlaying se cuentan desde el comienzo audible del crossfade, y los hitos HTTP solo desde ese punto.</p>}
              {diagnostic.lastPlayback.resolution && <p>Etapas de esa URL: búsqueda {formatMs(diagnostic.lastPlayback.resolution.searchMs)} · extracción {formatMs(diagnostic.lastPlayback.resolution.extractMs)} · verificación al resolver {formatMs(diagnostic.lastPlayback.resolution.verifyMs)} · validación de caché al reproducir {formatMs(diagnostic.lastPlayback.resolution.playbackProbeMs)} · total de origen {formatMs(diagnostic.lastPlayback.resolution.totalMs)}.</p>}
              <p>Media3 {diagnostic.lastPlayback.preloadedBeforePlayback ? "desde el inicio audible del crossfade" : "desde Play"}: BUFFERING {formatMs(diagnostic.lastPlayback.bufferingMs)} · inicio HTTP {formatMs(diagnostic.lastPlayback.httpOpenStartedMs)} · HTTP abierto {formatMs(diagnostic.lastPlayback.mediaOpenMs)} ({formatMs(diagnostic.lastPlayback.httpOpenLatencyMs)} de espera) · primeros datos {formatMs(diagnostic.lastPlayback.firstByteMs)} ({formatMs(diagnostic.lastPlayback.firstByteAfterOpenMs)} después de abrir) · READY {formatMs(diagnostic.lastPlayback.readyMs)} · isPlaying {formatMs(diagnostic.lastPlayback.playingMs)} · reintentos de fuente {diagnostic.lastPlayback.sourceRetries ?? 0}{diagnostic.lastPlayback.sourceRetries ? ` · intento anterior ${diagnostic.lastPlayback.failedResolutionPath || "sin ruta"} (${formatMs(diagnostic.lastPlayback.failedResolutionMs)} de acceso/resolución; verificación ${formatMs(diagnostic.lastPlayback.failedResolution?.verifyMs)}; ${diagnostic.lastPlayback.failedOpenMs != null ? `espera de apertura Media3 ${formatMs(diagnostic.lastPlayback.failedOpenMs)}` : "sin apertura Media3 previa"}; error ${diagnostic.lastPlayback.failedErrorCode || "sin código"})` : ""}.</p>
              <p>Esperas: BUFFERING→READY {formatMs(diagnostic.lastPlayback.bufferingToReadyMs)} · READY→isPlaying {formatMs(diagnostic.lastPlayback.readyToPlayingMs)}{diagnostic.lastPlayback.rebufferingMs != null ? ` · rebuffer tras READY ${formatMs(diagnostic.lastPlayback.rebufferingMs)}${diagnostic.lastPlayback.rebufferToReadyMs != null ? `→READY ${formatMs(diagnostic.lastPlayback.rebufferToReadyMs)}` : ""}` : ""}.</p>
              {(diagnostic.lastPlayback.networkTransfers || 0) > 0 && <p>Transferencias de red {diagnostic.lastPlayback.networkTransfers} · datos leídos {diagnostic.lastPlayback.bytesReceived} bytes · última lectura hace {formatMs(diagnostic.lastPlayback.sinceLastDataMs)}.</p>}
            </>}
          </div>}
          {diagnostic.cacheHit && <p className="mt-1">El cacheHit de arriba corresponde a la comprobación rápida: su timing puede ser el de la resolución original guardada; no mide el altavoz ni ese arranque. La URL de playback y sus tiempos aparecen por separado.</p>}
          <p className="mt-2">{diagnostic.stage} · {diagnostic.code || diagnostic.provider} · {Math.round(diagnostic.elapsedMs / 1000)} s</p>
          <details className="mt-2"><summary className="cursor-pointer">Informe sin claves ni enlaces firmados</summary><pre className="mt-2 whitespace-pre-wrap break-words text-[11px]">{JSON.stringify(diagnostic, null, 2)}</pre></details>
        </div>}
        <AudioEventsHistory />
      </div>}
      <button type="button" onClick={() => { void showLegal(); }} className="mx-auto mt-3 block text-[11px] font-semibold text-sub underline hover:text-white">Licencias y créditos</button>
    </form>
    {legal !== null && <section role="dialog" aria-modal="true" aria-label="Licencias y créditos" className="fixed inset-4 z-[130] flex flex-col rounded-2xl border border-white/15 bg-panel p-4 md:inset-12">
      <div className="mb-3 flex items-center justify-between gap-3">
        <select aria-label="Elegir licencia" className="min-w-0 rounded-lg bg-card p-2 text-xs" defaultValue="THIRD_PARTY_NOTICES.md" onChange={(event) => { void showLegal(event.target.value); }}>
          <option value="THIRD_PARTY_NOTICES.md">Avisos y atribución</option><option value="GPL-3.0.txt">Spotui · GPLv3</option><option value="NewPipe-GPL-3.0.txt">NewPipe Extractor · GPLv3+</option><option value="RubberBand-GPL-2.0.txt">Rubber Band · GPLv2+</option><option value="AndroidX-Apache-2.0.txt">AndroidX · Apache 2.0</option><option value="Capacitor-MIT.txt">Capacitor · MIT</option><option value="React-MIT.txt">React · MIT</option><option value="Inter-OFL.txt">Inter · SIL OFL</option>
        </select>
        <button type="button" onClick={() => setLegal(null)} aria-label="Cerrar licencias" className="tap relative grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-white/10"><X className="h-5 w-5" /></button>
      </div>
      <pre className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-sub">{legal}</pre>
    </section>}
  </div>;
}
