"use client";

import { blindPlaybackLabels, isBlindPlaybackContext } from "@/lib/playback-context";
import { useSwipeGestures } from "@/hooks/useSwipeGestures";
import {
  AudioWaveform,  Check,
  Dices,
  Download,
  Layers,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume1,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { msToTime } from "@/lib/format";
import { useOfflineIndex, useOnline } from "@/lib/offline";
import {  View, artistLine, type ShuffleMode } from "@/lib/types";
import { AddToPlaylistBtn, Cover, EqBars, HeartBtn, SleepButton } from "@/components/ui";
import { EqualizerPopover } from "@/components/Equalizer";
import { isAndroid, Onda } from "@/lib/native";
import { savedMusic } from "@/lib/saved-music";
import { toast } from "@/lib/toast";

export function useDrag(onRatio: (r: number) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (x: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    onRatio(Math.min(1, Math.max(0, (x - r.left) / r.width)));
  };
  const onPointerDown = (e: React.PointerEvent) => {
    set(e.clientX);
    const move = (ev: PointerEvent) => set(ev.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return { ref, onPointerDown };
}

export const MODE_OPTIONS: {
  mode: ShuffleMode;
  label: string;
  desc: string;
  Icon: typeof Shuffle;
  accent: string;
}[] = [
  {
    mode: "off",
    label: "Orden normal",
    desc: "Reproduce la lista tal cual está ordenada",
    Icon: ListMusic,
    accent: "text-white",
  },
  {
    mode: "shuffle",
    label: "Aleatorio Variado",
    desc: "Baraja la lista y separa artistas/álbumes cercanos cuando hay alternativas",
    Icon: Shuffle,
    accent: "text-green",
  },
  {
    mode: "smart",
    label: "Aleatorio Inteligente (2+1)",
    desc: "Cada 2 canciones añade 1 recomendada con brillo",
    Icon: Sparkles,
    accent: "text-emerald-300",
  },
  {
    mode: "thematic",
    label: "Modo Temática",
    desc: "Organiza la playlist en bloques temáticos",
    Icon: Layers,
    accent: "text-cyan-300",
  },
  {
    mode: "fullrandom",
    label: "Full Random Spotify",
    desc: "Agarra cualquier canción al azar de Spotify",
    Icon: Dices,
    accent: "text-fuchsia-300",
  },
];

function OfflineBadge() {
  const online = useOnline();
  const count = useOfflineIndex().length;
  if (online && count === 0) return null;
  return (
    <span
      className={`ml-1 hidden min-[420px]:inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
        online ? "bg-white/10 text-sub" : "bg-amber-400/15 text-amber-200"
      }`}
      title={online ? `${count} canciones guardadas para oír sin conexión` : "Sin conexión: solo suenan las guardadas"}
    >
      {online ? <Download className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
      {online ? count : "Sin conexión"}
    </span>
  );
}

export default function PlayerBar({
  showNp,
  onToggleNp,
  onOpenDj,
  navigate,
}: {
  showNp: boolean;
  onToggleNp: () => void;
  onOpenDj?: () => void;
  navigate?: (v: View) => void;
}) {
  const p = usePlayer();
  // YouTube rechaza la red: en un toque, todo lo que ya está en el teléfono (suena sin YouTube).
  const [savedBusy, setSavedBusy] = useState(false);
  const playSaved = async () => {
    if (savedBusy) return;
    setSavedBusy(true);
    try {
      const tracks = await savedMusic(p.queue);
      if (!tracks.length) toast("Todavía no hay canciones guardadas en el teléfono. Las que escuches se irán guardando solas.");
      else p.play(tracks, 0, "saved-offline");
    } catch {
      toast("No se pudo revisar lo guardado en el teléfono.");
    } finally {
      setSavedBusy(false);
    }
  };
  const { current, paused, durationMs } = p;
  const positionMs = usePlayerClock(); // fluido, solo re-renderiza esta barra
  const blindDuel = isBlindPlaybackContext(p.contextId);
  const blindLabels = blindPlaybackLabels(p.contextId);
  const { likedOf, toggle } = useLikes([current]);
  const seek = useDrag((r) => current && durationMs > 0 && p.seek(Math.round(r * durationMs)));
  const seekM = useDrag((r) => current && durationMs > 0 && p.seek(Math.round(r * durationMs)));
  const ratio = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const VolIcon = p.volume === 0 ? VolumeX : p.volume < 0.5 ? Volume1 : Volume2;

  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const [mobileVolumeOpen, setMobileVolumeOpen] = useState(false);
  const mobileVolumeRef = useRef<HTMLDivElement>(null);
  // Tocar la barra en cualquier parte que no sea un botón, slider o popover
  // abre la pantalla del reproductor (como en Spotify). El menú «⋮» de la
  // canción vive arriba a la derecha de esa pantalla.
  const openPanel = (e: React.MouseEvent) => {
    if (!current || blindDuel || showNp) return;
    // Tocar la barra abre la pantalla de la canción solo en el teléfono (app de Spotify).
    // En PC con mouse, como Spotify de escritorio, solo la portada/título la abren.
    if (typeof window !== "undefined" && window.matchMedia?.("(min-width: 768px) and (pointer: fine)").matches) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, select, [data-no-menu]")) return;
    onToggleNp();
  };
  const [fadeOpen, setFadeOpen] = useState(false);
  const [crossfadeCurve, setCrossfadeCurveState] = useState<number>(() => {
    if (typeof window === "undefined") return 3;
    const v = Number(localStorage.getItem("onda.crossfade.curve"));
    return v === 0 || v === 2 || v === 3 ? v : 3;
  });
  const setCrossfadeCurve = (kind: number) => {
    setCrossfadeCurveState(kind);
    try { localStorage.setItem("onda.crossfade.curve", String(kind)); } catch { /* noop */ }
    if (isAndroid()) void Onda.control({ action: "crossfadeCurve", value: kind }).catch(() => undefined);
  };
  const fadeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modeMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!modeMenuRef.current?.contains(e.target as Node)) setModeMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [modeMenuOpen]);

  useEffect(() => {
    if (!mobileVolumeOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!mobileVolumeRef.current?.contains(event.target as Node)) setMobileVolumeOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileVolumeOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileVolumeOpen]);

  // Mini reproductor como en Spotify: deslizar cambia de canción, hacia arriba abre la pantalla.
  const miniGestures = useSwipeGestures({
    onSwipeLeft: current && !blindDuel ? () => p.next() : undefined,
    onSwipeRight: current && !blindDuel ? () => p.previous() : undefined,
    onSwipeUp: current && !blindDuel && !showNp ? () => onToggleNp() : undefined,
  });
  const activeModeMeta = MODE_OPTIONS.find((m) => m.mode === p.shuffleMode) ?? MODE_OPTIONS[0];
  const ActiveModeIcon = activeModeMeta.Icon;

  return (
    <footer data-tour="player" className="relative shrink-0 border-t border-white/[0.06]">
      {/* barra de progreso tocable en móvil: tap o arrastre = seek */}
      <div
        ref={seekM.ref}
        onPointerDown={current && durationMs > 0 ? seekM.onPointerDown : undefined}
        className="absolute inset-x-0 -top-2.5 h-5 cursor-pointer touch-none md:hidden"
      >
        <div className="absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 rounded bg-white/15">
          <div className="h-full rounded bg-white" style={{ width: `${ratio * 100}%` }} />
        </div>
      </div>
      <div
        onClick={openPanel}
        {...miniGestures.bind}
        style={miniGestures.offset.x ? { transform: `translateX(${miniGestures.offset.x}px)` } : undefined}
        className="touch-pan-y grid h-[72px] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-2 md:h-[80px] md:grid-cols-[minmax(0,1fr)_minmax(320px,40%)_minmax(0,1fr)] md:gap-4 md:px-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          {current ? (
            <>
              <button
                type="button"
                aria-label={blindDuel ? "Portada oculta: la canción es secreta" : "Abrir panel de la canción"}
                title={blindDuel ? "La canción se revela al final" : "Abrir información y cola"}
                onClick={blindDuel ? undefined : onToggleNp}
                className="shrink-0 rounded-[4px] transition-transform hover:scale-105"
              >
                <Cover src={blindDuel ? null : current.image} alt={blindDuel ? "Pista de un duelo a ciegas" : current.title} className="h-12 w-12 md:h-14 md:w-14" rounded="rounded-[4px]" />
              </button>
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                  <p
                    className={`min-w-0 truncate text-sm ${
                      current.isRecommended ? "track-glow" : "font-medium text-white"
                    }`}
                  >
                    {blindDuel ? blindLabels.title : current.title}
                  </p>
                  {current.isRecommended && (
                    /* En el teléfono solo el ícono: la etiqueta entera («Descubrimiento diario»)
                       tapaba el título y quedaba debajo del corazón. */
                    <span
                      title={current.recommendBadge || "IA"}
                      aria-label={current.recommendBadge || "IA"}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-emerald-300/40 bg-emerald-400/15 px-1 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-emerald-200 md:px-1.5"
                    >
                      <Sparkles className="h-2.5 w-2.5" />
                      <span className="hidden md:inline">{current.recommendBadge || "IA"}</span>
                    </span>
                  )}
                </div>
                {p.playbackError ? (
                  <p className="truncate text-[11px] font-medium text-amber-200">
                    {blindDuel ? blindLabels.error : p.playbackError}
                  </p>
                ) : (
                  <p className="truncate text-xs text-sub">
                    {blindDuel ? blindLabels.subtitle : `${current.themeTag ? `${current.themeTag} · ` : ""}${artistLine(current)}`}
                  </p>
                )}
                {p.playbackError && (
                  // Una sola línea: la barra no cambia de alto al aparecer el segundo botón.
                  <div className="mt-0.5 flex items-center gap-2 overflow-hidden whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => void p.retryCurrent()}
                      className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-amber-200 hover:text-white"
                      title={p.playbackError}
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reintentar audio
                    </button>
                    {p.playbackErrorCode === "AUDIO_PROVIDER_BLOCKED" && !blindDuel && (
                      <button
                        type="button"
                        onClick={() => void playSaved()}
                        disabled={savedBusy}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green px-2 text-[10px] font-extrabold leading-4 text-black active:scale-95 disabled:opacity-60"
                      >
                        {savedBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                        Escuchar lo guardado
                      </button>
                    )}
                  </div>
                )}
                {p.restoredSession && (
                  <button
                    type="button"
                    onClick={p.resumeRestored}
                    title="Recibes tu cola y la canción donde ibas, tal cual la dejaste"
                    className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-green px-3 py-1 text-[10px] font-extrabold text-black shadow-[0_4px_16px_rgba(29,185,84,0.35)] transition-transform hover:scale-105 active:scale-95"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    Continuar donde ibas · {p.restoredSession.index + 1}/{p.restoredSession.total}
                  </button>
                )}
              </div>
{!blindDuel && canLike(current) && (
                <span className="ml-1 inline-flex">
                  <HeartBtn liked={likedOf(current)} onToggle={() => void toggle(current)} visible />
                </span>
              )}
{!blindDuel && <span className="ml-1 flex items-center" title="Añadir a playlist">
                <AddToPlaylistBtn track={current} visible size="md" />
              </span>}
              {p.buffering ? (
                <Loader2 className="ml-1 hidden h-4 w-4 animate-spin text-green md:block" />
              ) : (
                <EqBars active={!paused} className="ml-1 hidden md:flex" />
              )}
              <OfflineBadge />
            </>
          ) : (
            <p className="px-2 text-xs text-dim">Elige una canción o pídele una sesión a DJ Livi</p>
          )}
        </div>

        <div className="flex flex-col items-center gap-1">
          <div className="flex items-center gap-1.5 sm:gap-4">
            {/* Selector de los 5 modos aleatorios / temáticos */}
            <div ref={modeMenuRef} className="relative hidden min-[420px]:block">
              <button
                type="button"
                aria-label="Modo aleatorio y temático"
                title={`Modo actual: ${activeModeMeta.label}`}
                onClick={() => setModeMenuOpen((v) => !v)}
                className={`relative grid h-8 w-8 place-items-center rounded-full transition-colors ${
                  p.shuffleMode !== "off"
                    ? `${activeModeMeta.accent} bg-white/10`
                    : "text-sub hover:text-white"
                }`}
              >
                {p.shuffleBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
                ) : (
                  <ActiveModeIcon className="h-4 w-4" />
                )}
                {p.shuffleMode !== "off" && (
                  <span className="absolute -bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current" />
                )}
              </button>

              {modeMenuOpen && (
                <div data-no-menu className="absolute bottom-full left-1/2 z-[90] mb-3 w-72 -translate-x-1/2 rounded-2xl border border-white/15 bg-[#1b1b1b] p-2 text-left shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
                  <p className="px-2.5 py-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sub">
                    Modo de reproducción (en cola)
                  </p>
                  <div className="space-y-1">
                    {MODE_OPTIONS.map(({ mode, label, desc, Icon, accent }) => {
                      const selected = p.shuffleMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            void p.setShuffleMode(mode);
                            setModeMenuOpen(false);
                          }}
                          className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-white/10 ${
                            selected ? "bg-white/[0.08]" : ""
                          }`}
                        >
                          <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${selected ? accent : "text-sub"}`} />
                          <span className="min-w-0 flex-1">
                            <span className={`block text-xs font-bold ${selected ? accent : "text-white"}`}>
                              {label}
                            </span>
                            <span className="block text-[11px] leading-snug text-sub">{desc}</span>
                          </span>
                          {selected && <Check className="mt-0.5 h-4 w-4 shrink-0 text-green" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              aria-label="Anterior"
              onClick={p.previous}
              disabled={!current}
              className="grid h-7 w-7 place-items-center text-sub transition-transform hover:text-white active:scale-90 disabled:opacity-30 sm:h-8 sm:w-8"
            >
              <SkipBack className="h-5 w-5 fill-current" />
            </button>
            <button
              type="button"
              aria-label={paused ? "Reproducir" : "Pausar"}
              onClick={p.toggle}
              disabled={!current}
              className="grid h-9 w-9 place-items-center rounded-full bg-white text-black transition-transform hover:scale-105 active:scale-95 disabled:opacity-30 sm:h-10 sm:w-10"
            >
              {p.buffering ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : paused ? (
                <Play className="h-5 w-5 translate-x-[1px] fill-current" />
              ) : (
                <Pause className="h-5 w-5 fill-current" />
              )}
            </button>
            <button
              type="button"
              aria-label="Siguiente"
              onClick={p.next}
              disabled={!current}
              className="grid h-7 w-7 place-items-center text-sub transition-transform hover:text-white active:scale-90 disabled:opacity-30 sm:h-8 sm:w-8"
            >
              <SkipForward className="h-5 w-5 fill-current" />
            </button>
            <button
              type="button"
              aria-label="Repetir"
              onClick={p.cycleRepeat}
              className={`hidden h-7 w-7 place-items-center sm:grid sm:h-8 sm:w-8 ${p.repeatMode ? "text-green" : "text-sub hover:text-white"}`}
            >
              {p.repeatMode === 2 ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
            </button>
            <div ref={mobileVolumeRef} className="relative md:hidden">
              <button
                type="button"
                aria-label="Controlar volumen maestro"
                aria-expanded={mobileVolumeOpen}
                aria-controls="mobile-master-volume"
                title="Volumen maestro"
                onClick={() => setMobileVolumeOpen((open) => !open)}
                className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${mobileVolumeOpen ? "bg-white/10 text-green" : "text-sub hover:text-white"}`}
              >
                <VolIcon className="h-4 w-4" />
              </button>
              {mobileVolumeOpen && (
                <div id="mobile-master-volume" role="group" aria-label="Volumen maestro" data-no-menu data-no-swipe className="absolute bottom-full right-0 z-50 mb-3 flex w-[min(260px,calc(100vw-24px))] items-center gap-3 rounded-2xl border border-white/15 bg-[#1b1b1b] p-3 shadow-2xl">
                  <Volume1 className="h-4 w-4 shrink-0 text-sub" aria-hidden="true" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={p.volume}
                    onChange={(event) => p.setVolume(Number(event.target.value))}
                    aria-label="Volumen maestro"
                    className="onda-range min-w-0 flex-1"
                  />
                  <span className="w-9 shrink-0 text-right text-xs font-bold tabular-nums text-white">{Math.round(p.volume * 100)}%</span>
                </div>
              )}
            </div>
          </div>
          <div data-no-menu className="hidden w-full items-center gap-2 md:flex">
            <span className="w-10 text-right text-[11px] tabular-nums text-sub">{msToTime(positionMs)}</span>
            <div ref={seek.ref} data-no-menu onPointerDown={current ? seek.onPointerDown : undefined} className="group h-3 flex-1 cursor-pointer">
              <div className="relative top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20">
                <div className="relative h-full rounded-full bg-white transition-[width] duration-150 ease-linear group-hover:bg-green" style={{ width: `${ratio * 100}%` }}>
                  <span className="absolute -right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-white opacity-0 group-hover:opacity-100" />
                </div>
              </div>
            </div>
            <span className="w-10 text-[11px] tabular-nums text-sub">{msToTime(durationMs)}</span>
          </div>
        </div>

        <div className="hidden items-center justify-end gap-2 md:flex">
          {onOpenDj && (
            <button
              type="button"
              onClick={onOpenDj}
              title="Abrir DJ Livi (IA Musical & Chat)"
              className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-gradient-to-r from-emerald-500/20 via-cyan-500/20 to-indigo-500/20 px-3 py-1 text-xs font-extrabold text-cyan-200 transition-all hover:scale-105 hover:border-cyan-300"
            >
              <span className="livi-orb h-3 w-3 rounded-full" />
              DJ Livi
            </button>
          )}
          <button
            type="button"
            onClick={onToggleNp}
            title="Cola y reproducción"
            aria-label="Cola y reproducción"
            className={`grid h-8 w-8 place-items-center rounded-full ${showNp ? "text-green" : "text-sub hover:text-white"}`}
          >
            <ListMusic className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            aria-label={p.volume === 0 ? "Restaurar volumen" : "Silenciar"}
            title={p.volume === 0 ? "Restaurar volumen" : "Silenciar"}
            onClick={() => p.setVolume(p.volume === 0 ? 0.7 : 0)}
            className="grid h-8 w-8 place-items-center text-sub hover:text-white"
          >
            <VolIcon className="h-4.5 w-4.5" />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={p.volume}
            onChange={(event) => p.setVolume(Number(event.target.value))}
            aria-label="Volumen maestro"
            title="Volumen maestro"
            className="onda-range w-24"
          />

          <SleepButton size="icon" />

          <EqualizerPopover />

          {navigate && p.engineNow === "native" && <button
            type="button"
            onClick={() => navigate({ type: "djmix" })}
            aria-label="Mezclador DJ"
            title="Mezclador DJ"
            className={`hidden sm:grid h-8 w-8 place-items-center rounded-full transition-colors ${p.mixing ? "bg-cyan-400/20 text-cyan-300" : "text-sub hover:bg-hover hover:text-white"}`}
          >
            <AudioWaveform className="h-4.5 w-4.5" />
          </button>}

          {/* Crossfade entre canciones */}
          <div ref={fadeRef} className="relative">
            <button
              type="button"
              aria-label="Crossfade"
              title={`Crossfade: ${p.crossfadeSec}s`}
              onClick={() => setFadeOpen((v) => !v)}
              className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${
                p.crossfadeSec > 0
                  ? "bg-white/10 text-green"
                  : "text-sub hover:text-white"
              } ${p.crossfading ? "animate-pulse" : ""}`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="h-4 w-4"
                aria-hidden
              >
                <path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3" />
                <path d="M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3" />
                <path d="M12 8v8" strokeLinecap="round" />
                <path d="m9 11 3-3 3 3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>

            {fadeOpen && (
              <div data-no-menu data-no-swipe className="absolute bottom-full right-0 z-[95] mb-3 w-72 rounded-2xl border border-white/15 bg-[#1b1b1b] p-4 text-left shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
                <p className="mb-1 text-xs font-extrabold uppercase tracking-wider text-sub">
                  Crossfade entre canciones
                </p>
                <p className="mb-4 text-[11px] leading-snug text-sub/80">
                  {p.crossfadeSec === 0
                    ? "Desactivado"
                    : `${p.crossfadeSec}s de fundido`}
                </p>

                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={p.crossfadeSec}
                  onChange={(e) => p.setCrossfade(Number(e.target.value))}
                  className="onda-range w-full"
                  aria-label="Segundos de crossfade"
                />

                <div className="mt-2 flex justify-between text-[10px] font-bold text-sub">
                  <span>0s</span>
                  <span>6s</span>
                  <span>12s</span>
                </div>

                <div className="mt-3">
                    <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-sub/80">
                      Curva del fundido
                    </p>
                    <div className="flex gap-1.5">
                      {([
                        { kind: 0, label: "Lineal" },
                        { kind: 2, label: "En S" },
                        { kind: 3, label: "Potencia" },
                      ]).map((c) => (
                        <button
                          key={c.kind}
                          type="button"
                          aria-pressed={crossfadeCurve === c.kind}
                          onClick={() => setCrossfadeCurve(c.kind)}
                          className={`flex-1 rounded-xl px-2 py-2 text-[11px] font-extrabold transition-colors ${crossfadeCurve === c.kind ? "bg-green text-black" : "bg-white/10 text-white hover:bg-white/15"}`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-sub/60">
                      Potencia mantiene el volumen parejo durante todo el cruce.
                    </p>
                  </div>

                <p className="mt-4 text-[10px] leading-relaxed text-sub/60">
                  Se desvanece al final de la canción actual mientras arranca la siguiente.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
