"use client";

import { PLAYER_DRAG_CHANNELS, usePanelDragDismiss } from "@/hooks/usePanelDragDismiss";
import { blindPlaybackLabels, isBlindPlaybackContext } from "@/lib/playback-context";
import { useSwipeGestures } from "@/hooks/useSwipeGestures";
import { AudioWaveform, BookmarkPlus, Check, ChevronDown, CircleHelp, Download, Gauge, GripVertical, Heart, Layers, ListMusic, Loader2, MoreVertical, Pause, Play, Radio, Repeat, Repeat1, Share2, SkipBack, SkipForward, SlidersHorizontal, Sparkles, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { sp } from "@/lib/api";
import { isAndroid, Onda } from "@/lib/native";
import { trackShareLink } from "@/lib/public-web";
import { useEqualizer } from "@/lib/equalizer";
import { AUDIO_EFFECT_PRESETS } from "@/lib/audio-effect-presets";
import { NEUTRAL_TONE, setToneShaping } from "@/lib/tone-shaping";
import { useReverb } from "@/lib/reverb";
import { useSpatial8D } from "@/lib/spatial-audio";
import { useCreativeFx } from "@/lib/creative-fx";
import { artistLine, type Track, type View } from "@/lib/types";
import { Cover, EqBars, HeartBtn, SleepButton } from "@/components/ui";
import MixLiveBadge from "@/components/mix/MixLiveBadge";
import { OnlyOn, isOn, useChannel } from "@/lib/channel";
import TrackSheet from "@/components/TrackSheet";
import { getLocalPlaylistById } from "@/hooks/useLocalPlaylists";
import { EqualizerPanel } from "@/components/Equalizer";
import { MODE_OPTIONS, useDrag } from "./PlayerBar";
import { KaraokeOverlay } from "@/components/Karaoke";
import { ArtistAboutCard, CreditsCard, ExploreCard, LyricsPreviewCard, tintedCard } from "@/components/NowPlayingCards";
import { CreditsSheet } from "@/components/CreditsSheet";
import { useDominantColor } from "@/hooks/useDominantColor";
import { msToTime } from "@/lib/format";
import { useOfflineIndex } from "@/lib/offline";
import { toast } from "@/lib/toast";
import { translateLyricsLines } from "@/lib/lyrics-translate";
import { useLyricsBelow } from "@/lib/lyrics-below";
import LyricShareSheet from "@/components/LyricShareSheet";
import { useAnimatedBackdrop } from "@/lib/np-backdrop";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { saveMoment } from "@/lib/saved-moments";
import { useOnline } from "@/lib/connectivity";
import { nextPlaybackMode } from "@/lib/shuffle-modes";
import { getRecommendationFeedback, recordRecommendationFeedback, useTasteProfile } from "@/lib/taste-profile";
import ShareTrackCard from "@/components/ShareTrackCard";



interface LyricsResponse {
  synced: boolean;
  lines: { startMs: number; words: string }[];
}

/** «Reproduciendo desde …» de la cabecera, derivado del contexto de la cola. */
function playbackSource(contextId: string | null): { kind: string; name: string } {
  if (!contextId) return { kind: "", name: "Tu música" };
  if (contextId === "liked") return { kind: "Playlist", name: "Tus me gusta" };
  if (contextId.startsWith("listening-history")) return { kind: "Historial", name: "Escuchado recientemente" };
  if (contextId.startsWith("djlivi")) return { kind: "DJ Livi", name: "Sesión de DJ Livi" };
  if (contextId.startsWith("videoradio:")) return { kind: "Radio", name: "Videos similares" };
  if (contextId.startsWith("radio:") || contextId.startsWith("smart:")) return { kind: "Radio", name: "Canciones similares" };
  if (contextId.startsWith("youtube-search:") || contextId.startsWith("search:")) {
    const raw = contextId.replace(/^(youtube-search|search):/, "").replace(/:videos$/, "");
    let query = raw;
    try { query = decodeURIComponent(raw); } catch { /* usar el texto tal cual */ }
    return { kind: "Búsqueda", name: query ? `«${query}»` : "Resultados" };
  }
  if (contextId.startsWith("artist:")) return { kind: "Artista", name: "Sus canciones" };
  if (contextId === "song-route" || contextId === "search-discover") return { kind: "Inicio", name: "Descubrimientos" };
  const local = getLocalPlaylistById(contextId);
  if (local) return { kind: "Playlist", name: local.name };
  return { kind: "Playlist", name: "Tu selección" };
}

export default function NowPlayingPanel({
  onClose,
  navigate,
}: {
  onClose: () => void;
  navigate?: (v: View) => void;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 60);
  const p = usePlayer();
  const animatedBackdrop = useAnimatedBackdrop();
  useTasteProfile(); // Las reacciones locales refrescan aquí y ajustan futuras recomendaciones.
  const eq = useEqualizer();
  const reverb = useReverb();
  const spatial = useSpatial8D();
  const creativeFx = useCreativeFx();
  const { current, queue, queueIndex, durationMs } = p;
  const recommendationFeedback = current?.isRecommended ? getRecommendationFeedback(current) : null;
  const positionMs = usePlayerClock(); // letras y barra fluidas sin re-render global
  const blindDuel = isBlindPlaybackContext(p.contextId);
  const blindLabel = blindPlaybackLabels(p.contextId).title;
  // Menú «⋮» de la canción (hoja estilo Spotify) y fuente de la cabecera.
  const [sheetOpen, setSheetOpen] = useState(false);
  const source = playbackSource(p.contextId);
  const seek = useDrag((r) => current && durationMs > 0 && p.seek(Math.round(r * durationMs)));
  const seekRatio = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const modeMeta = MODE_OPTIONS.find((m) => m.mode === p.shuffleMode) ?? MODE_OPTIONS[0];
  const ModeIcon = modeMeta.Icon;
  // Sin conexión el ciclo salta Full Random (necesita Spotify): si no, el botón
  // fallaba al pasar por él y atrapaba al usuario en el Modo Temática.
  const online = useOnline();
  const nextMode = nextPlaybackMode(p.shuffleMode, online);
  const { likedOf, toggle } = useLikes([current]);
  /* Gestos sobre la portada (Spotify): deslizar = otra canción, abajo = cerrar,
     doble toque = «Me gusta» con un corazón animado. */
  const [heartBurst, setHeartBurst] = useState(0);
  // Solo ONDA Test por ahora (PLAYER_DRAG_CHANNELS); en el resto, la portada sigue cerrando al deslizar.
  const dragToClose = isOn(useChannel(), PLAYER_DRAG_CHANNELS);
  const coverGestures = useSwipeGestures({
    onSwipeLeft: current ? () => p.next() : undefined,
    onSwipeRight: current ? () => p.previous() : undefined,
    onSwipeDown: dragToClose ? undefined : () => onClose(),
    onDoubleTap: current && canLike(current) ? () => {
      setHeartBurst((n) => n + 1);
      if (!likedOf(current)) void toggle(current);
    } : undefined,
  });
  const [explanationForKey, setExplanationForKey] = useState<string | null>(null);
  const [showEq, setShowEq] = useState(false);
  const [showKaraoke, setShowKaraoke] = useState(false);
  const [showPlaybackTuning, setShowPlaybackTuning] = useState(false);
  const [showCrossfade, setShowCrossfade] = useState(false);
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
  // Media3 aplica PlaybackParameters a través de SonicAudioProcessor; reconfigurarlo en cada evento del deslizador puede causar artefactos audibles.
  const initialTuning = { speed: p.playbackSpeed, pitch: p.pitchSemitones };
  const tuningDraftRef = useRef(initialTuning);
  const lastAppliedTuningRef = useRef(initialTuning);
  const [tuningDraft, setTuningDraft] = useState(initialTuning);
  const updateTuningDraft = (values: Partial<typeof initialTuning>) => {
    const next = { ...tuningDraftRef.current, ...values };
    tuningDraftRef.current = next;
    setTuningDraft(next);
  };
  const applyTuningDraft = () => {
    const next = tuningDraftRef.current;
    const last = lastAppliedTuningRef.current;
    if (next.speed === last.speed && next.pitch === last.pitch) return;
    lastAppliedTuningRef.current = next;
    p.setPlaybackTuning(next.speed, next.pitch);
  };
  const applyAudioEffectPreset = (preset: (typeof AUDIO_EFFECT_PRESETS)[number]) => {
    eq.setEnabled(true);
    eq.applyPreset(preset.equalizer);
    reverb.setType(preset.reverb);
    reverb.setAmount(preset.reverbAmount);
    creativeFx.setType(preset.creativeFx);
    creativeFx.setAmount(preset.creativeFxAmount);
    if (preset.id === "spatial") spatial.applyStyle("orbit");
    else {
      spatial.setEnabled(preset.spatial8d);
      if (!preset.spatial8d) spatial.setRealism(false);
    }
    spatial.setRoominess(preset.roominess);
    spatial.setPath(preset.spatialPath ?? "orbit");
    // El perfil es un sonido completo: también fija el carácter (Original si no trae uno).
    setToneShaping({ ...NEUTRAL_TONE, ...preset.tone });

    const tuning = { speed: preset.speed, pitch: preset.pitch };
    tuningDraftRef.current = tuning;
    lastAppliedTuningRef.current = tuning;
    setTuningDraft(tuning);
    p.setPlaybackTuning(tuning.speed, tuning.pitch);
  };
  const shareCurrent = () => {
    if (!current) return;
    const text = `${current.title} — ${artistLine(current)}`;
    const url = trackShareLink(current);
    if (isAndroid()) {
      void Onda.share({ title: current.title, text, url }).catch(() => undefined);
    } else if (typeof navigator.share === "function") {
      void navigator.share({ title: current.title, text, url: url || window.location.href }).catch(() => undefined);
    }
  };
  const [momentForm, setMomentForm] = useState<{ trackKey: string; note: string } | null>(null);
  // Hoja de créditos abierta desde la tarjeta «Créditos» (de la canción que sonaba al tocar).
  const [creditsFor, setCreditsFor] = useState<Track | null>(null);
  // Color de la portada para teñir tarjetas y la cabecera compacta, como Spotify.
  const coverColor = useDominantColor(current?.image);
  const goTo = navigate
    ? (view: View) => {
        // En el teléfono el reproductor tapa la vista y se cierra; en PC es un panel lateral y se queda.
        if (!window.matchMedia?.("(min-width: 1280px)")?.matches) onClose();
        navigate(view);
      }
    : undefined;
  const openArtist = goTo ? (id: string) => goTo({ type: "artist", id }) : undefined;

  /* Cabecera compacta (como Spotify): al bajar hacia las tarjetas, arriba
     quedan la canción, el play y una línea de progreso. Se activa cuando el
     transporte sale por arriba del área con scroll. */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Arrastrar el reproductor hacia abajo desde cualquier punto, siguiendo el dedo.
  const panelRef = useRef<HTMLElement | null>(null);
  const backdropRef = useRef<HTMLButtonElement | null>(null);
  usePanelDragDismiss(panelRef, scrollRef, backdropRef, onClose, dragToClose);
  const transportRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const hasCurrent = Boolean(current);
  useEffect(() => {
    const root = scrollRef.current;
    const target = transportRef.current;
    if (!hasCurrent || !root || !target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        // En PC el transporte vive en la barra de abajo (aquí está oculto): sin cabecera compacta.
        const hidden = entry.boundingClientRect.height === 0;
        const above = entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0) + 1;
        setCompact(!hidden && !entry.isIntersecting && above);
      },
      { root, threshold: 0 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasCurrent, blindDuel]);

  const { data: lyrics } = useSWR<LyricsResponse>(
    current?.spotifyId && !blindDuel ? `lyrics/${current.spotifyId}` : null,
    (path: string) => sp<LyricsResponse>(path),
    { shouldRetryOnError: false },
  );

  /* Traducción de letra a español, línea por línea (se conserva startMs, así
     el sync y el seek al tocar una línea siguen funcionando). La preferencia
     de idioma persiste entre canciones (cambia de tema con "Español" activo
     y el nuevo tema se traduce solo); las traducciones se cachean en
     localStorage por track, así la segunda vez es instantáneo. */
  const [lyricsLang, setLyricsLang] = useState<"orig" | "es">("orig");
  const [trans, setTrans] = useState<{ trackKey: string; lines: (string | null)[] } | null>(null);
  const [transProgress, setTransProgress] = useState(0);
  const abortTransRef = useRef<{ aborted: boolean } | null>(null);
  // trackKey de la ejecución EN CURSO (null al terminar, incluso si falló):
  // así un fallo no "mata" el botón y se puede reintentar con otro clic.
  const inflightKeyRef = useRef<string | null>(null);
  const trackKey = current?.key ?? "";
  const showMomentForm = momentForm?.trackKey === trackKey;
  const momentNote = showMomentForm ? momentForm.note : "";

  const lines = useMemo(() => lyrics?.lines ?? [], [lyrics]);
  // «Letras traducidas» (Configuración): la traducción debajo de la letra original.
  const lyricsBelow = useLyricsBelow(trackKey, lines);
  // Compartir letra: abre la hoja para elegir qué líneas (desde la que suena).
  const [lyricShareFrom, setLyricShareFrom] = useState<number | null>(null);
  const below = lyricsLang === "orig" ? lyricsBelow : null;
  const displayLines = useMemo(() => {
    if (lyricsLang !== "es" || !trans || trans.trackKey !== trackKey) return lines;
    return lines.map((l, i) => (trans.lines[i] ? { ...l, words: trans.lines[i] as string } : l));
  }, [lines, trans, lyricsLang, trackKey]);

  const startTranslation = useCallback(async () => {
    if (!trackKey || lines.length === 0) return;
    if (inflightKeyRef.current === trackKey) return;
    if (abortTransRef.current) abortTransRef.current.aborted = true;
    const run = { aborted: false };
    abortTransRef.current = run;
    inflightKeyRef.current = trackKey;
    setTransProgress(0);
    setTrans(null);
    try {
      const result = await translateLyricsLines(
        trackKey,
        lines,
        (p) => {
          if (abortTransRef.current === run) setTransProgress(p);
        },
        run,
        (idx, text) => {
          if (abortTransRef.current !== run) return;
          setTrans((prev) => {
            const base =
              prev && prev.trackKey === trackKey
                ? [...prev.lines]
                : new Array<string | null>(lines.length).fill(null);
            base[idx] = text;
            return { trackKey, lines: base };
          });
        },
      );
      if (abortTransRef.current !== run) return;
      if (run.aborted) {
        setLyricsLang("orig");
        setTrans(null);
        setTransProgress(0);
        toast("No se pudo traducir la letra. Inténtalo de nuevo.");
      } else {
        setTrans({ trackKey, lines: result });
        setTransProgress(1);
      }
    } finally {
      if (inflightKeyRef.current === trackKey) inflightKeyRef.current = null;
    }
  }, [trackKey, lines]);

  const toggleLyricsLang = () => {
    if (lyricsLang === "es") {
      setLyricsLang("orig");
      return;
    }
    setLyricsLang("es");
    if (trans?.trackKey !== trackKey) void startTranslation();
  };

  // Si la preferencia está en "español" y falta la traducción del tema
  // actual (cambio de canción, primer uso o reintentos), arrancarla. Solo
  // kick-off asíncrono: no toca estado de forma síncrona.
  useEffect(() => {
    if (lyricsLang !== "es") return;
    if (trans?.trackKey === trackKey || inflightKeyRef.current === trackKey) return;
    void startTranslation();
  }, [lyricsLang, trans, trackKey, startTranslation]);

  /* Reordenar la cola por arrastre (ratón y táctil): el asa mueve la fila
     bajo el puntero en vivo; los listeners viven en window para que los
     re-renders no corten el gesto. */
  const rowRefs = useRef(new Map<number, HTMLDivElement | null>());
  const [dragAbs, setDragAbs] = useState<number | null>(null);
  const dragAbsRef = useRef<number | null>(null);
  const movedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const offlineIdx = useOfflineIndex();
  const savedNow = current ? offlineIdx.some((e) => e.key === current.key) : false;

  const startDrag = (e: React.PointerEvent, abs: number) => {
    e.preventDefault();
    dragAbsRef.current = abs;
    movedRef.current = false;
    setDragAbs(abs);
    const move = (ev: PointerEvent) => {
      const from = dragAbsRef.current;
      if (from === null) return;
      for (const [idx, el] of rowRefs.current) {
        if (!el || idx === from) continue;
        const r = el.getBoundingClientRect();
        if (ev.clientY >= r.top && ev.clientY <= r.bottom) {
          p.moveInQueue(from, idx);
          dragAbsRef.current = idx;
          movedRef.current = true;
          setDragAbs(idx);
          break;
        }
      }
    };
    const up = () => {
      if (movedRef.current) suppressClickRef.current = true;
      dragAbsRef.current = null;
      setDragAbs(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const upNext = queue.slice(queueIndex + 1, queueIndex + 31);
  let activeLineIdx = -1;
  if (lyrics?.synced && lines.length > 0) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (positionMs >= lines[i].startMs) {
        activeLineIdx = i;
        break;
      }
    }
  }
  // La línea que suena, sobre la portada (como la letra sobre el video de Spotify).
  const currentLine = activeLineIdx >= 0 ? (displayLines[activeLineIdx]?.words ?? "").trim() : "";
  const mainArtist = current?.artists[0] ?? null;

  if (blindDuel && current) {
    return (
      <>
        <button type="button" aria-label="Cerrar" onClick={onClose} className="fixed inset-0 z-[50] cursor-default bg-black/60 xl:hidden" />
        <aside className="fixed inset-x-0 bottom-0 top-14 z-[55] flex flex-col text-white rounded-t-2xl border-t border-white/10 bg-panel shadow-[0_-20px_60px_rgba(0,0,0,0.7)] xl:static xl:z-auto xl:w-[320px] xl:shrink-0 xl:rounded-lg xl:border-0 xl:shadow-none">
          <div className="flex items-center justify-between px-4 pb-1 pt-4"><p className="text-[15px] font-bold">Duelo a ciegas</p><button type="button" onClick={onClose} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-full text-sub hover:bg-hover hover:text-white"><X className="h-4.5 w-4.5" /></button></div>
          <div className="flex flex-1 flex-col items-center justify-center px-5 pb-8 text-center">
            <Cover src={null} alt="Portada oculta durante el duelo" className="h-44 w-44" rounded="rounded-2xl" />
            <p className="mt-5 text-xl font-extrabold">{blindLabel}</p>
            <p className="mt-1 text-sm text-sub">La canción y el artista se revelan después de votar.</p>
            <div className="mt-6 flex items-center gap-5"><button type="button" aria-label={p.paused ? "Reproducir" : "Pausar"} onClick={p.toggle} className="grid h-14 w-14 place-items-center rounded-full bg-white text-black">{p.paused ? <Play className="h-6 w-6 fill-current" /> : <Pause className="h-6 w-6 fill-current" />}</button><button type="button" onClick={() => p.seek(0)} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/75 hover:text-white">Reiniciar pista</button></div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      {/* fondo: tocar fuera cierra (solo móvil; en xl es panel lateral) */}
      <button
        ref={backdropRef}
        type="button"
        aria-label="Cerrar"
        onClick={onClose}
        className={`fixed inset-0 z-[50] cursor-default bg-black/60 xl:hidden ${dragToClose ? "animate-[fade-in_.2s_ease-out]" : ""}`}
      />
      <aside ref={panelRef} className={`fixed inset-x-0 bottom-0 top-14 z-[55] isolate flex text-white flex-col overflow-hidden rounded-t-2xl border-t border-white/10 bg-panel shadow-[0_-20px_60px_rgba(0,0,0,0.7)] ${dragToClose ? "animate-[sheet-up_.3s_cubic-bezier(.2,.8,.2,1)] will-change-transform" : ""} xl:relative xl:z-auto xl:w-[320px] xl:shrink-0 xl:animate-none xl:rounded-lg xl:border-0 xl:shadow-none`}>
      {animatedBackdrop && current?.image && (
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={current.image!}
            src={current.image!}
            alt=""
            className="np-backdrop-layer absolute inset-0 h-full w-full object-cover opacity-35 blur-3xl"
            style={{ animationPlayState: p.paused ? "paused" : "running" }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-panel/30 via-panel/60 to-panel" />
        </div>
      )}
      <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/20 xl:hidden" />
      {/* Cabecera estilo Spotify: bajar · fuente de reproducción · menú ⋮ */}
      <div className="flex items-center gap-1 px-2.5 pb-1 pt-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar reproductor"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/85 transition-colors hover:bg-hover hover:text-white"
        >
          <ChevronDown className="h-6 w-6" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[11px] font-medium text-white/70">
            {source.kind ? `Reproduciendo desde ${source.kind}` : "Reproduciendo"}
          </p>
          <p className="truncate text-[13px] font-bold text-white">{source.name}</p>
        </div>
        <button
          type="button"
          onClick={() => current && setSheetOpen(true)}
          disabled={!current}
          aria-label="Opciones de la canción"
          title="Opciones de la canción"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white/85 transition-colors hover:bg-hover hover:text-white disabled:opacity-30"
        >
          <MoreVertical className="h-5 w-5" />
        </button>
      </div>

      {!current ? (
        <p className="px-6 py-10 text-center text-sm text-sub">Dale al play a cualquier canción y aquí verás la cola y la letra.</p>
      ) : (
        <div ref={scrollRef} data-np-scroll className="flex-1 overflow-y-auto px-4 pb-6">
          {compact && (
            <div className="sticky top-0 z-20 -mx-4 h-0">
              <div
                className="absolute inset-x-0 top-0 border-b border-white/5 bg-[#242424] shadow-[0_8px_24px_rgba(0,0,0,0.45)] animate-[fade-in_.18s_ease-out]"
                style={{ backgroundColor: tintedCard(coverColor, 45) }}
              >
                <div className="flex items-center gap-3 px-4 py-2">
                  <button
                    type="button"
                    onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                    aria-label="Volver arriba del reproductor"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <Cover src={current.image} alt="" className="h-10 w-10 shrink-0" rounded="rounded-[4px]" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold">{current.title}</span>
                      <span className="block truncate text-xs text-white/70">{artistLine(current)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={p.toggle}
                    aria-label={p.paused ? "Reproducir canción" : "Pausar canción"}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-black transition-transform active:scale-95"
                  >
                    {p.paused ? <Play className="h-5 w-5 translate-x-[1px] fill-current" /> : <Pause className="h-5 w-5 fill-current" />}
                  </button>
                </div>
                <div className="h-0.5 bg-white/15">
                  <div className="h-full bg-white" style={{ width: `${seekRatio * 100}%` }} />
                </div>
              </div>
            </div>
          )}
          <div
            className="relative mb-4 mt-2 touch-pan-y select-none"
            {...coverGestures.bind}
            style={coverGestures.offset.x || coverGestures.offset.y
              ? { transform: `translate(${coverGestures.offset.x}px, ${coverGestures.offset.y}px)`, opacity: 1 - Math.min(0.5, Math.abs(coverGestures.offset.x) / 400) }
              : { transition: "transform .2s ease-out" }}
          >
            <div className="relative mx-auto w-[min(78vw,340px)] xl:w-full">
              <Cover src={current.image} alt={current.title} className="aspect-square w-full shadow-[0_20px_50px_rgba(0,0,0,0.6)]" rounded="rounded-lg" size={640} />
              {p.mixIncoming && (
                <OnlyOn channels={["android-test", "android"]}>
                  <MixLiveBadge from={current} to={p.mixIncoming} />
                </OnlyOn>
              )}
              {currentLine && (
                <p
                  key={activeLineIdx}
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 bottom-0 line-clamp-3 rounded-b-lg bg-gradient-to-t from-black/80 via-black/45 to-transparent px-4 pb-3 pt-10 text-center text-[15px] font-extrabold leading-snug text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.6)] animate-[fade-in_.25s_ease-out]"
                >
                  {currentLine}
                </p>
              )}
            </div>
            {heartBurst > 0 && (
              <span key={heartBurst} className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
                <Heart className="h-24 w-24 fill-green text-green drop-shadow-[0_6px_20px_rgba(0,0,0,0.6)] animate-[heart-burst_.8s_ease-out_forwards]" />
              </span>
            )}
            <EqBars active={!p.paused} className="absolute bottom-3 left-3 h-4 max-xl:hidden" />
          </div>
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={`truncate text-xl font-bold ${current.isRecommended ? "track-glow" : ""}`}>
                {current.title}
              </p>
              <p className="truncate text-[15px] text-sub">{artistLine(current)}</p>
              {(current.isRecommended || current.themeTag) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {current.isRecommended && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-200">
                      <Sparkles className="h-2.5 w-2.5" />
                      {current.recommendBadge || "Recomendada"}
                    </span>
                  )}
                  {current.themeTag && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-bold text-cyan-200">
                      <Layers className="h-2.5 w-2.5" />
                      {current.themeTag}
                    </span>
                  )}
                </div>
              )}
              {current.isRecommended && !blindDuel && (
                <div className="mt-2">
                  <button
                    type="button"
                    aria-expanded={explanationForKey === current.key}
                    aria-controls={`recommendation-reason-${encodeURIComponent(current.key)}`}
                    onClick={() => setExplanationForKey((key) => key === current.key ? null : current.key)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold text-emerald-200/80 transition-colors hover:bg-emerald-300/10 hover:text-emerald-100"
                  >
                    <CircleHelp className="h-3 w-3" /> ¿Por qué esta recomendación?
                  </button>
                  {explanationForKey === current.key && (
                    <p id={`recommendation-reason-${encodeURIComponent(current.key)}`} className="mt-1 max-w-md rounded-lg border border-emerald-300/15 bg-emerald-300/[0.05] px-2.5 py-2 text-[11px] leading-relaxed text-white/75">
                      {current.recommendationReason ?? "La elegimos a partir de tus artistas afines y tu historial de escucha."}
                    </p>
                  )}
                </div>
              )}
              {current.isRecommended && !blindDuel && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] text-white/50">¿Te gusta esta recomendación?</span>
                  <button
                    type="button"
                    aria-label="Quiero más recomendaciones como esta"
                    aria-pressed={recommendationFeedback === "more"}
                    onClick={() => {
                      const next = recordRecommendationFeedback(current, "more");
                      toast(next ? "Buscaremos más canciones de esta vibra." : "Preferencia quitada.");
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-bold transition-colors ${recommendationFeedback === "more" ? "border-green/50 bg-green/15 text-green-hi" : "border-white/10 text-white/65 hover:text-white"}`}
                  >
                    <ThumbsUp className="h-3 w-3" /> Más de esto
                  </button>
                  <button
                    type="button"
                    aria-label="No quiero recomendaciones como esta"
                    aria-pressed={recommendationFeedback === "less"}
                    onClick={() => {
                      const next = recordRecommendationFeedback(current, "less");
                      toast(next ? "Entendido: ajustaremos tus próximas recomendaciones." : "Preferencia quitada.");
                    }}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-bold transition-colors ${recommendationFeedback === "less" ? "border-rose-300/40 bg-rose-400/10 text-rose-200" : "border-white/10 text-white/65 hover:text-white"}`}
                  >
                    <ThumbsDown className="h-3 w-3" /> No para mí
                  </button>
                </div>
              )}
            </div>
            <div className="mt-1 flex shrink-0 items-center gap-1">
              {!blindDuel && <ShareTrackCard track={current} />}
              <button
                type="button"
                onClick={() => void (savedNow ? p.removeOfflineCurrent() : p.saveOfflineCurrent())}
                aria-label={savedNow ? "Quitar de sin conexión" : "Guardar para oír sin conexión"}
                title={savedNow ? "Guardada · tocar para quitar" : "Guardar para oír sin conexión"}
                className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${savedNow ? "text-green hover:bg-white/10" : "text-sub hover:bg-white/10 hover:text-white"}`}
              >
                {savedNow ? <Check className="h-4.5 w-4.5" /> : <Download className="h-4.5 w-4.5" />}
              </button>
              <button
                type="button"
                onClick={() => setMomentForm(showMomentForm ? null : { trackKey, note: "" })}
                aria-label={`Guardar momento en ${msToTime(positionMs)}`}
                title={`Guardar este instante · ${msToTime(positionMs)}`}
                className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${showMomentForm ? "bg-cyan-200/15 text-cyan-100" : "text-sub hover:bg-white/10 hover:text-white"}`}
              >
                <BookmarkPlus className="h-4.5 w-4.5" />
              </button>
              {canLike(current) && (
                <HeartBtn liked={likedOf(current)} onToggle={() => void toggle(current)} size={20} visible />
              )}
            </div>
          </div>

          {showMomentForm && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!current) return;
                try {
                  const saved = saveMoment(current, positionMs, momentNote);
                  setMomentForm(null);
                  toast(`Momento guardado · ${msToTime(saved.positionMs)}`);
                } catch (error) {
                  toast((error as Error).message || "No se pudo guardar este momento.");
                }
              }}
              className="mb-4 rounded-2xl border border-cyan-200/15 bg-cyan-100/[0.035] p-3"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="saved-moment-note" className="text-xs font-extrabold">Guardar el instante {msToTime(positionMs)}</label>
                <span className="text-[11px] text-white/40">Solo en este navegador</span>
              </div>
              <textarea
                id="saved-moment-note"
                value={momentNote}
                onChange={(event) => setMomentForm({ trackKey, note: event.target.value })}
                maxLength={180}
                rows={2}
                placeholder="¿Qué quieres recordar de esta parte?"
                className="w-full resize-none rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-xs text-white outline-none placeholder:text-white/35 focus:border-cyan-200/40"
                autoFocus
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-white/40">{momentNote.length}/180</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setMomentForm(null)} className="rounded-full border border-white/10 px-3 py-1.5 text-[11px] font-bold text-white/65 hover:text-white">Cancelar</button>
                  <button type="submit" disabled={!momentNote.trim()} className="inline-flex items-center gap-1.5 rounded-full bg-cyan-100 px-3.5 py-1.5 text-[11px] font-extrabold text-black transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"><BookmarkPlus className="h-3 w-3" />Guardar</button>
                </div>
              </div>
            </form>
          )}

          {showPlaybackTuning && p.engineNow === "native" && (
            <section aria-label="Modificación de audio" className="mb-4 rounded-xl border border-white/10 bg-card p-4">
              <div className="mb-3">
                <p className="text-xs font-extrabold uppercase tracking-wider text-sub">Perfiles rápidos</p>
                <p className="mt-1 text-[11px] text-sub/80">Combinan ecualización, reverb, efectos creativos, audio 8D y velocidad/tono.</p>
              </div>
              <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Perfiles de modificación de audio">
                {AUDIO_EFFECT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    aria-label={`Aplicar perfil ${preset.label}: ${preset.description}`}
                    onClick={() => applyAudioEffectPreset(preset)}
                    className="min-h-14 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2 text-left transition-colors hover:border-green/30 hover:bg-green/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green"
                  >
                    <span className="block text-xs font-extrabold text-white">{preset.label}</span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-sub">{preset.description}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowEq((open) => !open)}
                aria-expanded={showEq}
                aria-controls="advanced-audio-controls"
                className="mb-3 flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2.5 text-left transition-colors hover:border-green/30 hover:bg-white/[0.06]"
              >
                <span className="flex items-center gap-2 text-xs font-bold text-white">
                  <SlidersHorizontal className="h-4 w-4 text-green" />
                  Ajustes avanzados · ecualizador, reverb y 8D
                </span>
                <span className="text-[11px] font-bold text-green">{showEq ? "Ocultar" : "Abrir"}</span>
              </button>
              {showEq && <div id="advanced-audio-controls" className="mb-4 rounded-xl border border-white/10 bg-card p-3 sm:p-4">
                <EqualizerPanel />
              </div>}
              <div className="mb-1 flex items-center justify-between gap-3">
                <div><p className="text-sm font-bold">Velocidad</p><p className="text-[11px] text-sub">Sin alterar el tono</p></div>
                <span className="text-sm font-extrabold tabular-nums text-green">{tuningDraft.speed.toFixed(2)}×</span>
              </div>
              <input
                type="range" min={0.5} max={2} step={0.05} value={tuningDraft.speed}
                onChange={(event) => updateTuningDraft({ speed: Number(event.target.value) })}
                onPointerUp={applyTuningDraft} onPointerCancel={applyTuningDraft} onKeyUp={applyTuningDraft} onBlur={applyTuningDraft}
                className="onda-range w-full" aria-label="Velocidad de reproducción"
              />
              <div className="mb-4 mt-1 flex justify-between text-[11px] text-sub"><span>0.5×</span><span>1×</span><span>2×</span></div>
              <div className="mb-1 flex items-center justify-between gap-3">
                <div><p className="text-sm font-bold">Tono</p><p className="text-[11px] text-sub">Independiente de la velocidad</p></div>
                <span className="text-sm font-extrabold tabular-nums text-green">{tuningDraft.pitch === 0 ? "Natural" : `${tuningDraft.pitch > 0 ? "+" : ""}${tuningDraft.pitch} st`}</span>
              </div>
              <input
                type="range" min={-12} max={12} step={1} value={tuningDraft.pitch}
                onChange={(event) => updateTuningDraft({ pitch: Number(event.target.value) })}
                onPointerUp={applyTuningDraft} onPointerCancel={applyTuningDraft} onKeyUp={applyTuningDraft} onBlur={applyTuningDraft}
                className="onda-range w-full" aria-label="Tono en semitonos"
              />
              <div className="mt-1 flex justify-between text-[11px] text-sub"><span>−12 st</span><span>Natural</span><span>+12 st</span></div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <p className="text-[11px] leading-relaxed text-sub">El ajuste se aplica al soltar el control para evitar reajustes repetidos del audio durante el arrastre.</p>
                <button
                  type="button"
                  onClick={() => { updateTuningDraft({ speed: 1, pitch: 0 }); applyTuningDraft(); }}
                  className="shrink-0 rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-bold text-sub hover:text-white"
                >
                  Restablecer
                </button>
              </div>
            </section>
          )}
          {/* Transporte completo en móvil (en escritorio vive en la barra) */}
          <div ref={transportRef} className="mb-4 xl:hidden">
            <div className="mb-1 flex items-center gap-2">
              <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-sub">
                {msToTime(positionMs)}
              </span>
              <div
                ref={seek.ref}
                data-no-panel-drag
                onPointerDown={current && durationMs > 0 ? seek.onPointerDown : undefined}
                className="h-6 flex-1 cursor-pointer touch-none"
              >
                <div className="relative top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20">
                  <div className="h-full rounded-full bg-white" style={{ width: `${seekRatio * 100}%` }} />
                </div>
              </div>
              <span className="w-10 shrink-0 text-[11px] tabular-nums text-sub">{msToTime(durationMs)}</span>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                aria-label="Modo de reproducción"
                title={`${modeMeta.label} (toca para cambiar)`}
                onClick={() => void p.setShuffleMode(nextMode)}
                className={`grid h-10 w-10 place-items-center rounded-full transition-colors ${
                  p.shuffleMode !== "off" ? `${modeMeta.accent} bg-white/10` : "text-sub hover:text-white"
                }`}
              >
                {p.shuffleBusy ? (
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-300" />
                ) : (
                  <ModeIcon className="h-5 w-5" />
                )}
              </button>
              <button
                type="button"
                aria-label="Anterior"
                onClick={p.previous}
                disabled={!current}
                className="grid h-10 w-10 place-items-center text-white transition-transform active:scale-90 disabled:opacity-30"
              >
                <SkipBack className="h-6 w-6 fill-current" />
              </button>
              <button
                type="button"
                aria-label={p.paused ? "Reproducir" : "Pausar"}
                onClick={p.toggle}
                disabled={!current}
                className="grid h-14 w-14 place-items-center rounded-full bg-white text-black transition-transform active:scale-95 disabled:opacity-30"
              >
                {p.buffering ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : p.paused ? (
                  <Play className="h-6 w-6 translate-x-[1px] fill-current" />
                ) : (
                  <Pause className="h-6 w-6 fill-current" />
                )}
              </button>
              <button
                type="button"
                aria-label="Siguiente"
                onClick={p.next}
                disabled={!current}
                className="grid h-10 w-10 place-items-center text-white transition-transform active:scale-90 disabled:opacity-30"
              >
                <SkipForward className="h-6 w-6 fill-current" />
              </button>
              <button
                type="button"
                aria-label="Repetir"
                onClick={p.cycleRepeat}
                className={`grid h-10 w-10 place-items-center ${
                  p.repeatMode ? "text-green" : "text-sub hover:text-white"
                }`}
              >
                {p.repeatMode === 2 ? <Repeat1 className="h-5 w-5" /> : <Repeat className="h-5 w-5" />}
              </button>
            </div>
            {/* Fila inferior estilo Spotify: actividad a la izquierda, compartir y cola a la derecha */}
            <div className="mt-3 flex items-center justify-between px-1">
              <EqBars active={!p.paused} className="h-4" />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={shareCurrent}
                  aria-label="Compartir canción"
                  title="Compartir esta canción"
                  className="grid h-10 w-10 place-items-center rounded-full text-sub transition-colors hover:bg-hover hover:text-white"
                >
                  <Share2 className="h-5 w-5" />
                </button>
                {navigate && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate({ type: "queue" });
                    }}
                    aria-label="Ver la cola de reproducción"
                    title="Cola de reproducción"
                    className="grid h-10 w-10 place-items-center rounded-full text-sub transition-colors hover:bg-hover hover:text-white"
                  >
                    <ListMusic className="h-5 w-5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void p.startRadio()}
              className="flex flex-1 items-center justify-center gap-2 rounded-full border border-line py-2.5 text-xs font-bold transition-colors hover:border-white"
            >
              <Radio className="h-4 w-4" />
              Radio de canción
            </button>
            <SleepButton />
            <button
              type="button"
              onClick={() => setShowCrossfade((v) => !v)}
              aria-pressed={showCrossfade}
              aria-label="Crossfade entre canciones"
              title={p.crossfadeSec > 0 ? `Crossfade: ${p.crossfadeSec}s` : "Crossfade desactivado"}
              className={`flex items-center justify-center gap-1.5 rounded-full border px-3.5 py-2.5 text-xs font-bold transition-colors ${
                p.crossfadeSec > 0 || showCrossfade
                  ? "border-green bg-green text-black"
                  : "border-line text-white hover:border-white"
              }`}
            >
              <AudioWaveform className="h-4 w-4" />
              {p.crossfadeSec > 0 ? `${p.crossfadeSec}s` : "Crossfade"}
            </button>
            {p.engineNow === "native" && (
              <button
                type="button"
                onClick={() => setShowPlaybackTuning((v) => !v)}
                aria-pressed={showPlaybackTuning}
                title={`Modificación de audio · ${p.playbackSpeed.toFixed(2)}× · tono ${p.pitchSemitones > 0 ? "+" : ""}${p.pitchSemitones} st`}
                className={`flex items-center justify-center gap-1.5 rounded-full border px-3.5 py-2.5 text-xs font-bold transition-colors ${
                  showPlaybackTuning || p.playbackSpeed !== 1 || p.pitchSemitones !== 0
                    ? "border-green bg-green text-black"
                    : "border-line text-white hover:border-white"
                }`}
              >
                <Gauge className="h-4 w-4" />
                Audio
              </button>
            )}
            {navigate && p.engineNow === "native" && (
              <button
                type="button"
                onClick={() => { navigate({ type: "djmix" }); onClose(); }}
                aria-label="Mezclador DJ"
                title="Mezclador DJ: transición en vivo a la siguiente canción"
                className={`flex items-center justify-center gap-1.5 rounded-full border px-3.5 py-2.5 text-xs font-bold transition-colors ${
                  p.mixing ? "border-cyan-300 bg-cyan-400/20 text-cyan-200" : "border-line text-white hover:border-white"
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
                DJ
              </button>
            )}
          </div>

          {showCrossfade && (
            <section aria-label="Panel de crossfade" className="mb-3 rounded-xl border border-white/10 bg-card p-4">
              <div className="mb-1 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold">Crossfade entre canciones</p>
                  <p className="text-[11px] text-sub">Esta canción se enciende fundiéndose con la siguiente</p>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-green">
                  {p.crossfadeSec === 0 ? "Apagado" : `${p.crossfadeSec}s`}
                </span>
              </div>
              <input
                type="range" min={0} max={12} step={1} value={p.crossfadeSec}
                onChange={(e) => p.setCrossfade(Number(e.target.value))}
                className="onda-range mt-1.5 w-full" aria-label="Segundos de crossfade"
              />
              <div className="mt-1 flex justify-between text-[11px] font-bold text-sub">
                <span>0s (apagado)</span><span>6s</span><span>12s</span>
              </div>
              <div className="mt-3">
                  <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sub/80">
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
                  <p className="mt-1 text-[11px] leading-snug text-sub/60">
                    Potencia mantiene el volumen parejo durante todo el cruce.
                  </p>
                </div>
            </section>
          )}

          {/* Tarjetas como en Spotify: letra, artista, créditos y «Explora». */}
          {lines.length > 0 && (
            <LyricsPreviewCard
              lines={displayLines}
              activeLineIdx={activeLineIdx}
              synced={lyrics?.synced ?? false}
              color={coverColor}
              onSeek={(ms) => p.seek(ms)}
              onExpand={() => setShowKaraoke(true)}
              lang={lyricsLang}
              onToggleLang={() => void toggleLyricsLang()}
              transProgress={transProgress}
              below={below}
              onShare={(from) => setLyricShareFrom(from)}
            />
          )}
          {lyricShareFrom !== null && (
            <LyricShareSheet track={current} lines={displayLines} synced={lyrics?.synced ?? false} from={lyricShareFrom} onClose={() => setLyricShareFrom(null)} />
          )}
          {showKaraoke && lines.length > 0 && (
            <KaraokeOverlay
              lines={displayLines}
              activeLineIdx={activeLineIdx}
              synced={lyrics?.synced ?? false}
              positionMs={positionMs}
              title={current.title}
              artist={artistLine(current)}
              onSeek={(ms) => p.seek(ms)}
              onClose={() => setShowKaraoke(false)}
              lang={lyricsLang}
              onToggleLang={() => void toggleLyricsLang()}
              transProgress={transProgress}
              below={below}
            />
          )}

          {online && mainArtist?.id && (
            <ArtistAboutCard key={mainArtist.id} artistId={mainArtist.id} fallbackName={mainArtist.name} onOpenArtist={openArtist} />
          )}
          {online && (
            <CreditsCard
              key={`credits-${current.key}`}
              track={current}
              onShowAll={() => setCreditsFor(current)}
              onOpenArtist={openArtist}
            />
          )}
          {online && (
            <ExploreCard
              key={`explore-${current.key}`}
              track={current}
              artistId={mainArtist?.id ?? null}
              artistName={mainArtist?.name || artistLine(current)}
              onOpenArtist={openArtist}
              onSongRadio={() => void p.startRadio()}
              onArtistRadio={(tracks, contextId) => {
                // Igual que «Radio» en la página del artista: sus canciones y luego la radio.
                p.play(tracks, 0, contextId);
                window.setTimeout(() => void p.startRadio(contextId), 1500);
              }}
            />
          )}

          <label className="mb-5 flex cursor-pointer items-center justify-between rounded-lg bg-card px-4 py-3 text-sm">
            <span>
              <span className="block font-bold">Reproducción automática</span>
              <span className="block text-xs text-sub">Al acabar la cola, sigue con radio de Spotify</span>
            </span>
            <input
              type="checkbox"
              checked={p.autoplay}
              onChange={(e) => p.setAutoplay(e.target.checked)}
              className="h-5 w-5 accent-[#1db954]"
            />
          </label>

          {upNext.length > 0 && (
            <div className="rounded-lg bg-card p-2">
              <div className="flex items-center justify-between px-2 py-2">
                <p className="text-sm font-bold">A continuación</p>
                <div className="flex items-center gap-3">
                  {navigate && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate({ type: "queue" });
                      }}
                      title="Ver toda la cola de reproducción"
                      className="text-[11px] font-bold text-green transition-colors hover:text-white"
                    >
                      Ver cola completa →
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => p.dedupeQueue()}
                    title="Quitar canciones repetidas de la cola"
                    className="text-[11px] font-bold text-sub transition-colors hover:text-white"
                  >
                    Quitar duplicados
                  </button>
                </div>
              </div>
              {upNext.map((t, i) => {
                const abs = queueIndex + 1 + i;
                const dragging = dragAbs === abs;
                return (
                  <div
                    key={`${t.key}-${i}`}
                    ref={(el) => {
                      if (el) rowRefs.current.set(abs, el);
                      else rowRefs.current.delete(abs);
                    }}
                    className={`flex items-center gap-1 rounded-md transition-opacity ${dragging ? "bg-white/10 opacity-70" : ""} ${dragAbs !== null ? "select-none" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (suppressClickRef.current) {
                          suppressClickRef.current = false;
                          return;
                        }
                        p.playAt(abs);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left hover:bg-white/10"
                    >
                      <Cover src={t.image} alt={t.title} className="h-10 w-10 shrink-0" rounded="rounded-[4px]" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className={`truncate text-sm font-medium ${t.isRecommended ? "track-glow" : ""}`}>
                            {t.title}
                          </span>
                          {t.isRecommended && (
                            <Sparkles className="h-3 w-3 shrink-0 text-emerald-300" />
                          )}
                        </span>
                        <span className="block truncate text-xs text-sub">
                          {t.themeTag ? `${t.themeTag} · ` : ""}
                          {artistLine(t)}
                        </span>
                      </span>
                    </button>
                    <span
                      role="button"
                      aria-label={`Arrastrar ${t.title} para reordenar`}
                      title="Arrastra para reordenar"
                      onPointerDown={(e) => startDrag(e, abs)}
                      className="grid h-10 w-8 shrink-0 cursor-grab touch-none place-items-center rounded-md text-sub/60 hover:bg-white/10 hover:text-white active:cursor-grabbing"
                    >
                      <GripVertical className="h-4 w-4" />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {creditsFor && (
        <CreditsSheet
          track={creditsFor}
          onClose={() => setCreditsFor(null)}
          navigate={goTo ? (view) => { setCreditsFor(null); goTo(view); } : undefined}
        />
      )}
      {sheetOpen && current && (
        <TrackSheet
          track={current}
          onClose={() => setSheetOpen(false)}
          navigate={navigate ? (v) => { setSheetOpen(false); onClose(); navigate(v); } : undefined}
          canJam={Boolean(navigate)}
          playlistId={current && p.contextId && /^(local_pl_|[A-Za-z0-9]{22}$)/.test(p.contextId) ? p.contextId : null}
        />
      )}
    </aside>
    </>
  );
}
