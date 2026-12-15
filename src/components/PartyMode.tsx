"use client";

import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Maximize2, Minimize2, Pause, Play, PartyPopper, Shuffle, SkipBack, SkipForward, Sparkles, X } from "lucide-react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useLiveLyric } from "@/lib/live-lyrics";
import { artistLine } from "@/lib/types";

/**
 * Modo fiesta: pantalla completa pensada para proyectar en una TV o dejar el
 * teléfono en la mesa. Portada enorme, letra en vivo, lo que sigue en la cola,
 * mezcla automática tipo DJ y la pantalla siempre encendida.
 */

let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
export function openPartyMode() { open = true; emit(); }
function closePartyMode() { open = false; emit(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

export function PartyModeButton() {
  return (
    <button
      type="button"
      onClick={openPartyMode}
      aria-label="Modo fiesta"
      title="Modo fiesta: pantalla completa con letra y mezcla automática"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 text-white/60 transition hover:border-fuchsia-400/50 hover:bg-fuchsia-400/10 hover:text-fuchsia-200"
    >
      <PartyPopper className="h-4.5 w-4.5" aria-hidden="true" />
    </button>
  );
}

export function PartyModeHost() {
  const isOpen = useSyncExternalStore(subscribe, () => open, () => false);
  return isOpen ? <PartyModeScreen /> : null;
}

const PARTY_CROSSFADE_SEC = 8;

function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function PartyModeScreen() {
  const player = usePlayer();
  const position = usePlayerClock(250);
  const track = player.current;
  const lyric = useLiveLyric(track, position, player.durationMs);
  const [fullscreen, setFullscreen] = useState(false);
  const [showLyrics, setShowLyrics] = useState(true);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const previousCrossfadeRef = useRef<number | null>(null);
  const playerRef = useRef(player);
  playerRef.current = player;
  const upNext = useMemo(() => player.queue.slice(player.queueIndex + 1, player.queueIndex + 4), [player.queue, player.queueIndex]);
  const autoMix = player.crossfadeSec > 0;

  useAndroidBack(true, () => { closePartyMode(); return true; }, 90);

  // Pantalla siempre encendida mientras dura la fiesta (si el navegador lo permite).
  useEffect(() => {
    let lock: { release(): Promise<void> } | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const wakeLock = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
        const acquired = await wakeLock?.request("screen");
        if (cancelled) void acquired?.release();
        else lock = acquired ?? null;
      } catch { /* sin permiso: la fiesta sigue igual */ }
    };
    void request();
    const onVisible = () => { if (document.visibilityState === "visible" && !cancelled) void request(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  // Al salir, devolver el crossfade como estaba si lo activó el modo fiesta.
  useEffect(() => () => {
    if (previousCrossfadeRef.current !== null) playerRef.current.setCrossfade(previousCrossfadeRef.current);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea")) return;
      if (event.key === "Escape" && !document.fullscreenElement) closePartyMode();
      else if (event.key === " ") { event.preventDefault(); playerRef.current.toggle(); }
      else if (event.key === "ArrowRight") playerRef.current.next();
      else if (event.key === "ArrowLeft") playerRef.current.previous();
      else if (event.key.toLowerCase() === "l") setShowLyrics((value) => !value);
    };
    const onFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch { /* algunos navegadores no permiten pantalla completa */ }
  };

  const toggleAutoMix = () => {
    if (autoMix) {
      player.setCrossfade(0);
      previousCrossfadeRef.current = null;
      player.flash("Mezcla automática desactivada");
    } else {
      previousCrossfadeRef.current = player.crossfadeSec;
      player.setCrossfade(PARTY_CROSSFADE_SEC);
      player.flash(`Mezcla automática: cada canción entra fundida en ${PARTY_CROSSFADE_SEC} s`);
    }
  };

  const progress = player.durationMs > 0 ? Math.min(1, position / player.durationMs) : 0;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Modo fiesta"
      data-playing={!player.paused ? "true" : "false"}
      className="party-mode fixed inset-0 z-[160] flex flex-col overflow-hidden text-white"
    >
      <div aria-hidden="true" className="party-mode__backdrop" style={track?.image ? { backgroundImage: `url(${JSON.stringify(track.image)})` } : undefined} />
      <div aria-hidden="true" className="party-mode__rings"><span /><span /><span /><span /><span /></div>
      <div aria-hidden="true" className="party-mode__shade" />

      <header className="relative z-10 flex items-center gap-2 px-4 pt-[max(env(safe-area-inset-top),1rem)] sm:px-8">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-extrabold uppercase tracking-[0.18em] backdrop-blur">
          <PartyPopper className="h-4 w-4 text-fuchsia-300" /> Modo fiesta
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={toggleAutoMix} aria-pressed={autoMix} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-extrabold transition ${autoMix ? "bg-fuchsia-400 text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
            <Shuffle className="h-4 w-4" /> {autoMix ? "Mezcla DJ activa" : "Mezcla DJ"}
          </button>
          <button type="button" onClick={() => setShowLyrics((value) => !value)} aria-pressed={showLyrics} className={`hidden rounded-full px-3 py-2 text-xs font-extrabold sm:inline-flex ${showLyrics ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
            Letra
          </button>
          <button type="button" onClick={() => void toggleFullscreen()} aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"} className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20">
            {fullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
          </button>
          <button type="button" onClick={closePartyMode} aria-label="Salir del modo fiesta" className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20">
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      <main className="relative z-10 grid min-h-0 flex-1 grid-cols-1 items-center gap-6 px-5 py-4 sm:px-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-12">
        <section className="flex min-w-0 flex-col items-center text-center lg:items-start lg:text-left">
          <div className="party-mode__cover">
            {track?.image ? <img src={track.image} alt="" className="h-full w-full object-cover" /> : <Sparkles className="h-16 w-16 text-white/50" />}
          </div>
          <h1 className="mt-5 line-clamp-2 text-3xl font-black tracking-tight sm:text-5xl">{track?.title ?? "Pon algo para empezar la fiesta"}</h1>
          <p className="mt-1 truncate text-lg font-bold text-white/75 sm:text-2xl">{track ? artistLine(track) : "Elige una playlist y vuelve aquí"}</p>
        </section>

        <section className="flex min-w-0 flex-col justify-center" aria-live="polite">
          {showLyrics && (
            <div className="party-mode__lyrics">
              {lyric.status === "ready" ? (
                <>
                  {lyric.previous && <p className="party-mode__line party-mode__line--dim">{lyric.previous}</p>}
                  <p key={lyric.current ?? ""} className="party-mode__line party-mode__line--now">{lyric.current}</p>
                  {lyric.next && <p className="party-mode__line party-mode__line--dim">{lyric.next}</p>}
                </>
              ) : (
                <p className="party-mode__line party-mode__line--status">
                  {lyric.status === "loading" ? "Buscando la letra…" : lyric.status === "instrumental" ? "♪ Instrumental ♪" : track ? "Letra no disponible — ¡a bailar!" : ""}
                </p>
              )}
            </div>
          )}
          {upNext.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.2em] text-white/55">A continuación</p>
              <ol className="grid gap-2">
                {upNext.map((item, index) => (
                  <li key={`${item.key}-${index}`} className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-2 pr-4 backdrop-blur">
                    {item.image ? <img src={item.image} alt="" className="h-11 w-11 rounded-lg object-cover" /> : <span className="h-11 w-11 rounded-lg bg-white/10" />}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold">{item.title}</span>
                      <span className="block truncate text-xs text-white/60">{artistLine(item)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      </main>

      <footer className="relative z-10 px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] sm:px-10">
        <div className="flex items-center gap-3 text-xs font-bold tabular-nums text-white/70">
          <span>{formatTime(position)}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/15"><div className="party-mode__progress h-full rounded-full" style={{ width: `${progress * 100}%` }} /></div>
          <span>{formatTime(player.durationMs)}</span>
        </div>
        <div className="mt-3 flex items-center justify-center gap-5">
          <button type="button" onClick={player.previous} aria-label="Anterior" className="grid h-14 w-14 place-items-center rounded-full bg-white/10 hover:bg-white/20"><SkipBack className="h-6 w-6" /></button>
          <button type="button" onClick={player.toggle} aria-label={player.paused ? "Reproducir" : "Pausar"} className="grid h-20 w-20 place-items-center rounded-full bg-white text-black shadow-2xl transition hover:scale-105">
            {player.paused ? <Play className="ml-1 h-9 w-9 fill-current" /> : <Pause className="h-9 w-9 fill-current" />}
          </button>
          <button type="button" onClick={player.next} aria-label="Siguiente" className="grid h-14 w-14 place-items-center rounded-full bg-white/10 hover:bg-white/20"><SkipForward className="h-6 w-6" /></button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}
