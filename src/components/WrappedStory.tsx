"use client";

import { createPortal } from "react-dom";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Share } from "@capacitor/share";
import { apiFetch } from "@/lib/backend";
import { getClientSession } from "@/lib/session-client";
import { publicWebUrl } from "@/lib/public-web";
import { buildPartyQuestions } from "@/lib/wrapped-party";
import { ArrowDown, ArrowLeft, AudioLines, Binoculars, Headphones, Cherry, ChevronDown, ChevronLeft, ChevronRight, Clover, Dices, FlaskRound, Gem, Hand, Heart, Loader2, ListMusic, LockKeyhole, Music2, PartyPopper, Play, Receipt, Share2, Sparkle, Volume2, VolumeX, X } from "lucide-react";
import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";
import { sp, spAllFast } from "@/lib/api";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { isAnnualWrappedAvailable, type AnnualWrappedStats } from "@/lib/annual-wrapped";
import { artistLine, pickImage, toTrack, type SpArtist, type SpTrack, type Track } from "@/lib/types";
import { isAndroid } from "@/lib/native";
import { usePlayerControls } from "@/hooks/player";
import type { WrappedMonthBreakdown, WrappedRankedPlaylist } from "@/lib/wrapped-rankings";
import type { WrappedStats } from "@/lib/wrapped";
import { useWrappedGenreRanking } from "@/lib/use-wrapped-genres";
import { tracksForWrappedGenre, type WrappedGenreCount } from "@/lib/wrapped-genres";
import { Cover } from "@/components/ui";
import { useStatsListeningHistory } from "@/lib/listening-history";
import { useListeningArchive } from "@/lib/listening-archive";
import {
  entriesInPeriod, hourLabel, introTrack as findIntroTrack, listeningPlace, listeningReceipt, soundStatus as findSoundStatus,
  albumFacts, artistCardStats, firstPlayOf, musicalAge, trackPeakDay, timeMachine as buildTimeMachine, wrappedPeriod, type ListeningReceipt,
  monthlySoundtrack, yearCalendar,
} from "@/lib/wrapped-2026";
import { canvasToPng, sharePngImage } from "@/lib/share-image";
import { CARD_H, CARD_W, cardFont, drawBackdrop, drawBrand, loadCover, roundedRect } from "@/lib/share-card";
import { useReleaseYears } from "@/lib/release-years";
import { toast } from "@/lib/toast";
import {
  getCachedWrappedHighlightRange,
  getWrappedPreviewRange,
  resolveWrappedHighlightRange,
  type WrappedPreviewRange,
} from "@/lib/wrapped-audio";

/**
 * Wrapped mensual/anual con tarjetas de portada, navegación por gesto y TOP 20.
 * Toda la música del Wrapped pasa por el reproductor global para que la barra,
 * la cola y los controles del sistema sigan sincronizados al salir de la historia.
 */

/** Animaciones solo si el sistema las permite (y nunca en entornos sin matchMedia, como jsdom). */
function wrappedMotionAllowed(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Dentro de la copia saliente de una lámina todo es una foto fija: ni contadores ni entradas. */
const WrappedStillContext = createContext(false);

/**
 * Cifra que cuenta desde 0 hasta su valor (ease-out), como las láminas de resumen anual.
 * El primer render ya contiene el valor final (accesible y estable para pruebas/captura);
 * el conteo solo reescribe el texto del nodo, sin re-renderizar la historia.
 */
function WrappedCountUp({ value, durationMs = 1150 }: { value: number; durationMs?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const still = useContext(WrappedStillContext);
  const formatted = value.toLocaleString("es-CO");
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || still || value <= 0 || !wrappedMotionAllowed()) return;
    let frame = 0;
    const started = performance.now();
    const paint = (now: number) => {
      const t = Math.min(1, (now - started) / durationMs);
      const eased = 1 - Math.pow(1 - t, 4);
      node.textContent = Math.round(value * eased).toLocaleString("es-CO");
      if (t < 1) frame = requestAnimationFrame(paint);
    };
    node.textContent = (0).toLocaleString("es-CO");
    frame = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(frame);
      node.textContent = value.toLocaleString("es-CO");
    };
  }, [value, durationMs, still]);
  return <span ref={ref}>{formatted}</span>;
}

function dayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) return date;
  return new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "numeric", month: "long" }).format(new Date(year, month - 1, day));
}

function sentenceCase(label: string): string {
  const first = label.charAt(0);
  return first ? `${first.toLocaleUpperCase("es-CO")}${label.slice(first.length)}` : label;
}

/* Posiciones del collage de playlists (centro x/y y ancho en % del escenario). */
const PLAYLIST_OVERVIEW_SLOTS = [
  { x: 27, y: 30, s: 41, r: 0 },
  { x: 69, y: 27, s: 36, r: 0 },
  { x: 19, y: 69, s: 33, r: 0 },
  { x: 46, y: 75, s: 24, r: 0 },
  { x: 79, y: 64, s: 36, r: 0 },
];
/* Al explorar, la elegida crece al centro. */
const PLAYLIST_FOCUS_SLOT = { x: 50, y: 50, s: 60, r: 0 };

/**
 * Las demás no saltan a casillas fijas: cada una conserva su dirección en el collage
 * (arriba a la izquierda sigue arriba a la izquierda), se encoge y se aparta lo justo
 * para asomarse por detrás de la elegida.
 */
function playlistSlotAround(index: number) {
  const base = PLAYLIST_OVERVIEW_SLOTS[index % PLAYLIST_OVERVIEW_SLOTS.length];
  const dx = base.x - PLAYLIST_FOCUS_SLOT.x;
  const dy = base.y - PLAYLIST_FOCUS_SLOT.y;
  const length = Math.hypot(dx, dy) || 1;
  return {
    x: Math.max(9, Math.min(91, PLAYLIST_FOCUS_SLOT.x + (dx / length) * 40)),
    y: Math.max(12, Math.min(88, PLAYLIST_FOCUS_SLOT.y + (dy / length) * 36)),
    s: Math.round(base.s * 0.6),
    r: 0,
  };
}

/**
 * «Tus top playlists»: collage sobre un remolino. Toca una portada para traerla al
 * centro con sus datos; el resto queda en los bordes para seguir explorando.
 */
function WrappedPlaylistSelector({
  items,
  facts,
  selectedIndex,
  onSelect,
}: {
  items: WrappedRankedPlaylist[];
  facts: string[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const selected = selectedIndex >= 0 ? items[selectedIndex] ?? null : null;
  return (
    <div data-testid="wrapped-playlist-overview" data-playlist-rank={selected ? selectedIndex + 1 : 0} className="wrapped-playlist-picker w26-playlists">
      <p className="wrapped-slide-kicker w26-heading">Tus top playlists</p>
      {!selected && <p className="w26-text w26-text--xs w26-playlists__hint">Toca para explorar</p>}
      <div className="w26-playlists__stage">
        <span className="w26-swirl" aria-hidden="true" />
        {items.map((playlist, index) => {
          const slot = selected
            ? index === selectedIndex ? PLAYLIST_FOCUS_SLOT : playlistSlotAround(index)
            : PLAYLIST_OVERVIEW_SLOTS[index % PLAYLIST_OVERVIEW_SLOTS.length];
          return (
            <button
              key={playlist.id}
              type="button"
              data-wrapped-control="true"
              aria-label={`Explorar playlist TOP ${index + 1}: ${playlist.name}`}
              aria-pressed={index === selectedIndex}
              onClick={() => onSelect(index === selectedIndex ? -1 : index)}
              className={`w26-playlists__cover pointer-events-auto ${index === selectedIndex ? "is-focus" : ""}`}
              style={{
                left: `${slot.x}%`,
                top: `${slot.y}%`,
                width: `${slot.s}%`,
                "--cover-rotate": `${slot.r}deg`,
                "--cover-i": index,
              } as CSSProperties}
            >
              <Cover src={playlist.image} alt="" className="w26-playlists__image h-full w-full" rounded="rounded-none" />
            </button>
          );
        })}
      </div>
      {selected ? (
        <div key={selected.id} className="w26-playlists__detail">
          <h2 className="wrapped-playlist-picker__title w26-title">{selectedIndex + 1} {selected.name}</h2>
          <p className="w26-text w26-text--xs">{selected.plays.toLocaleString("es-CO")} reproducciones totales.</p>
          {facts[selectedIndex] && <p className="w26-text w26-text--xs">{facts[selectedIndex]}</p>}
        </div>
      ) : (
        <ol className="w26-playlists__list">
          {items.map((playlist, index) => (
            <li key={playlist.id} style={{ "--row-i": index } as CSSProperties}>{index + 1} {playlist.name}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Miniatura de 64 px para portadas de Spotify: la cuadrícula carga decenas a la vez. */
function wrappedThumb(url: string | null): string | null {
  if (!url) return null;
  return url.replace(/ab67616d0000b273|ab67616d00001e02/, "ab67616d00004851");
}

/** Camino del foco por la cuadrícula de portadas: salta y termina en el centro. */
function songScanPath(seed: number, cols: number, rows: number) {
  let hash = (seed * 2654435761) >>> 0;
  const random = () => {
    hash = (hash * 1103515245 + 12345) >>> 0;
    return (hash % 1000) / 1000;
  };
  const steps = Array.from({ length: 5 }, () => ({
    c: 1 + Math.floor(random() * (cols - 2)),
    r: 1 + Math.floor(random() * (rows - 2)),
  }));
  steps.push({ c: Math.floor(cols / 2), r: Math.floor(rows / 2) });
  return steps;
}

/**
 * Cuenta regresiva de canciones: una cuadrícula tenue de portadas de lo que
 * escuchaste; un foco las recorre y se detiene en la elegida, que crece al centro.
 */
/**
 * Cuadrícula que «elige» la canción y luego hace zoom de cámara sobre la casilla elegida
 * hasta que esa casilla ES la portada grande: no hay cambio de imagen, es el mismo elemento.
 */
function WrappedSongScan({ images, chosenImage, seed, zoom, hidden }: { images: (string | null)[]; chosenImage: string | null; seed: number; zoom: boolean; hidden?: boolean }) {
  const cols = 6;
  const rows = 9;
  const path = useMemo(() => songScanPath(seed, cols, rows), [seed]);
  // Si la lámina ya llega revelada (movimiento reducido), el foco aterriza al instante.
  const [step, setStep] = useState(() => (zoom ? path.length - 1 : 0));
  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<{ x: number; y: number; k: number; ox: number; oy: number } | null>(null);
  useEffect(() => {
    if (step >= path.length - 1) return;
    const timer = window.setInterval(() => setStep((current) => {
      if (current >= path.length - 1) window.clearInterval(timer);
      return Math.min(path.length - 1, current + 1);
    }), 240);
    return () => window.clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  const spot = path[step] ?? path[0];
  const landed = step === path.length - 1;
  const target = path[path.length - 1];
  const targetIndex = target.r * cols + target.c;
  useLayoutEffect(() => {
    if (!zoom || !landed) return;
    const root = rootRef.current;
    const grid = gridRef.current;
    const tile = grid?.children[targetIndex] as HTMLElement | undefined;
    if (!root || !grid || !tile || tile.offsetWidth === 0) return;
    // Destino: el tamaño y la posición de la portada grande (60vw / 15.5rem, centrada a un 40 % de alto).
    const rootBox = root.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const coverWidth = Math.min(window.innerWidth * 0.6, 15.5 * rem);
    const ox = tile.offsetLeft + tile.offsetWidth / 2;
    const oy = tile.offsetTop + tile.offsetHeight / 2;
    const gridLeft = grid.offsetLeft;
    const gridTop = grid.offsetTop;
    setCamera({
      k: coverWidth / tile.offsetWidth,
      ox,
      oy,
      x: rootBox.width / 2 - (gridLeft + ox),
      y: rootBox.height * 0.4 - (gridTop + oy),
    });
  }, [zoom, landed, targetIndex]);
  // Pocas miniaturas únicas: se decodifican una vez y se reutilizan en toda la cuadrícula.
  const pool = useMemo(() => [...new Set(images.map(wrappedThumb).filter(Boolean) as string[])].slice(0, 24), [images]);
  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      className="w26-scan"
      data-landed={landed ? "true" : "false"}
      data-zoomed={camera ? "true" : "false"}
      data-hidden={hidden ? "true" : "false"}
    >
      <div
        ref={gridRef}
        className="w26-scan__grid"
        style={{
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          ...(camera ? { transformOrigin: `${camera.ox}px ${camera.oy}px`, transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})` } : null),
        }}
      >
        {Array.from({ length: cols * rows }, (_, index) => {
          const c = index % cols;
          const r = Math.floor(index / cols);
          const lit = Math.abs(c - spot.c) <= 1 && Math.abs(r - spot.r) <= 1;
          const isTarget = index === targetIndex;
          const chosen = landed && isTarget;
          // La casilla donde aterriza el foco guarda la portada de la canción elegida (a tamaño completo).
          const image = isTarget && chosenImage ? chosenImage : pool.length > 0 ? pool[(index * 5 + seed) % pool.length] : null;
          return (
            <span key={index} className={`w26-scan__tile ${lit ? "is-lit" : ""} ${chosen ? "is-chosen" : ""}`}>
              {/* Imagen precargada (no diferida): el foco salta cada 240 ms y debe verse al instante. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {image ? <img src={image} alt="" decoding="async" draggable={false} onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} className="h-full w-full object-cover" /> : null}
            </span>
          );
        })}
      </div>
    </div>
  );
}

type WrappedPresentationStats = WrappedStats | AnnualWrappedStats;
type WrappedArtistSummary = WrappedPresentationStats["topArtists"][number];

interface WrappedSoundtrackPreview extends WrappedPreviewRange {
  trackKey: string;
  seekApplied: boolean;
  highlightDetected: boolean;
  pendingRange: WrappedPreviewRange | null;
  applyPendingImmediately: boolean;
  onHighlightReady: (() => void) | null;
}

const WRAPPED_PREVIEW_FADE_MS = 900;
const WRAPPED_PREVIEW_FADE_WINDOW_MS = WRAPPED_PREVIEW_FADE_MS + 300;
const WRAPPED_PREVIEW_FADE_STEP_MS = 60;

function wrappedFadeProgress(step: number, steps: number): number {
  const progress = Math.max(0, Math.min(1, step / steps));
  return progress * progress * (3 - 2 * progress);
}

interface WrappedArtistProfile {
  image: string | null;
}

function artistMinutesListened(stats: WrappedPresentationStats, artist: WrappedArtistSummary): number {
  const artistId = artist.id ? `id:${artist.id}` : null;
  const ranking = stats.rankings.artists.find((item) =>
    (artistId && item.id === artistId) || item.name === artist.name,
  );
  if (ranking?.tracks.length) {
    const minutes = ranking.tracks.reduce((sum, item) => {
      const duration = item.track.durationMs > 0 ? item.track.durationMs / 60_000 : 3.5;
      return sum + duration * item.plays;
    }, 0);
    return Math.round(minutes);
  }
  const duration = artist.topTrack?.durationMs ?? 0;
  return Math.round((duration > 0 ? duration / 60_000 : 3.5) * artist.plays);
}

function artistListeningShare(stats: WrappedPresentationStats, artist: WrappedArtistSummary): number {
  if (stats.totalPlays <= 0) return 0;
  return Math.round((artist.plays / stats.totalPlays) * 1_000) / 10;
}

interface WrappedStoryCardContent {
  label: string;
  headline: string;
  subtitle: string;
  details: string[];
  accent: string;
}

function wrappedStoryCardContent(
  stats: WrappedPresentationStats,
  slideId: string,
  genres: readonly WrappedGenreCount[] = [],
  genreCount = genres.length,
): WrappedStoryCardContent {
  const annual = "year" in stats;
  const period = annual ? stats.yearLabel : stats.monthLabel;
  const count = (value: number) => value.toLocaleString("es-CO");
  const shared = {
    label: `ONDA WRAPPED  ·  ${period}`,
    accent: annual ? "#a78bfa" : "#34d399",
  };
  const artistCardMatch = /^artist-card-(\d+)$/.exec(slideId);
  if (artistCardMatch) {
    const rank = Number(artistCardMatch[1]);
    const artist = stats.topArtists[rank - 1];
    if (artist) {
      return {
        ...shared,
        label: `TOP ARTISTA N.º ${rank}  ·  ${period}`,
        headline: artist.name,
        subtitle: `${count(artist.plays)} reproducciones del periodo`,
        details: [
          `${count(artistMinutesListened(stats, artist))} minutos escuchados`,
          `${artistListeningShare(stats, artist).toLocaleString("es-CO", { maximumFractionDigits: 1 })}% de tus reproducciones`,
          ...(artist.topTrack ? [`Canción favorita: ${artist.topTrack.title}`] : []),
        ],
        accent: "#aaa0ff",
      };
    }
  }
  const trackRankMatch = /^top-track-(\d+)$/.exec(slideId);
  if (trackRankMatch) {
    const rank = Number(trackRankMatch[1]);
    const item = stats.topTracks[rank - 1];
    if (item) {
      return {
        ...shared,
        label: `TOP ${rank}  ·  ${annual ? `CANCIONES DEL AÑO ${period}` : `CANCIONES DE ${period}`}`,
        headline: item.track.title,
        subtitle: artistLine(item.track),
        details: [`${count(item.plays)} reproducciones`, "Toca la tarjeta para escuchar esta canción."],
        accent: rank === 1 ? "#fbbf24" : rank === 2 ? "#cbd5e1" : "#fb923c",
      };
    }
  }
  const albumRankMatch = /^top-album-(\d+)$/.exec(slideId);
  if (albumRankMatch) {
    const rank = Number(albumRankMatch[1]);
    const album = stats.topAlbums[rank - 1];
    if (album) {
      const rankedAlbum = stats.rankings.albums.find((item) => item.id === album.id);
      const topTrack = rankedAlbum?.tracks.find((item) => item.track.key === album.topTrack?.key);
      return {
        ...shared,
        label: `TU ÁLBUM N.º ${rank}  ·  ${period}`,
        headline: album.name,
        subtitle: album.artist,
        details: [
          `${count(album.plays)} reproducciones`,
          ...(album.topTrack ? [`${album.topTrack.title} fue la canción que más escuchaste de este álbum${topTrack ? ` con ${count(topTrack.plays)} reproducciones` : ""}.`] : []),
        ],
        accent: "#a78bfa",
      };
    }
  }

  switch (slideId) {
    case "intro":
      return {
        ...shared,
        headline: annual ? `Tu año ${period}` : period,
        subtitle: annual ? "Así sonó tu año, de enero a diciembre." : "Así sonó tu mes en música.",
        details: [
          `${count(stats.totalPlays)} reproducciones`,
          `${count(stats.uniqueTracks)} canciones distintas`,
          `${count(stats.uniqueArtists)} artistas te acompañaron`,
        ],
      };
    case "minutes":
      return {
        ...shared,
        headline: count(stats.totalMinutes),
        subtitle: "minutos de música escuchada",
        details: [
          `${count(stats.totalPlays)} reproducciones`,
          `${count(stats.uniqueTracks)} canciones distintas`,
          "Tiempo estimado a partir de la duración de las canciones guardadas.",
        ],
      };
    case "year-activity":
      if (annual) {
        return {
          ...shared,
          headline: count(stats.activeDays),
          subtitle: `días con música · sonaste en ${stats.activeMonths} de 12 meses`,
          details: [`${count(stats.totalPlays)} reproducciones durante ${period}`],
          accent: "#22d3ee",
        };
      }
      break;
    case "best-month":
      if (annual && stats.bestMonth) {
        return {
          ...shared,
          headline: stats.bestMonth.monthLabel,
          subtitle: "tu mes más musical",
          details: [`${count(stats.bestMonth.plays)} reproducciones`],
          accent: "#fbbf24",
        };
      }
      break;
    case "year-sources":
      if (annual) {
        return {
          ...shared,
          headline: "Desde dónde sonó tu año",
          subtitle: "Reproducciones por fuente",
          details: [
            `${count(stats.sourcePlays.spotify)} de Spotify`,
            `${count(stats.sourcePlays.youtube)} de YouTube`,
            ...(!stats.sourceStatsComplete ? ["El desglose por fuente puede estar incompleto en archivos antiguos."] : []),
          ],
          accent: "#a78bfa",
        };
      }
      break;
    case "year-archive-note":
      if (annual) {
        return {
          ...shared,
          headline: "Tu archivo musical",
          subtitle: "El total anual sigue contando todas las reproducciones guardadas.",
          details: ["Algunos meses antiguos no conservan todas las canciones; por eso los rankings pueden ser parciales."],
          accent: "#94a3b8",
        };
      }
      break;
    case "artist-intro":
      return {
        ...shared,
        label: `ONDA WRAPPED  ·  ${period}`,
        headline: "Tu artista top",
        subtitle: "Un sobre con tus cinco artistas más escuchados.",
        details: ["Desliza a la derecha para abrir", "Tarjetas n.º 1–5"],
        accent: "#aaa0ff",
      };
    case "artist-count":
      return {
        ...shared,
        headline: `Escuchaste a ${count(stats.uniqueArtists)} artistas`,
        subtitle: "Tus top cinco están guardados aquí.",
        details: ["Tu top 5, ordenado por reproducciones."],
        accent: "#aaa0ff",
      };
    case "top-artist": {
      const artist = stats.topArtists[0];
      return {
        ...shared,
        label: annual ? `TU ARTISTA DEL AÑO  ·  ${period}` : `TU ARTISTA DEL MES  ·  ${period}`,
        headline: artist?.name ?? "—",
        subtitle: artist ? `${count(artist.plays)} reproducciones` : "",
        details: artist ? [
          `${count(artistMinutesListened(stats, artist))} minutos escuchados`,
          `${artistListeningShare(stats, artist).toLocaleString("es-CO", { maximumFractionDigits: 1 })}% de tus reproducciones registradas`,
          ...(artist.topTrack ? [`Su canción que más sonó: ${artist.topTrack.title}`] : []),
        ] : [],
        accent: "#aaa0ff",
      };
    }
    case "artists":
      return {
        ...shared,
        headline: "Tus top artistas",
        subtitle: "Tus cinco artistas más escuchados, en orden.",
        details: stats.topArtists.map((artist, index) => `${index + 1}. ${artist.name}  ·  ${count(artist.plays)} reproducciones`),
        accent: "#aaa0ff",
      };
    case "genre-intro":
      return {
        ...shared,
        headline: `Alternaste entre ${count(genreCount)} géneros`,
        subtitle: "Tus sonidos más escuchados están aquí.",
        details: ["Desliza para ver tu top géneros."],
        accent: "#ff9391",
      };
    case "genres":
      return {
        ...shared,
        headline: annual ? "Tus géneros del año" : "Tus géneros del mes",
        subtitle: "Los sonidos que más se repitieron",
        details: genres.length > 0
          ? genres.slice(0, 5).map((genre, index) => `${index + 1}. ${genre.name} · ${count(genre.plays)} reproducciones`)
          : ["No hay géneros disponibles para los artistas con ID de Spotify."],
        accent: "#a78bfa",
      };
    case "top-track": {
      const track = stats.topTracks[0];
      return {
        ...shared,
        label: annual ? `TU CANCIÓN DEL AÑO  ·  ${period}` : `TU CANCIÓN DEL MES  ·  ${period}`,
        headline: track?.track.title ?? "Tu banda sonora",
        subtitle: track ? artistLine(track.track) : "",
        details: track ? [`La repetiste ${count(track.plays)} veces`] : [],
        accent: "#22d3ee",
      };
    }
    case "tracks":
      return {
        ...shared,
        headline: annual ? "Tus canciones del año" : "Tus canciones top",
        subtitle: "Las canciones que volvieron a sonar",
        details: stats.topTracks.map((item, index) => `${index + 1}. ${item.track.title} · ${artistLine(item.track)} · ${count(item.plays)} veces`),
        accent: "#818cf8",
      };
    case "top-album": {
      const album = stats.topAlbums[0];
      return {
        ...shared,
        label: annual ? `TU ÁLBUM DEL AÑO  ·  ${period}` : `TU ÁLBUM DEL MES  ·  ${period}`,
        headline: album?.name ?? "Tu álbum destacado",
        subtitle: album?.artist ?? "",
        details: album ? [`${count(album.plays)} reproducciones`, ...(album.topTrack ? [`Tu tema más escuchado: ${album.topTrack.title}`] : [])] : [],
        accent: "#a78bfa",
      };
    }
    case "albums":
      return {
        ...shared,
        headline: annual ? "Tus álbumes del año" : "Tus álbumes del mes",
        subtitle: "Álbumes que volvieron a sonar en tu biblioteca",
        details: stats.topAlbums.slice(0, 5).map((album, index) => `${index + 1}. ${album.name} · ${album.artist} · ${count(album.plays)} reproducciones`),
        accent: "#c4b5fd",
      };
    case "best-day":
      return {
        ...shared,
        headline: stats.bestDay ? dayLabel(stats.bestDay.date) : "Tu día musical",
        subtitle: annual ? "tu día más musical del año" : "tu día más musical",
        details: stats.bestDay ? [`${count(stats.bestDay.plays)} reproducciones en un solo día`] : [],
        accent: "#e879f9",
      };
    case "outro":
      return {
        ...shared,
        headline: annual ? `Tu año ${period} en música` : `Tu ${stats.monthLabel.split(" de ")[0]} en música`,
        subtitle: stats.topArtists[0] ? `${annual ? "Un año" : "Un mes"} con ${stats.topArtists[0].name} en repeat.` : `${count(stats.uniqueArtists)} artistas te acompañaron.`,
        details: [
          `${count(stats.totalMinutes)} minutos escuchados`,
          `${count(stats.totalPlays)} reproducciones · ${count(stats.uniqueTracks)} canciones`,
          ...(stats.topArtists[0] ? [`Artista top: ${stats.topArtists[0].name}`] : []),
          ...(stats.topTracks[0] ? [`Canción top: ${stats.topTracks[0].track.title}`] : []),
          ...(stats.topAlbums[0] ? [`Álbum top: ${stats.topAlbums[0].name}`] : []),
        ],
        accent: "#c4f36a",
      };
    default:
      return {
        ...shared,
        headline: period,
        subtitle: "Tu historia musical con ONDA",
        details: [`${count(stats.totalPlays)} reproducciones`],
        accent: "#34d399",
      };
  }
  return {
    ...shared,
    headline: period,
    subtitle: "Tu historia musical con ONDA",
    details: [`${count(stats.totalPlays)} reproducciones`],
    accent: "#34d399",
  };
}

function wrapCanvasText(context: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = candidate;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.…]+$/g, "")}…`;
  }
  return lines;
}

/** Imagen protagonista de cada lámina: el artista, la canción o el disco del que habla. */
function wrappedHero(stats: WrappedPresentationStats, slideId: string, artistImage: (artist: WrappedArtistSummary) => string | null): { image: string | null; round: boolean } {
  const artistCard = /^artist-card-(\d+)$/.exec(slideId);
  const topArtist = stats.topArtists[artistCard ? Number(artistCard[1]) - 1 : 0];
  const topTrack = stats.topTracks[0]?.track ?? null;
  const topAlbum = stats.topAlbums[0] ?? null;
  if (artistCard || slideId.startsWith("artist") || slideId === "top-artist" || slideId === "artists") {
    if (topArtist) return { image: artistImage(topArtist) ?? topArtist.topTrack?.image ?? null, round: true };
  }
  if (slideId === "top-album" || slideId === "albums") return { image: topAlbum?.image ?? topTrack?.image ?? null, round: false };
  return { image: topTrack?.image ?? topAlbum?.image ?? null, round: false };
}

/** Lámina para historias (1080×1920): imagen protagonista sobre su color, titular y datos. */
async function createWrappedStoryShareImage(
  stats: WrappedPresentationStats,
  slideId: string,
  genres: readonly WrappedGenreCount[] = [],
  genreCount = genres.length,
  artistImage: (artist: WrappedArtistSummary) => string | null = (artist) => artist.image,
): Promise<Blob> {
  const content = wrappedStoryCardContent(stats, slideId, genres, genreCount);
  const W = CARD_W, H = CARD_H;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No se pudo crear la tarjeta del Wrapped.");
  const hero = wrappedHero(stats, slideId, artistImage);
  const strip = stats.topTracks.slice(0, 5).map((item) => item.track.image);
  const [heroImage, stripImages, font] = await Promise.all([
    loadCover(hero.image),
    Promise.all(strip.map((image) => loadCover(image))),
    cardFont(),
  ]);
  const annual = "year" in stats;
  const accent = content.accent;
  const hex = accent.replace("#", "");
  const accentRgb: [number, number, number] = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];

  drawBackdrop(context, heroImage, [accentRgb[0] * 0.45, accentRgb[1] * 0.45, accentRgb[2] * 0.45], W, H);
  for (const [x, y, radius, color] of [
    [960, 180, 420, accent],
    [80, 1500, 460, "#7c66ff"],
  ] as const) {
    const glow = context.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, `${color}55`);
    glow.addColorStop(1, `${color}00`);
    context.fillStyle = glow;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  drawBrand(context, font, 80, 120, "left", 0.9);
  context.textAlign = "left";
  context.fillStyle = accent;
  context.font = `800 30px ${font}`;
  context.fillText(content.label.toLocaleUpperCase("es-CO"), 82, 205, W - 160);

  // Imagen protagonista.
  let y = 260;
  if (heroImage) {
    const size = 600;
    const x = (W - size) / 2;
    context.save();
    context.shadowColor = "rgba(0,0,0,0.55)";
    context.shadowBlur = 90;
    context.shadowOffsetY = 32;
    context.beginPath();
    if (hero.round) context.arc(W / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    else roundedRect(context, x, y, size, size, 32);
    context.fillStyle = "#111";
    context.fill();
    context.restore();
    context.save();
    context.beginPath();
    if (hero.round) context.arc(W / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    else roundedRect(context, x, y, size, size, 32);
    context.clip();
    const side = Math.min(heroImage.naturalWidth, heroImage.naturalHeight);
    context.drawImage(heroImage, (heroImage.naturalWidth - side) / 2, (heroImage.naturalHeight - side) / 2, side, side, x, y, size, size);
    context.restore();
    y += size + 120;
  } else {
    y += 260;
  }

  context.fillStyle = "#ffffff";
  const headlineSize = content.headline.length > 26 ? 72 : content.headline.length > 16 ? 88 : 108;
  context.font = `900 ${headlineSize}px ${font}`;
  for (const line of wrapCanvasText(context, content.headline, W - 160, 2)) {
    context.fillText(line, 80, y, W - 160);
    y += headlineSize + 10;
  }
  context.fillStyle = "rgba(255,255,255,0.75)";
  context.font = `600 38px ${font}`;
  for (const line of wrapCanvasText(context, content.subtitle, W - 160, 2)) {
    context.fillText(line, 82, y + 4, W - 160);
    y += 50;
  }
  y += 40;

  // Datos de la lámina.
  const rows = content.details.slice(0, 4);
  const rowH = 92;
  const footerTop = H - 330;
  for (const [index, detail] of rows.entries()) {
    if (y + rowH > footerTop) break;
    context.fillStyle = "rgba(255,255,255,0.09)";
    roundedRect(context, 80, y, W - 160, rowH - 14, 24);
    context.fill();
    context.fillStyle = accent;
    context.font = `800 30px ${font}`;
    context.fillText(String(index + 1).padStart(2, "0"), 112, y + 50);
    context.fillStyle = "#ffffff";
    context.font = `650 32px ${font}`;
    context.fillText(wrapCanvasText(context, detail, W - 320, 1)[0] ?? detail, 182, y + 50, W - 300);
    y += rowH;
  }

  // Tira con las portadas de las canciones más escuchadas.
  const covers = stripImages.filter((image): image is HTMLImageElement => Boolean(image));
  if (covers.length >= 3 && y + 200 <= H - 200) {
    const tile = 150, gap = 24;
    const total = covers.length * tile + (covers.length - 1) * gap;
    let x = (W - total) / 2;
    const tileY = Math.max(y + 30, H - 420);
    for (const image of covers) {
      context.save();
      roundedRect(context, x, tileY, tile, tile, 18);
      context.clip();
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, x, tileY, tile, tile);
      context.restore();
      x += tile + gap;
    }
  }

  context.textAlign = "center";
  context.fillStyle = "rgba(255,255,255,0.55)";
  context.font = `600 28px ${font}`;
  context.fillText(annual ? "12 meses · una sola historia · hecho con ONDA" : "Tus escuchas, tu historia · hecho con ONDA", W / 2, H - 110, W - 160);
  return canvasToPng(canvas);
}

function RankingMonthBreakdown({ months }: { months: WrappedMonthBreakdown[] }) {
  if (months.length === 0) {
    return <p className="rounded-xl bg-white/[0.06] px-3 py-2 text-xs text-white">Todavía no hay un desglose mensual guardado.</p>;
  }
  const rows = months.slice(0, 12).reverse();
  const max = Math.max(1, ...rows.map((item) => item.plays));
  return (
    <div className="wrapped-ranking-month-chart" role="img" aria-label={`Reproducciones por mes: ${rows.map((item) => `${item.label}, ${item.plays}`).join("; ")}`}>
      {rows.map((item) => {
        const height = item.plays === 0 ? 8 : 20 + Math.round(item.plays / max * 76);
        return (
          <div key={item.month} className="wrapped-ranking-month-chart__item" title={`${item.label}: ${item.plays.toLocaleString("es-CO")} reproducciones`}>
            <span className="wrapped-ranking-month-chart__value">{item.plays > 0 ? item.plays.toLocaleString("es-CO") : ""}</span>
            <span className="wrapped-ranking-month-chart__track">
              <span className="wrapped-ranking-month-chart__bar" style={{ height: `${height}%` }} />
            </span>
            <span className="wrapped-ranking-month-chart__label">{item.label.split(/\s+/)[0]}</span>
          </div>
        );
      })}
      {months.length > rows.length && <p className="wrapped-ranking-month-chart__note">Mostrando los 12 meses más recientes.</p>}
    </div>
  );
}

function WrappedRankingRow({
  index,
  title,
  subtitle,
  image,
  plays,
  monthly,
  expanded,
  onToggle,
  onPlay,
  playLabel = "Reproducir",
  loading = false,
}: {
  index: number;
  title: string;
  subtitle: string;
  image: string | null;
  plays: number;
  monthly: WrappedMonthBreakdown[];
  expanded: boolean;
  onToggle: () => void;
  onPlay: () => void;
  playLabel?: string;
  loading?: boolean;
}) {
  return (
    <article data-expanded={expanded ? "true" : "false"} className={`wrapped-ranking-card min-w-0 overflow-hidden border transition-colors ${expanded ? "border-violet-200/30" : "border-white/[0.08]"}`}>
      <button type="button" data-wrapped-control="true" aria-expanded={expanded} onClick={onToggle} className="flex w-full min-w-0 items-center gap-3 p-3 text-left">
        <span className="w-7 shrink-0 text-xl font-black tabular-nums text-white">{String(index + 1).padStart(2, "0")}</span>
        <Cover src={image} alt="" className="h-12 w-12 shrink-0 shadow-lg" rounded="rounded-xl" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-extrabold text-white">{title}</span>
          <span className="block truncate text-[10px] text-white">{subtitle}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="wrapped-ranking-count block text-sm font-black tabular-nums text-lime-200">{plays.toLocaleString("es-CO")}×</span>
          <span className="block text-[8px] font-bold uppercase tracking-wide text-white">repros.</span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-white transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      {expanded && (
        <div className="border-t border-white/[0.08] px-3 pb-3 pt-3">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-violet-100">Desglose mensual</p>
            <button type="button" data-wrapped-control="true" onClick={onPlay} disabled={loading} className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[10px] font-extrabold text-black disabled:opacity-50">
              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3 fill-current" />}
              {playLabel}
            </button>
          </div>
          <RankingMonthBreakdown months={monthly} />
        </div>
      )}
    </article>
  );
}

interface WrappedPlaylistTrackEntry {
  item?: SpTrack | null;
  track?: SpTrack | null;
}


/* ====================== Edición 2026 (como el video) ====================== */

type WrappedTone = "lime" | "coral" | "violet" | "cyan";
type WrappedSceneKind = "thermal" | "waves" | "violet" | "photo" | "warp" | "dark" | "lime" | "neon";

interface WrappedSlideDef {
  id: string;
  song: Track | null;
  tone: WrappedTone;
  scene: WrappedSceneKind;
  /** Imagen a pantalla completa para la escena «photo». */
  photo?: string | null;
  /** Inicio de cada fase en ms (la primera siempre en 0). */
  phases?: number[];
  /** Pausa tras la última fase antes de mostrar los controles. */
  holdMs?: number;
  render: (phase: number) => ReactNode;
}

/** Texto de apertura: frase principal y una línea debajo, centradas. */
function W26Lead({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="w26-center w26-lead">
      <h2 className="w26-title">{title}</h2>
      {subtitle && <p className="w26-text w26-text--xs">{subtitle}</p>}
    </div>
  );
}

/** Objeto iridiscente que acompaña a cada estado sonoro. */
function statusObjectFor(label: string) {
  const value = label.toLocaleLowerCase("es");
  if (value.includes("distancia")) return FlaskRound;
  if (value.includes("complicado")) return LockKeyhole;
  if (value.includes("abierta")) return Binoculars;
  if (value.includes("soltero")) return Clover;
  if (value.includes("casad")) return Gem;
  return Heart;
}

/**
 * «Ondas»: arcos concéntricos luminosos arriba y abajo de la pantalla.
 * Laten más rápido mientras suena la música del Wrapped.
 */
function WrappedWaves({ playing }: { playing: boolean }) {
  const arcs = [0, 1, 2, 3, 4, 5];
  return (
    <div aria-hidden="true" data-playing={playing ? "true" : "false"} className="wrapped-waves pointer-events-none absolute inset-0">
      {(["top", "bottom"] as const).map((side) => (
        <div key={side} className={`wrapped-waves__band wrapped-waves__band--${side}`}>
          {arcs.map((index) => <span key={index} style={{ "--wave-i": index } as CSSProperties} />)}
        </div>
      ))}
    </div>
  );
}

function thermalBlobs(seed: string) {
  let hash = 7;
  for (let index = 0; index < seed.length; index++) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  const random = () => {
    hash = (hash * 1103515245 + 12345) >>> 0;
    return (hash % 1000) / 1000;
  };
  const anchors = [[-12, -8], [70, -14], [-18, 78], [72, 74], [30, -20], [-20, 35], [80, 35]];
  return Array.from({ length: 3 }, (_, index) => {
    const anchor = anchors[Math.floor(random() * anchors.length)] ?? anchors[index];
    return {
      left: anchor[0] + random() * 10,
      top: anchor[1] + random() * 10,
      size: 38 + random() * 30,
      rotate: Math.round(random() * 180),
      stretch: 0.45 + random() * 0.4,
      delay: -random() * 12,
    };
  });
}

/** Manchas «térmicas» iridiscentes en los bordes, distintas en cada lámina. */
function WrappedThermal({ seed, playing }: { seed: string; playing: boolean }) {
  const blobs = useMemo(() => thermalBlobs(seed), [seed]);
  return (
    <div aria-hidden="true" data-playing={playing ? "true" : "false"} className="w26-thermal pointer-events-none absolute inset-0">
      {blobs.map((blob, index) => (
        <span
          key={index}
          className="w26-thermal__blob"
          style={{
            left: `${blob.left}%`,
            top: `${blob.top}%`,
            width: `${blob.size}vmax`,
            "--blob-rotate": `${blob.rotate}deg`,
            "--blob-stretch": blob.stretch,
            animationDelay: `${blob.delay}s`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** Color de la lámina de géneros según el género que suena (rojo, verde, violeta, turquesa…). */
const GENRE_TONES: WrappedSlideDef["tone"][] = ["coral", "lime", "violet", "cyan", "coral"];

/** Fondo de la lámina según su escena. */
function WrappedScene({ scene, seed, photo, playing }: { scene: WrappedSceneKind; seed: string; photo?: string | null; playing: boolean }) {
  return (
    <div aria-hidden="true" data-scene={scene} className="w26-scene pointer-events-none absolute inset-0 z-[1]">
      {scene === "thermal" && <WrappedThermal seed={seed} playing={playing} />}
      {scene === "waves" && <WrappedWaves playing={playing} />}
      {scene === "violet" && <span className="w26-violet" />}
      {scene === "lime" && <span className="w26-lime" />}
      {scene === "neon" && (
        <span className="w26-neon">
          <span className="w26-neon__ring w26-neon__ring--a" />
          <span className="w26-neon__ring w26-neon__ring--b" />
          <span className="w26-neon__ring w26-neon__ring--c" />
        </span>
      )}
      {scene === "photo" && (
        <>
          {photo && <span className="w26-photo" style={{ backgroundImage: `url(${JSON.stringify(photo)})` }} />}
          <span className="w26-photo-shade" />
        </>
      )}
      {scene === "warp" && (
        <span className="w26-warp">
          {Array.from({ length: 14 }, (_, index) => <span key={index} style={{ "--streak-i": index } as CSSProperties} />)}
        </span>
      )}
    </div>
  );
}

function formatReceiptDate(time: number | null): string {
  if (time === null) return "—";
  return new Date(time).toLocaleDateString("es-CO", { day: "numeric", month: "long" });
}

/** Recibo de escucha: el porqué de cada top, listo para compartir como captura. */
function WrappedReceiptSheet({ receipt, periodLabel, onClose }: { receipt: ListeningReceipt; periodLabel: string; onClose: () => void }) {
  const rows: [string, string][] = [
    ["Reproducciones", receipt.plays.toLocaleString("es-CO")],
    ["Minutos", receipt.minutes.toLocaleString("es-CO")],
    ["Del total que escuchaste", `${Math.round(receipt.share * 100)} %`],
    ["Días en que sonó", receipt.activeDays.toLocaleString("es-CO")],
    ["Primera vez", formatReceiptDate(receipt.firstPlayedAt)],
    ["Última vez", formatReceiptDate(receipt.lastPlayedAt)],
    ["Racha seguida", receipt.repeatStreak > 1 ? `${receipt.repeatStreak} veces` : "—"],
    ["Lo pones más", receipt.peakHour === null ? "—" : hourLabel(receipt.peakHour)],
  ];
  return (
    <div data-wrapped-control="true" className="wrapped-receipt-layer pointer-events-auto absolute inset-0 z-[60] grid place-items-center bg-black/70 p-5 backdrop-blur-md" onClick={onClose}>
      <div role="dialog" aria-label={`Recibo de escucha: ${receipt.title}`} className="wrapped-receipt" onClick={(event) => event.stopPropagation()}>
        <div className="wrapped-receipt__head">
          <span>ONDA · RECIBO DE ESCUCHA</span>
          <span>{periodLabel}</span>
        </div>
        <p className="wrapped-receipt__title">{receipt.title}</p>
        <p className="wrapped-receipt__subtitle">{receipt.subtitle}</p>
        <div className="wrapped-receipt__rule" />
        <dl className="wrapped-receipt__rows">
          {rows.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        <div className="wrapped-receipt__rule" />
        <p className="wrapped-receipt__total"><span>TOTAL</span><span>{receipt.plays.toLocaleString("es-CO")}×</span></p>
        <p className="wrapped-receipt__thanks">Gracias por escuchar. Vuelve pronto.</p>
        <div className="wrapped-receipt__barcode" aria-hidden="true" />
        <button type="button" className="wrapped-receipt__close" onClick={onClose}>Cerrar recibo</button>
      </div>
    </div>
  );
}

export default function WrappedStory({ stats, onClose }: { stats: WrappedPresentationStats; onClose: () => void }) {
  const [slide, setSlide] = useState(0);
  const [slideMotion, setSlideMotion] = useState<{ axis: "x" | "y"; direction: 1 | -1 }>({ axis: "y", direction: 1 });
  const [motionAllowed] = useState(wrappedMotionAllowed);
  // Lámina saliente: se detecta en render (patrón "ajustar estado al cambiar") para que la
  // salida empiece en el mismo fotograma que la entrada, venga de tap, gesto o carrusel.
  const [renderedSlide, setRenderedSlide] = useState(0);
  const [exitingSlide, setExitingSlide] = useState<{ index: number; axis: "x" | "y"; direction: 1 | -1; seq: number } | null>(null);
  if (renderedSlide !== slide) {
    setRenderedSlide(slide);
    setExitingSlide(motionAllowed ? { index: renderedSlide, axis: slideMotion.axis, direction: slideMotion.direction, seq: (exitingSlide?.seq ?? 0) + 1 } : null);
  }
  const [playlistPickerIndex, setPlaylistPickerIndex] = useState(-1);
  const [artistCardIndex, setArtistCardIndex] = useState(0);
  const [artistCardDirection, setArtistCardDirection] = useState<1 | -1>(1);
  const [artistCardFlipped, setArtistCardFlipped] = useState(false);
  const [selectedGenreId, setSelectedGenreId] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [rankingTab, setRankingTab] = useState<"playlists" | "songs" | "albums" | "artists">("songs");
  const [expandedRankId, setExpandedRankId] = useState<string | null>(null);
  const [loadingPlaylistId, setLoadingPlaylistId] = useState<string | null>(null);
  const [savingWrappedPlaylist, setSavingWrappedPlaylist] = useState(false);
  const [savedWrappedPlaylist, setSavedWrappedPlaylist] = useState<string | null>(null);
  const [soundtrackHighlightDetected, setSoundtrackHighlightDetected] = useState(false);
  const wrappedPlaylistSaveInFlightRef = useRef(false);
  const wrappedPlaylistSavedRef = useRef(false);
  const { createPlaylist, addTracksToPlaylist } = useLocalPlaylists();
  const player = usePlayerControls();
  const playerRef = useRef(player);
  playerRef.current = player;
  const soundtrackPreviewRef = useRef<WrappedSoundtrackPreview | null>(null);
  const pressRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
  const artistDeckPressRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean; captured: boolean } | null>(null);
  const artistDeckClickTimerRef = useRef<number | null>(null);
  const suppressArtistDeckClickRef = useRef(false);
  const albumCardPressRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean; lastX?: number; lastY?: number } | null>(null);
  const albumDragClickUntilRef = useRef(0);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const annual = "year" in stats;
  const periodKey = annual ? `annual:${stats.year}` : stats.month;
  const periodLabel = annual ? stats.yearLabel : stats.monthLabel;
  const storyContextId = `wrapped:${periodKey}:story`;
  const top30ContextId = `wrapped:${periodKey}:top30`;
  const rankingContextId = `wrapped:${periodKey}:ranking`;
  const genreRanking = useWrappedGenreRanking(stats.rankings.artists);
  /* ---- Edición 2026: historias nuevas calculadas con el historial ---- */
  const { entries: historyEntries } = useStatsListeningHistory();
  const listeningArchive = useListeningArchive(historyEntries);
  const period = useMemo(() => wrappedPeriod(annual ? String(stats.year) : stats.month), [annual, stats]);
  const periodEntries = useMemo(() => period ? entriesInPeriod(historyEntries, period) : [], [historyEntries, period]);
  const firstTrack = useMemo(() => findIntroTrack(periodEntries), [periodEntries]);
  const periodDays = period ? Math.max(1, Math.round((Math.min(Date.now(), period.end) - period.start) / 86_400_000)) : 30;
  const relationship = useMemo(() => findSoundStatus(periodEntries, periodDays), [periodEntries, periodDays]);
  const place = useMemo(() => listeningPlace(genreRanking.genres), [genreRanking.genres]);
  const pastYears = useMemo(() => annual ? buildTimeMachine(listeningArchive, stats.year) : [], [annual, listeningArchive, stats]);
  // Solo en el anual: el año día por día y la canción de cada mes.
  const calendar = useMemo(() => "year" in stats ? yearCalendar(listeningArchive.days, stats.year) : null, [listeningArchive, stats]);
  const soundtrack = useMemo(() => "year" in stats ? monthlySoundtrack(listeningArchive, stats.year) : [], [listeningArchive, stats]);
  const ageTracks = useMemo(() => stats.topTracks.map((item) => item.track), [stats.topTracks]);
  const releaseYears = useReleaseYears(ageTracks);
  const musicAgeInfo = useMemo(() => musicalAge(
    stats.topTracks.flatMap((item) => {
      const year = releaseYears.get(item.track.key);
      return year ? [{ year, weight: item.plays }] : [];
    }),
    new Date().getFullYear(),
  ), [releaseYears, stats.topTracks]);
  const rankingRangeLabel = useMemo(() => {
    if (!period) return null;
    const format = (time: number) => new Date(time).toLocaleDateString("es-CO", { day: "numeric", month: "long" });
    return `${format(period.start)} – ${format(Math.min(Date.now(), period.end - 1))}`;
  }, [period]);
  const [envelopeOpening, setEnvelopeOpening] = useState(false);
  const storyContentRef = useRef<HTMLDivElement>(null);
  const [receipt, setReceipt] = useState<ListeningReceipt | null>(null);
  const [partyBusy, setPartyBusy] = useState(false);
  const [partyLink, setPartyLink] = useState<string | null>(null);
  /** Wrapped Party: crea el quiz con este Wrapped y comparte el enlace (24 h para jugar). */
  const startParty = async () => {
    if (partyBusy) return;
    if (partyLink) { void sharePartyLink(partyLink); return; }
    setPartyBusy(true);
    try {
      const questions = buildPartyQuestions({
        periodLabel,
        totalMinutes: stats.totalMinutes,
        topArtists: stats.topArtists.map((artist) => artist.name),
        topTracks: stats.topTracks.map((item) => ({ title: item.track.title, artist: artistLine(item.track) })),
        topGenre: genreRanking.genres[0]?.name ?? null,
        soundStatus: relationship?.label ?? null,
        firstTrack: firstTrack ? `${firstTrack.track.title} — ${artistLine(firstTrack.track)}` : null,
      }, `${periodKey}:${Date.now()}`);
      if (questions.length < 2) { toast("Escucha un poco más para armar el quiz."); return; }
      const response = await apiFetch("/api/wrapped-party", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", hostName: getClientSession()?.userName ?? "Tu amigo", periodLabel, questions }),
      });
      const body = (await response.json()) as { ok?: boolean; code?: string };
      if (!response.ok || !body.ok || !body.code) throw new Error();
      const link = publicWebUrl(`/party/${body.code}`);
      setPartyLink(link);
      await sharePartyLink(link);
    } catch {
      toast("No pudimos crear la Wrapped Party. Revisa tu conexión.");
    } finally {
      setPartyBusy(false);
    }
  };
  const sharePartyLink = async (link: string) => {
    const text = `¿Cuánto sabes de lo que escuché en ${periodLabel}? Juega mi Wrapped Party en ONDA (24 h):`;
    try {
      if (isAndroid()) { await Share.share({ title: "Wrapped Party", text, url: link }); return; }
      if (navigator.share) { await navigator.share({ title: "Wrapped Party", text, url: link }); return; }
      await navigator.clipboard.writeText(`${text} ${link}`);
      toast("Enlace de la Wrapped Party copiado");
    } catch { /* el usuario canceló el menú de compartir */ }
  };
  const genreTracklists = useMemo(
    () => new Map(genreRanking.genres.map((genre) => [
      genre.id,
      tracksForWrappedGenre(genre, stats.rankings.artists, 50),
    ])),
    [genreRanking.genres, stats.rankings.artists],
  );
  const artistCards = useMemo(() => stats.topArtists.slice(0, 5), [stats.topArtists]);
  const [artistProfiles, setArtistProfiles] = useState<Record<string, WrappedArtistProfile>>({});
  const artistProfileQuery = useMemo(
    () => artistCards.flatMap((artist) => artist.id ? [artist.id] : []).join(","),
    [artistCards],
  );
  const artistTrackQueues = useMemo(() => artistCards.map((artist) => {
    const artistIds = new Set((artist.topTrack?.artists ?? []).flatMap((credit) => credit?.id ? [`id:${credit.id}`] : []));
    const ranking = stats.rankings.artists.find((item) => artist.id && item.id === `id:${artist.id}`)
      ?? stats.rankings.artists.find((item) => artistIds.has(item.id))
      ?? stats.rankings.artists.find((item) => item.name === artist.name);
    const tracks = ranking?.tracks.map((item) => item.track) ?? [];
    return tracks.length > 0 ? tracks : artist.topTrack ? [artist.topTrack] : [];
  }), [artistCards, stats.rankings.artists]);
  // El mazo va en cuenta regresiva: N.º 5 → N.º 1 y al final el resumen.
  const visibleArtistRank = artistCardIndex < artistCards.length ? artistCards.length - artistCardIndex : 0;
  const visibleArtistCard = visibleArtistRank ? artistCards[visibleArtistRank - 1] ?? null : null;
  const visibleArtistTrackQueue = visibleArtistRank ? artistTrackQueues[visibleArtistRank - 1] ?? [] : [];
  const artistStats = useMemo(() => artistCardStats(periodEntries, artistCards.map((artist) => artist.name)), [periodEntries, artistCards]);
  const visibleArtistStats = visibleArtistCard ? artistStats.get(visibleArtistCard.name) ?? null : null;
  const [timeYearIndex, setTimeYearIndex] = useState(0);
  const [selfCard, setSelfCard] = useState(0);
  const [albumCrateStep, setAlbumCrateStep] = useState(-1);
  const [albumCrateDirection, setAlbumCrateDirection] = useState<1 | -1>(1);

  useEffect(() => {
    if (!artistProfileQuery) return;
    let current = true;
    void sp<{ artists?: (SpArtist | null)[] }>(`artists?ids=${artistProfileQuery}`)
      .then((result) => {
        if (!current) return;
        setArtistProfiles((existing) => {
          const next = { ...existing };
          for (const artist of result?.artists ?? []) {
            if (!artist?.id) continue;
            next[artist.id] = { image: pickImage(artist.images, "lg") };
          }
          return next;
        });
      })
      .catch(() => { /* Los datos locales mantienen la tarjeta si Spotify no responde. */ });
    return () => { current = false; };
  }, [artistProfileQuery]);

  const goToArtistCard = useCallback((index: number, direction?: 1 | -1) => {
    const nextIndex = Math.max(0, Math.min(artistCards.length, index));
    if (nextIndex === artistCardIndex) return;
    setArtistCardDirection(direction ?? (nextIndex > artistCardIndex ? 1 : -1));
    setArtistCardIndex(nextIndex);
    setArtistCardFlipped(false);
  }, [artistCardIndex, artistCards.length]);

  const startArtistDeckDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (event.target instanceof Element && event.target.closest("[data-artist-pagination]")) return;
    if (artistDeckPressRef.current) return;
    artistDeckPressRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      captured: false,
    };
    event.currentTarget.classList.add("wrapped-artist-carousel--dragging");
  };

  const moveArtistDeckDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = artistDeckPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    if (Math.abs(deltaX) > 12 || Math.abs(deltaY) > 12) {
      press.moved = true;
      // No capture on pointer-down: a tap must still synthesize a click on the
      // card so it flips. Capture only once a drag has actually begun.
      if (!press.captured && typeof event.currentTarget.setPointerCapture === "function") {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
          press.captured = true;
        } catch { /* Pointer capture is optional in test/browser fallbacks. */ }
      }
    }
    if (Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      const offset = Math.max(-160, Math.min(160, deltaX));
      const card = event.currentTarget.querySelector<HTMLElement>("[data-testid='wrapped-artist-card']");
      card?.style.setProperty("--wrapped-artist-drag-x", `${offset}px`);
      card?.style.setProperty("--wrapped-artist-drag-angle", `${Math.max(-9, Math.min(9, offset * 0.055))}deg`);
    }
  };

  const finishArtistDeckDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const press = artistDeckPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    artistDeckPressRef.current = null;
    if (press.captured && typeof event.currentTarget.releasePointerCapture === "function" && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* It may already have been released by the browser. */ }
    }
    const card = event.currentTarget.querySelector<HTMLElement>("[data-testid='wrapped-artist-card']");
    card?.style.setProperty("--wrapped-artist-drag-x", "0px");
    card?.style.setProperty("--wrapped-artist-drag-angle", "0deg");
    event.currentTarget.classList.remove("wrapped-artist-carousel--dragging");
    if (cancelled) return;

    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    const moved = press.moved || Math.abs(deltaX) > 14 || Math.abs(deltaY) > 14;
    if (moved) {
      suppressArtistDeckClickRef.current = true;
      if (artistDeckClickTimerRef.current !== null) window.clearTimeout(artistDeckClickTimerRef.current);
      artistDeckClickTimerRef.current = window.setTimeout(() => {
        suppressArtistDeckClickRef.current = false;
        artistDeckClickTimerRef.current = null;
      }, 450);
    }
    if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
      const direction = deltaX > 0 ? 1 : -1;
      goToArtistCard(artistCardIndex + direction, direction);
    }
  };

  const handleArtistDeckClick = () => {
    if (suppressArtistDeckClickRef.current) {
      suppressArtistDeckClickRef.current = false;
      if (artistDeckClickTimerRef.current !== null) window.clearTimeout(artistDeckClickTimerRef.current);
      artistDeckClickTimerRef.current = null;
      return;
    }
    setArtistCardFlipped((flipped) => !flipped);
  };

  const startAlbumCardDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (albumCardPressRef.current) return;
    albumCardPressRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };

  /** El disco sigue al dedo en horizontal mientras lo arrastras. */
  const moveAlbumCardDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = albumCardPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    if (!press.moved && Math.abs(deltaX) > 10 && Math.abs(deltaX) > Math.abs(deltaY)) {
      press.moved = true;
      event.currentTarget.dataset.dragging = "true";
      if (typeof event.currentTarget.setPointerCapture === "function") {
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Opcional en navegadores de prueba. */ }
      }
    }
    press.lastX = event.clientX;
    press.lastY = event.clientY;
    if (!press.moved) return;
    const offset = Math.max(-170, Math.min(170, deltaX));
    // Detrás asoma el disco al que vas: el siguiente si arrastras a la izquierda, el anterior a la derecha.
    event.currentTarget.dataset.dragDir = offset < 0 ? "next" : "previous";
    event.currentTarget.style.setProperty("--crate-drag-x", `${offset}px`);
    event.currentTarget.style.setProperty("--crate-drag-r", `${(offset / 28).toFixed(2)}deg`);
  };

  /** Deslizar sobre la caja saca el siguiente disco (izquierda) o lo devuelve (derecha). */
  const finishAlbumCardDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean, move: (direction: 1 | -1) => void) => {
    const press = albumCardPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    albumCardPressRef.current = null;
    const element = event.currentTarget;
    delete element.dataset.dragging;
    delete element.dataset.dragDir;
    element.style.setProperty("--crate-drag-x", "0px");
    element.style.setProperty("--crate-drag-r", "0deg");
    if (typeof element.releasePointerCapture === "function" && element.hasPointerCapture?.(event.pointerId)) {
      try { element.releasePointerCapture(event.pointerId); } catch { /* Ya liberado. */ }
    }
    // Si el sistema cancela el gesto a mitad (algunos WebView), usa la última posición conocida.
    if (cancelled && !press.moved) return;
    const endX = cancelled ? press.lastX ?? press.x : event.clientX;
    const endY = cancelled ? press.lastY ?? press.y : event.clientY;
    const deltaX = endX - press.x;
    const deltaY = endY - press.y;
    if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
      // Ignora el clic que el navegador genera al soltar un arrastre con ratón.
      albumDragClickUntilRef.current = Date.now() + 400;
      move(deltaX < 0 ? 1 : -1);
    }
  };

  const playWrappedTracks = useCallback((tracks: Track[], index = 0, mode: "top30" | "ranking") => {
    if (tracks.length === 0) return;
    const safeIndex = Math.max(0, Math.min(index, tracks.length - 1));
    const contextId = mode === "top30" ? top30ContextId : rankingContextId;
    playerRef.current.play(tracks, safeIndex, contextId);
  }, [rankingContextId, top30ContextId]);

  const playGenre = useCallback((genreId: string, requestedIndex?: number) => {
    const tracks = genreTracklists.get(genreId) ?? [];
    if (tracks.length === 0) {
      toast("Todavía no hay canciones guardadas para este género.");
      return;
    }
    const current = playerRef.current;
    const contextId = `${rankingContextId}:genre:${genreId}`;
    const sameGenreQueue = current.contextId === contextId
      && current.queue.length === tracks.length
      && current.queue.every((item, index) => item.key === tracks[index]?.key);
    const nextIndex = requestedIndex === undefined
      ? sameGenreQueue ? ((Math.max(0, current.queueIndex) + 1) % tracks.length) : 0
      : Math.max(0, Math.min(tracks.length - 1, requestedIndex));
    setSelectedGenreId(genreId);
    current.play(tracks, nextIndex, contextId);
  }, [genreTracklists, rankingContextId]);

  const closeStory = useCallback(() => {
    // No detener nada aquí: el Wrapped ya está sonando en el reproductor global.
    // Así, cualquier salida deja la canción visible y controlable en PlayerBar.
    closeRef.current();
  }, []);

  useAndroidBack(true, () => { closeStory(); return true; }, 95);

  useEffect(() => {
    let disposed = false;
    let appStateHandle: PluginListenerHandle | null = null;
    const pauseWrappedPlayback = () => {
      const globalPlayer = playerRef.current;
      if (
        !globalPlayer.contextId?.startsWith(`wrapped:${periodKey}:`)
        || !globalPlayer.current
        || globalPlayer.paused
      ) return;
      globalPlayer.setPlaybackPaused(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") pauseWrappedPlayback();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    if (isAndroid()) {
      void App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) pauseWrappedPlayback();
      }).then((handle) => {
        if (disposed) void handle.remove();
        else appStateHandle = handle;
      }).catch(() => undefined);
    }

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (appStateHandle) void appStateHandle.remove();
    };
  }, [periodKey]);

  // Un Wrapped anual abierto al borde de medianoche se cierra al terminar el 31.
  useEffect(() => {
    if (!annual) return;
    if (!isAnnualWrappedAvailable()) {
      closeStory();
      return;
    }
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const id = window.setTimeout(closeStory, Math.max(0, midnight.getTime() - now.getTime() + 25));
    return () => window.clearTimeout(id);
  }, [annual, periodKey, closeStory]);

  // Bloquear el scroll del fondo mientras la historia está abierta.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);

  const topTrack = stats.topTracks[0] ?? null;
  const topArtist = stats.topArtists[0] ?? null;
  const topAlbum = stats.topAlbums[0] ?? null;
  const activeGenreId = selectedGenreId && genreTracklists.has(selectedGenreId)
    ? selectedGenreId
    : genreRanking.genres[0]?.id ?? null;
  const activeGenreContextId = activeGenreId ? `${rankingContextId}:genre:${activeGenreId}` : null;
  const isPlayingActiveGenre = Boolean(activeGenreContextId && player.contextId === activeGenreContextId && !player.paused);
  const top30Tracks = useMemo(
    () => stats.queueTracks.length > 0 ? stats.queueTracks : stats.topTracks.map((item) => item.track),
    [stats.queueTracks, stats.topTracks],
  );
  const storySoundtrackTracks = useMemo(() => {
    const candidates = [
      ...stats.queueTracks,
      ...stats.topTracks.map((item) => item.track),
      ...stats.topArtists.flatMap((artist) => artist.topTrack ? [artist.topTrack] : []),
      ...stats.topAlbums.flatMap((album) => album.topTrack ? [album.topTrack] : []),
    ];
    const seen = new Set<string>();
    const unique: Track[] = [];
    for (const track of candidates) {
      if (!track?.key || seen.has(track.key)) continue;
      seen.add(track.key);
      unique.push(track);
    }
    return unique;
  }, [stats.queueTracks, stats.topTracks, stats.topArtists, stats.topAlbums]);
  const playTops = useCallback(() => {
    if (top30Tracks.length === 0) return;
    playWrappedTracks(top30Tracks, 0, "top30");
    closeStory();
  }, [closeStory, playWrappedTracks, top30Tracks]);

  const saveTopTracksPlaylist = async () => {
    const tracks = top30Tracks;
    if (tracks.length === 0 || wrappedPlaylistSaveInFlightRef.current || wrappedPlaylistSavedRef.current) return;
    wrappedPlaylistSaveInFlightRef.current = true;
    setSavingWrappedPlaylist(true);
    const name = `ONDA Wrapped ${periodLabel} · TOP ${tracks.length}`;
    const description = `Tus canciones más escuchadas en ${periodLabel}, guardadas desde ONDA Wrapped.`;
    const cover = tracks.find((track) => track.image)?.image ?? null;
    try {
      // Con canciones de YouTube la playlist no puede vivir en Spotify: antes se creaba
      // allí, se rechazaban las canciones y quedaba vacía. Ahora va solo a ONDA.
      const localOnly = tracksRequireLocalOnlyPlaylist(tracks);
      let playlistId: string;
      try {
        playlistId = await createPlaylist(name, description, cover, localOnly ? { localOnly: true } : undefined);
      } catch (error) {
        if (localOnly) throw error;
        playlistId = await createPlaylist(name, `${description} Guardada solo en ONDA.`, cover, { localOnly: true });
      }
      let syncWarning = "";
      try {
        await addTracksToPlaylist(playlistId, tracks);
      } catch (error) {
        const saved = getLocalPlaylistById(playlistId);
        const allSaved = tracks.every((track) => saved?.tracks.some((item) => item.key === track.key));
        if (!allSaved) throw error;
        syncWarning = " (Spotify no terminó de sincronizarla; está completa en ONDA.)";
      }
      const saved = getLocalPlaylistById(playlistId);
      if (!saved || saved.tracks.length === 0) throw new Error("La playlist quedó sin canciones. Inténtalo de nuevo.");
      wrappedPlaylistSavedRef.current = true;
      setSavedWrappedPlaylist(playlistId);
      toast(`Tu TOP ${saved.tracks.length} de Wrapped quedó guardado en «Mis playlists».${syncWarning}`);
    } catch (error) {
      toast((error as Error).message || "No se pudo guardar la playlist de Wrapped.");
    } finally {
      wrappedPlaylistSaveInFlightRef.current = false;
      setSavingWrappedPlaylist(false);
    }
  };

  /* Banda sonora por lámina, fiel al contexto: en la lámina de un artista
     suena SU canción más escuchada del mes (ya calculada en las stats). */
  const topN = (index: number): Track | null => stats.topTracks[index]?.track ?? stats.topTracks[0]?.track ?? null;

  /*
   * Cada lámina sigue el guion de la edición 2026: fondo propio (`scene`), color de texto
   * (`tone`) y una secuencia de fases (`phases`, en ms) que se revela sola mientras avanza
   * la línea inferior. Al terminar aparecen «Siguiente» y «Compartir esta historia».
   */
  const slides = useMemo(() => {
    const list: WrappedSlideDef[] = [];
    const periodWord = annual ? "año" : "mes";
    const firstName = (getClientSession()?.userName ?? "").trim().split(/\s+/)[0] ?? "";

    /* ---------- 1. Arranque ---------- */
    list.push({
      id: "intro",
      song: topN(0),
      tone: "violet",
      scene: "waves",
      // El anual tiene una fase más: el año entero, enorme, antes de la cuenta.
      phases: annual ? [0, 700, 2200, 3900, 6300] : [0, 700, 2200, 4000],
      holdMs: 700,
      render: (phase) => phase === 0 ? (
        <span className="w26-ring" aria-hidden="true" />
      ) : phase === 1 ? (
        <span className="w26-logo"><AudioLines aria-hidden="true" /><span>ONDA</span></span>
      ) : phase === 2 ? (
        <p className="w26-hello">Prepárate{firstName ? `, ${firstName}` : ""}</p>
      ) : annual && phase === 3 ? (
        <div className="w26-year" data-testid="wrapped-annual-year">
          <span className="w26-year__number" aria-hidden="true">{periodLabel}</span>
          <p className="w26-text w26-text--sm">12 meses. Una sola historia.</p>
          <p className="sr-only">Tu año {periodLabel} en música</p>
        </div>
      ) : (
        <div className="w26-center" data-testid={annual ? "wrapped-annual-intro" : "wrapped-monthly-intro"}>
          <p className="w26-intro-count"><WrappedCountUp value={stats.totalPlays} durationMs={1300} /></p>
          <p className="w26-text w26-text--sm">canciones sonaron en tu {periodWord}.<br />Te toca a ti.</p>
          <p className="w26-period">ONDA Wrapped · {sentenceCase(periodLabel)}</p>
          <span className="w26-swipe-hint"><Hand aria-hidden="true" /> Desliza hacia arriba para descubrir más</span>
        </div>
      ),
    });

    /* ---------- 2. Primera canción ---------- */
    if (firstTrack) {
      const when = new Date(firstTrack.playedAt);
      const dayText = when.toLocaleDateString("es-CO", { day: "numeric", month: "long" });
      const timeText = when.toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });
      list.push({
        id: "intro-track",
        song: firstTrack.track,
        tone: "coral",
        scene: "photo",
        photo: firstTrack.track.image,
        phases: [0, 2600],
        render: (phase) => phase === 0 ? (
          <div className="w26-center">
            <p className="w26-text w26-text--sm">Empezamos desde el principio</p>
            <p className="w26-date">{dayText}<br />{timeText}</p>
          </div>
        ) : (
          <div className="w26-center">
            <Cover src={firstTrack.track.image} alt="" className="w26-cover w26-cover--tilt" rounded="rounded-none" />
            <p className="w26-text w26-text--xs">El {dayText} a las {timeText}</p>
            <p className="w26-text w26-text--xs">Tu primera canción de {periodLabel}</p>
            <h2 className="w26-title">{firstTrack.track.title} de {artistLine(firstTrack.track)}</h2>
          </div>
        ),
      });
    }

    /* ---------- 3. Minutos ---------- */
    const praise = ["", "Buen trabajo", "Bravo", "Estupendo"];
    list.push({
      id: "minutes",
      song: topN(1),
      tone: "lime",
      scene: "thermal",
      phases: [0, 1900, 2500, 3100],
      render: (phase) => phase === 0 ? (
        <W26Lead title={`Escuchaste mucho este ${periodWord}`} subtitle="Llevamos la cuenta." />
      ) : (
        <div className="wrapped-story-stat wrapped-story-stat--minutes w26-center">
          <p key={phase} className="w26-praise">{praise[Math.min(phase, praise.length - 1)]}</p>
          <p className="wrapped-metric__value w26-number"><WrappedCountUp value={stats.totalMinutes} durationMs={1700} /></p>
          <p className="wrapped-metric__label w26-number-label">{annual ? "minutos escuchados" : "minutos"}</p>
          <p className="w26-text w26-text--xs w26-fade-late">
            {stats.totalPlays.toLocaleString("es-CO")} reproducciones y {stats.uniqueTracks.toLocaleString("es-CO")} canciones distintas.
            {!stats.trackListComplete && " Algunos meses antiguos no guardan el detalle completo."}
          </p>
        </div>
      ),
    });

    /* ---------- 3b. Solo anual: el año día por día ---------- */
    if (calendar && calendar.activeDays > 0) {
      const bestDate = calendar.best ? new Date(`${calendar.best.date}T12:00:00`).toLocaleDateString("es-CO", { day: "numeric", month: "long" }) : null;
      const bestKey = calendar.best?.date ?? "";
      list.push({
        id: "year-calendar",
        song: topN(2),
        tone: "lime",
        scene: "dark",
        phases: [0, 1900, 4600],
        holdMs: 1800,
        render: (phase) => phase === 0 ? (
          <W26Lead title="Tu año, día por día" subtitle="Cada luz es un día en que sonó tu música." />
        ) : (
          <div className="w26-cal" data-testid="wrapped-year-calendar" data-callouts={phase >= 2 ? "true" : "false"}>
            <div className="w26-cal__grid" aria-hidden="true">
              {calendar.months.map((month, monthIndex) => (
                <div key={month.label} className="w26-cal__row" style={{ "--row-i": monthIndex } as CSSProperties}>
                  <span className="w26-cal__label">{month.label.slice(0, 1).toUpperCase()}</span>
                  {month.days.map((plays, dayIndex) => {
                    const key = `${periodLabel}-${String(monthIndex + 1).padStart(2, "0")}-${String(dayIndex + 1).padStart(2, "0")}`;
                    const level = plays === 0 ? 0 : Math.max(1, Math.ceil((plays / Math.max(1, calendar.maxPlays)) * 4));
                    return <span key={dayIndex} className={`w26-cal__dot ${key === bestKey ? "is-best" : ""}`} data-level={level} />;
                  })}
                </div>
              ))}
            </div>
            <p className="w26-cal__count"><strong><WrappedCountUp value={calendar.activeDays} durationMs={1400} /></strong> de {calendar.elapsedDays} días tuvieron música</p>
            {phase >= 2 && (
              <div className="w26-cal__callouts">
                {calendar.longestStreak > 1 && <p><strong>{calendar.longestStreak} días seguidos</strong> fue tu racha más larga.</p>}
                {bestDate && calendar.best && <p>El <strong>{bestDate}</strong> fue tu día más musical: {calendar.best.plays.toLocaleString("es-CO")} canciones.</p>}
              </div>
            )}
          </div>
        ),
      });
    }

    /* ---------- 4. Edad musical ---------- */
    if (musicAgeInfo) {
      const young = musicAgeInfo.age < 30;
      list.push({
        id: "music-age",
        song: topN(2),
        tone: "violet",
        scene: "waves",
        phases: [0, 2000],
        render: (phase) => phase === 0 ? (
          <W26Lead title={`${annual ? "Año nuevo" : "Mes nuevo"}, ¿edad nueva?`} subtitle="Vamos a averiguarlo." />
        ) : (
          <div className="w26-center">
            <p className="w26-praise">{young ? "Te ves un poco más joven" : "Tienes alma de clásico"}</p>
            <p className="w26-number w26-number--xl"><WrappedCountUp value={musicAgeInfo.age} durationMs={1400} /></p>
            <p className="w26-text w26-text--xs w26-fade-late">
              {young ? "Más juvenil, como si te hubieras hecho un tratamiento estético. " : "Tus oídos tienen recorrido. "}
              Escuchaste música de {musicAgeInfo.eraLabel}.
            </p>
          </div>
        ),
      });
    }

    /* ---------- 5. Géneros ---------- */
    list.push({
      id: "genre-intro",
      song: topN(2),
      tone: "coral",
      scene: "thermal",
      render: () => (
        <div className="wrapped-genre-intro w26-center">
          <h2 className="w26-title">Alternaste entre <strong>{genreRanking.pending && genreRanking.genreCount === 0 ? "…" : genreRanking.genreCount.toLocaleString("es-CO")}</strong> {genreRanking.genreCount === 1 ? "género" : "géneros"}</h2>
          <p className="w26-text w26-text--xs">{genreRanking.pending && genreRanking.genreCount === 0 ? "Estamos reuniendo los sonidos de tus artistas." : "Te deben doler los brazos de tanto remar."}</p>
        </div>
      ),
    });
    list.push({
      id: "genres",
      song: topN(2),
      // Como en el video: cada género pinta la lámina (letras y manchas) con su propio color.
      tone: GENRE_TONES[Math.max(0, genreRanking.genres.slice(0, 5).findIndex((genre) => genre.id === activeGenreId)) % GENRE_TONES.length],
      scene: "thermal",
      render: () => (
        <div className="wrapped-genre-list w26-list-wrap" data-testid="wrapped-genre-list">
          <p className="wrapped-slide-kicker w26-heading">Tus top géneros</p>
          {genreRanking.genres.length > 0 ? (
            <ol className="wrapped-genre-ranking-list">
              {genreRanking.genres.slice(0, 5).map((genre, index) => {
                const activeRow = genre.id === activeGenreId;
                const tracks = genreTracklists.get(genre.id) ?? [];
                return (
                  <li key={genre.id}>
                    <button
                      type="button"
                      data-wrapped-control="true"
                      data-testid={`wrapped-genre-row-${index + 1}`}
                      aria-pressed={activeRow}
                      aria-label={`Género TOP ${index + 1}: ${genre.name}${activeRow ? ", tocar para cambiar de canción" : ", tocar para reproducir"}`}
                      disabled={tracks.length === 0}
                      onClick={() => playGenre(genre.id, activeRow ? undefined : 0)}
                      className={`wrapped-genre-ranking-row pointer-events-auto ${activeRow ? "is-active" : ""} ${isPlayingActiveGenre && activeRow ? "is-playing" : ""}`}
                    >
                      <span className="wrapped-genre-ranking-row__rank">{index + 1}</span>
                      <span className="wrapped-genre-ranking-row__copy">
                        <span className="wrapped-genre-ranking-row__name">{genre.name}</span>
                        {activeRow && <span className="wrapped-genre-ranking-row__hint">Tocar para cambiar de canción</span>}
                      </span>
                      {activeRow && isPlayingActiveGenre
                        ? <AudioLines aria-hidden="true" className="wrapped-genre-ranking-row__icon" />
                        : <Play aria-hidden="true" className="wrapped-genre-ranking-row__icon wrapped-genre-ranking-row__icon--play" />}
                    </button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p role="status" className="wrapped-genre-empty">
              {genreRanking.pending ? "Cargando los géneros de tus artistas…" : "Aún no hay géneros disponibles para los artistas con ID de Spotify."}
            </p>
          )}
        </div>
      ),
    });

    /* ---------- 6. Estado sonoro ---------- */
    if (relationship) {
      const StatusIcon = statusObjectFor(relationship.label);
      list.push({
        id: "sound-status",
        song: topN(3),
        tone: "violet",
        scene: "violet",
        phases: [0, 2600, 3900],
        render: (phase) => phase === 0 ? (
          <div className="w26-objects">
            <span className="w26-object w26-object--a"><Dices strokeWidth={1.4} /></span>
            <span className="w26-object w26-object--b"><LockKeyhole strokeWidth={1.4} /></span>
            <span className="w26-object w26-object--c"><Binoculars strokeWidth={1.4} /></span>
            <W26Lead title="Tú y tu música tuvieron química" subtitle="Así que, ¿cuál es tu estado sonoro?" />
            <span className="w26-object w26-object--d"><FlaskRound strokeWidth={1.4} /></span>
            <span className="w26-object w26-object--e"><Clover strokeWidth={1.4} /></span>
            <span className="w26-object w26-object--f"><Cherry strokeWidth={1.4} /></span>
          </div>
        ) : phase === 1 ? (
          <span className="w26-object w26-object--hero w26-object--beat"><Heart strokeWidth={1.2} /></span>
        ) : (
          <div className="w26-center">
            <p className="w26-text w26-text--xs">Tu estado sonoro</p>
            <h2 className="w26-title w26-title--lg">{relationship.label}</h2>
            <span className="w26-object w26-object--hero w26-object--float"><StatusIcon strokeWidth={1.2} /></span>
            <p className="w26-text w26-text--xs">{relationship.blurb}</p>
          </div>
        ),
      });
    }

    /* ---------- 7. Canciones ---------- */
    // Portadas de todo lo que sonó: alimentan la cuadrícula que «elige» cada puesto.
    const scanImages = [
      ...stats.rankings.songs.map((item) => item.track.image),
      ...stats.topTracks.map((item) => item.track.image),
      ...stats.topAlbums.map((album) => album.image),
    ];
    if (topTrack) {
      list.push({
        id: "tracks-intro",
        song: topN(3),
        tone: "coral",
        scene: "thermal",
        phases: [0, 1500],
        render: (phase) => (
          <div className="w26-center">
            <h2 className="w26-title">Te hicieron compañía {stats.uniqueTracks.toLocaleString("es-CO")} canciones</h2>
            {phase >= 1 && <p className="w26-text w26-text--xs">Pero una se destacó sobre todas las demás. Empieza la cuenta regresiva.</p>}
          </div>
        ),
      });
    }
    const podiumTracks = stats.topTracks.slice(0, 3);
    for (let index = podiumTracks.length - 1; index >= 0; index--) {
      const item = podiumTracks[index];
      const rank = index + 1;
      const first = rank === 1 ? firstPlayOf(periodEntries, item.track.key) : null;
      const firstMonth = first ? new Date(first).toLocaleDateString("es-CO", { month: "long" }) : null;
      const peak = trackPeakDay(periodEntries, item.track.key);
      const fact = rank === 1 && firstMonth
        ? `Reprodujiste esta canción por primera vez en ${firstMonth} y la seguiste escuchando ${Math.max(0, item.plays - 1).toLocaleString("es-CO")} veces más.`
        : peak && peak.plays >= 3
          ? rank === 3
            ? `Reprodujiste esta canción ${peak.plays.toLocaleString("es-CO")} veces en un solo día. Una hermosa maratón.`
            : `El ${new Date(peak.at).toLocaleDateString("es-CO", { day: "numeric", month: "long" })} la escuchaste ${peak.plays.toLocaleString("es-CO")} veces. No parabas de ponerla.`
          : `La reprodujiste ${item.plays.toLocaleString("es-CO")} veces. Toca para escucharla.`;
      const play = () => playWrappedTracks([item.track], 0, "ranking");
      list.push({
        id: `top-track-${rank}`,
        song: item.track,
        tone: "coral",
        scene: rank === 1 ? "photo" : "thermal",
        photo: rank === 1 ? item.track.image : null,
        phases: rank === 1 ? [0, 1900, 3100] : [0, 1900],
        // Una sola escena continua: la cuadrícula elige, la cámara hace zoom a la casilla y esa casilla queda como portada.
        render: (phase) => (
          <div className="w26-pick">
            <WrappedSongScan
              images={scanImages}
              chosenImage={item.track.image}
              seed={rank * 13 + stats.uniqueTracks}
              zoom={phase >= 1}
              hidden={rank === 1 && phase >= 2}
            />
            {phase >= 1 && (
              <div
                role="button"
                tabIndex={0}
                data-wrapped-control="true"
                aria-label={`Escuchar TOP ${rank}: ${item.track.title}`}
                onClick={play}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    play();
                  }
                }}
                className={`wrapped-track-spotlight w26-pick__info pointer-events-auto cursor-pointer ${rank === 1 && phase >= 2 ? "w26-pick__info--bottom" : ""}`}
              >
                {(rank > 1 || phase >= 2) && (
                  <>
                    <span className="wrapped-slide-kicker w26-text w26-text--xs">{rank === 1 ? "Tu top canción" : `N.º ${rank}`}</span>
                    <span className="w26-title block">{item.track.title}</span>
                    <span className="w26-text w26-text--xs block">{artistLine(item.track)}</span>
                    <span className="w26-text w26-text--xs w26-fade-late block">{fact}</span>
                  </>
                )}
              </div>
            )}
          </div>
        ),
      });
    }
    if (topTrack) {
      list.push({
        id: "tracks",
        song: topN(1),
        tone: "coral",
        scene: "thermal",
        render: () => (
          <div className="wrapped-story-ranking w26-list-wrap">
            <p className="wrapped-slide-kicker w26-heading">Tus top canciones</p>
            <ol className="wrapped-story-ranking__list w26-rows">
              {stats.topTracks.slice(0, 5).map((item, index) => (
                <li key={item.track.key} className="min-w-0">
                  <div
                    role="button"
                    tabIndex={0}
                    data-wrapped-control="true"
                    aria-label={`Escuchar ${item.track.title}`}
                    onClick={() => playWrappedTracks([item.track], 0, "ranking")}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        playWrappedTracks([item.track], 0, "ranking");
                      }
                    }}
                    className="wrapped-story-ranking__row w26-row pointer-events-auto"
                  >
                    <span className="w26-row__rank">{index + 1}</span>
                    <Cover src={item.track.image} alt="" className="w26-row__cover" rounded="rounded-none" />
                    <span className="w26-row__copy">
                      <span className="w26-row__name">{item.track.title}</span>
                      <span className="w26-row__meta">{artistLine(item.track)}</span>
                    </span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
      /* Solo anual: la banda sonora del año, una canción por mes. */
      const heardMonths = soundtrack.filter((month) => month.track);
      if (heardMonths.length >= 2) {
        const peak = soundtrack.reduce((bestMonth, month) => month.plays > bestMonth.plays ? month : bestMonth, soundtrack[0]);
        list.push({
          id: "year-soundtrack",
          song: peak.track ?? topN(0),
          tone: "violet",
          scene: "violet",
          phases: [0, 1800],
          holdMs: 2400,
          render: (phase) => phase === 0 ? (
            <W26Lead title="Cada mes tuvo su canción" subtitle="Esta es la banda sonora de tu año." />
          ) : (
            <div className="w26-months" data-testid="wrapped-year-soundtrack">
              <p className="wrapped-slide-kicker w26-heading">Tu año en 12 canciones</p>
              <ol className="w26-months__grid">
                {soundtrack.map((month, index) => (
                  <li key={month.month} style={{ "--month-i": index } as CSSProperties}>
                    {month.track ? (
                      <button
                        type="button"
                        data-wrapped-control="true"
                        aria-label={`Escuchar la canción de ${month.label}: ${month.track.title}`}
                        onClick={() => month.track && playWrappedTracks([month.track], 0, "ranking")}
                        className={`w26-months__tile pointer-events-auto ${month.month === peak.month ? "is-peak" : ""}`}
                      >
                        <Cover src={month.track.image} alt="" className="w26-months__cover" rounded="rounded-none" />
                        <span className="w26-months__label">{month.label.slice(0, 3)}</span>
                      </button>
                    ) : (
                      <span className="w26-months__tile is-silent"><span className="w26-months__label">{month.label.slice(0, 3)}</span></span>
                    )}
                  </li>
                ))}
              </ol>
              {peak.track && (
                <p className="w26-text w26-text--xs w26-months__note">
                  Tu mes más musical fue <strong>{peak.label}</strong>, y sonó sobre todo «{peak.track.title}».
                </p>
              )}
            </div>
          ),
        });
      }
      list.push({
        id: "songs-playlist",
        song: topN(0),
        tone: "coral",
        scene: "thermal",
        render: () => (
          <div className="w26-center">
            <div className="w26-playlist-art" aria-label={`Playlist: Tus top canciones ${periodLabel}`}>
              <span className="w26-playlist-art__logo"><AudioLines aria-hidden="true" /></span>
              <span className="w26-playlist-art__title">Tus top canciones</span>
              <span className="w26-playlist-art__year">{annual ? periodLabel : sentenceCase(periodLabel)}</span>
            </div>
            <p className="w26-title">Aquí están. Todas tus canciones favoritas en una playlist.</p>
            {top30Tracks.length > 0 && (
              <div className="w26-actions">
                <button
                  type="button"
                  data-wrapped-control="true"
                  disabled={savingWrappedPlaylist || Boolean(savedWrappedPlaylist)}
                  onClick={() => void saveTopTracksPlaylist()}
                  className="w26-pill pointer-events-auto"
                >
                  {savingWrappedPlaylist ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListMusic className="h-4 w-4" />}
                  {savedWrappedPlaylist ? "Guardado en Mis playlists" : savingWrappedPlaylist ? "Guardando…" : "Guardar playlist"}
                </button>
                <button
                  type="button"
                  data-wrapped-control="true"
                  aria-label={`Escuchar mi TOP 30 · ${top30Tracks.length} canciones`}
                  onClick={playTops}
                  className="w26-pill w26-pill--ghost pointer-events-auto"
                >
                  <Play className="h-4 w-4 fill-current" /> Escuchar mi TOP 30
                </button>
              </div>
            )}
          </div>
        ),
      });
    }

    /* ---------- 8. Playlists ---------- */
    if (stats.rankings.playlists.length > 0) {
      const topPlaylists = stats.rankings.playlists.slice(0, 5);
      const selectedIndex = Math.max(-1, Math.min(topPlaylists.length - 1, playlistPickerIndex));
      const playlistPeriodKey = annual ? String(stats.year) : stats.month;
      const totalPlaylistPlays = topPlaylists.reduce((sum, item) => sum + item.plays, 0) || 1;
      const playlistFacts = topPlaylists.map((playlist, index) => {
        const periodActivity = playlist.monthly.filter((month) => annual
          ? month.month.startsWith(`${playlistPeriodKey}-`)
          : month.month === playlistPeriodKey);
        const peakMonth = periodActivity.reduce<WrappedMonthBreakdown | null>(
          (best, month) => !best || month.plays > best.plays ? month : best,
          null,
        );
        if (annual && peakMonth) {
          return `${sentenceCase(peakMonth.label)} fue el mes en el que más contenido escuchaste. Alcanzaste ${peakMonth.plays.toLocaleString("es-CO")} reproducciones.`;
        }
        const share = Math.round((playlist.plays / totalPlaylistPlays) * 100);
        return index === 0
          ? `Fue la playlist que más te acompañó en ${periodLabel}: el ${share}% de lo que sonó en tus top playlists.`
          : `El ${share}% de lo que sonó en tus top playlists salió de aquí.`;
      });
      list.push({
        id: "playlist-count",
        song: topN(3),
        tone: "lime",
        scene: "waves",
        render: () => (
          <div className="wrapped-playlist-count w26-center">
            <h2 className="w26-title">Hablando de playlists, escuchaste <strong>{stats.rankings.playlistCount.toLocaleString("es-CO")}</strong></h2>
            {!stats.rankings.playlistStatsComplete && <p className="w26-text w26-text--xs">Los registros antiguos podrían no incluir todas tus playlists.</p>}
          </div>
        ),
      });
      list.push({
        id: "playlists",
        song: topN(2),
        tone: "lime",
        scene: "lime",
        render: () => (
          <WrappedPlaylistSelector
            items={topPlaylists}
            facts={playlistFacts}
            selectedIndex={selectedIndex}
            onSelect={(index) => {
              setPlaylistPickerIndex(index);
              const playlist = index >= 0 ? topPlaylists[index] : null;
              if (playlist) void playRankedPlaylist(playlist);
            }}
          />
        ),
      });
    }

    /* ---------- 9. Álbumes ---------- */
    if (topAlbum) {
      const rankedAlbums = stats.topAlbums.slice(0, 5);
      const crateYear = annual ? periodLabel : String(new Date().getFullYear());
      // Caja de discos: paso -1 = la caja; 0..n-1 = discos del n.º 5 al n.º 1.
      const crateStep = Math.max(-1, Math.min(rankedAlbums.length - 1, albumCrateStep));
      const crateAlbum = crateStep >= 0 ? rankedAlbums[rankedAlbums.length - 1 - crateStep] ?? null : null;
      const crateRank = crateAlbum ? rankedAlbums.length - crateStep : 0;
      let crateFact: string | null = null;
      let crateNote: string | null = null;
      if (crateAlbum) {
        const facts = albumFacts(periodEntries, crateAlbum.name);
        const ranking = stats.rankings.albums.find((item) => item.id === crateAlbum.id);
        const topPlays = ranking?.tracks.find((item) => item.track.key === crateAlbum.topTrack?.key)?.plays;
        crateNote = crateAlbum.topTrack
          ? `${crateAlbum.topTrack.title} fue la canción que más escuchaste de este álbum${topPlays ? `, con ${topPlays.toLocaleString("es-CO")} reproducciones` : ""}.`
          : null;
        crateFact = crateRank === 1 && facts.minutes > 0
          ? `Lo escuchaste durante ${facts.minutes.toLocaleString("es-CO")} minutos.`
          : crateRank % 2 === 0 && facts.peakDay
            ? `Pasaste la mayor parte del tiempo escuchando este álbum el ${new Date(facts.peakDay).toLocaleDateString("es-CO", { day: "numeric", month: "long" })}.`
            : annual && facts.months > 1
              ? `Reprodujiste este álbum en ${facts.months} meses diferentes.`
              : crateNote;
      }
      // Ciclo continuo, como en el video: caja → n.º 5 … n.º 1 → caja otra vez (y al revés).
      // Lo que asoma detrás del disco: el siguiente (izquierda) o el anterior (derecha), en ciclo.
      const crateItemAt = (step: number) => {
        const wrapped = step > rankedAlbums.length - 1 ? -1 : step < -1 ? rankedAlbums.length - 1 : step;
        return wrapped < 0 ? null : rankedAlbums[rankedAlbums.length - 1 - wrapped] ?? null;
      };
      const nextCrateItem = crateItemAt(crateStep + 1);
      const previousCrateItem = crateItemAt(crateStep - 1);
      const crateFace = (album: (typeof rankedAlbums)[number] | null) => album
        ? <Cover src={album.image} alt="" className="h-full w-full" rounded="rounded-none" />
        : <span className="w26-crate__vortex"><span>{crateYear}</span></span>;
      const moveCrate = (direction: 1 | -1) => {
        let target = crateStep + direction;
        if (target > rankedAlbums.length - 1) target = -1;
        if (target < -1) target = rankedAlbums.length - 1;
        setAlbumCrateDirection(direction);
        setAlbumCrateStep(target);
      };
      list.push({
        id: "album-crate",
        song: crateAlbum?.topTrack ?? topAlbum.topTrack ?? topN(2),
        tone: "violet",
        scene: "neon",
        render: () => (
          <div
            data-testid="wrapped-album-card"
            data-album-rank={crateRank}
            data-album-count={rankedAlbums.length}
            data-crate-direction={albumCrateDirection > 0 ? "forward" : "back"}
            role="group"
            aria-label={crateAlbum
              ? `Álbum TOP ${crateRank} de ${rankedAlbums.length}: ${crateAlbum.name}. Desliza a la izquierda hacia el TOP 1 y a la derecha para volver.`
              : `Caja con tus ${rankedAlbums.length} álbumes más escuchados. Desliza a la izquierda para explorar.`}
            className="wrapped-album-spotlight w26-crate-slide pointer-events-auto"
            onPointerDown={startAlbumCardDrag}
            onPointerMove={moveAlbumCardDrag}
            onPointerUp={(event) => finishAlbumCardDrag(event, false, moveCrate)}
            onPointerCancel={(event) => finishAlbumCardDrag(event, true, moveCrate)}
          >
            <div className="w26-crate">
              <span className="w26-crate__sleeve w26-crate__sleeve--3" aria-hidden="true" />
              <span className="w26-crate__sleeve w26-crate__sleeve--2" aria-hidden="true" />
              <span className="w26-crate__sleeve w26-crate__sleeve--1" aria-hidden="true" />
              <span aria-hidden="true" className={`w26-crate__under w26-crate__under--next ${nextCrateItem ? "" : "w26-crate__under--box"}`}>{crateFace(nextCrateItem)}</span>
              <span aria-hidden="true" className={`w26-crate__under w26-crate__under--previous ${previousCrateItem ? "" : "w26-crate__under--box"}`}>{crateFace(previousCrateItem)}</span>
              {crateAlbum ? (
                <div
                  key={crateAlbum.id}
                  role="img"
                  aria-label={`Portada de ${crateAlbum.name}`}
                  className="w26-crate__record pointer-events-auto"
                >
                  <Cover src={crateAlbum.image} alt="" className="h-full w-full" rounded="rounded-none" />
                </div>
              ) : (
                <button
                  type="button"
                  data-wrapped-control="true"
                  aria-label="Abrir la caja de discos"
                  onClick={() => { if (Date.now() >= albumDragClickUntilRef.current) moveCrate(1); }}
                  className="w26-crate__front pointer-events-auto"
                >
                  <span className="w26-crate__vortex"><span>{crateYear}</span></span>
                </button>
              )}
            </div>
            <div className="w26-crate__nav" aria-label="Explorar la caja de discos">
              <button type="button" data-wrapped-control="true" aria-label="Disco anterior" onClick={() => moveCrate(-1)} className="pointer-events-auto"><ChevronLeft aria-hidden="true" /></button>
              <span>Desliza para explorar</span>
              <button type="button" data-wrapped-control="true" aria-label="Disco siguiente" onClick={() => moveCrate(1)} className="pointer-events-auto"><ChevronRight aria-hidden="true" /></button>
            </div>
            {crateAlbum ? (
              <div key={`copy-${crateAlbum.id}`} className="w26-crate__copy">
                <p className="wrapped-slide-kicker w26-text w26-text--xs">{crateRank === 1 ? "Tu top álbum" : `Tu álbum n.º ${crateRank}`}</p>
                <h2 className="w26-title">{crateAlbum.name}</h2>
                <p className="w26-text w26-text--xs">{crateAlbum.artist}</p>
                {crateFact && <p className="wrapped-album-spotlight__note w26-text w26-text--xs">{crateFact}{crateFact !== crateNote && crateNote ? <span className="sr-only"> {crateNote}</span> : null}</p>}
              </div>
            ) : (
              <div className="w26-crate__copy">
                <h2 className="w26-title">Reprodujiste {stats.rankings.albums.length.toLocaleString("es-CO")} álbumes</h2>
                <p className="w26-text w26-text--xs">Explora tu biblioteca para encontrar tu número uno.</p>
              </div>
            )}
          </div>
        ),
      });
      list.push({
        id: "albums",
        song: topAlbum.topTrack ?? topN(2),
        tone: "violet",
        scene: "neon",
        render: () => (
          <div className="wrapped-story-ranking w26-list-wrap">
            <p className="wrapped-slide-kicker w26-heading">Tus top álbumes</p>
            <div className="w26-pile" aria-hidden="true">
              {rankedAlbums.map((album, index) => (
                <span key={album.id} style={{ "--tile-i": index } as CSSProperties}>
                  <Cover src={album.image} alt="" className="h-full w-full" rounded="rounded-none" />
                </span>
              ))}
            </div>
            <ol className="w26-plain-list">
              {rankedAlbums.map((album, index) => (
                <li key={album.id}>
                  <span>{index + 1}</span>
                  <span><strong>{album.name}</strong><small>{album.artist}</small></span>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }

    /* ---------- 10. Lugar musical ---------- */
    if (place) {
      list.push({
        id: "listening-place",
        song: topN(2),
        tone: "coral",
        scene: "dark",
        phases: [0, 1500, 3200],
        render: (phase) => phase < 2 ? (
          <div className="w26-portal">
            <span className="w26-portal__ring" aria-hidden="true" />
            <div className="w26-portal__copy">
              <h2 className="w26-title">Te reservamos un boleto de ida a tu lugar musical</h2>
              {phase === 1 && <p className="w26-text w26-text--xs">Te tocó el asiento del medio, perdón.</p>}
            </div>
          </div>
        ) : (
          <div className="w26-place">
            <div className="w26-place__bg" aria-hidden="true">
              {[...stats.topAlbums, ...stats.topTracks.map((item) => ({ id: item.track.key, image: item.track.image }))].slice(0, 12).map((item, index) => (
                <span key={`${item.id}-${index}`}><Cover src={item.image} alt="" className="h-full w-full" rounded="rounded-none" /></span>
              ))}
            </div>
            <div className="w26-place__top">
              <p className="w26-text w26-text--xs">Tu lugar musical</p>
              <h2 className="w26-title w26-title--lg">{place.city}, {place.country}</h2>
            </div>
            <p className="w26-text w26-text--xs w26-place__why">{place.why}</p>
          </div>
        ),
      });
    }

    /* ---------- 11. Artistas ---------- */
    if (topArtist && artistCards.length > 0) {
      list.push({
        id: "artist-count",
        song: topN(1),
        tone: "violet",
        scene: "violet",
        render: () => (
          <div className="wrapped-artist-count w26-center">
            <h2 className="w26-title">Escuchaste a <strong>{stats.uniqueArtists.toLocaleString("es-CO")}</strong> artistas</h2>
            <p className="w26-text w26-text--xs">Tus top cinco están guardados aquí.</p>
          </div>
        ),
      });
      list.push({
        id: "artist-intro",
        song: topArtist.topTrack ?? topN(0),
        tone: "violet",
        scene: "violet",
        render: () => (
          <div className="wrapped-artist-envelope-wrap" data-opening={envelopeOpening ? "true" : "false"}>
            <div className="wrapped-artist-envelope-peek" aria-hidden="true">
              {artistCards.slice(0, 3).map((artist, index) => (
                <span key={`${artist.name}-${index}`} style={{ "--peek-i": index } as CSSProperties}>
                  <Cover src={(artist.id ? artistProfiles[artist.id]?.image : null) ?? artist.image} alt="" className="h-full w-full" rounded="rounded-full" />
                </span>
              ))}
            </div>
            <div className="w26-env">
            <div data-envelope="true" className="wrapped-artist-envelope" aria-label={`ONDA Wrapped ${periodLabel}: sobre de tarjetas de artistas`}>
              <span className="w26-env__slit" aria-hidden="true" />
              <div className="wrapped-artist-envelope__title">Tu<br />artista<br />top</div>
              <div className="wrapped-artist-envelope__brand" aria-hidden="true"><span>ONDA</span><span>WRAPPED{annual ? periodLabel : ""}</span></div>
              <div className="wrapped-artist-envelope__footer"><span>SOBRE DE TARJETAS</span><span>N.º 1–5</span></div>
            </div>
            {/* La tira se rasga de izquierda a derecha: lo que el dedo ya pasó se levanta, el resto sigue pegado. */}
            <span className="w26-env__strip w26-env__strip--stuck" aria-hidden="true" />
            <span className="w26-env__strip w26-env__strip--torn" aria-hidden="true" />
            </div>
            <p className="wrapped-artist-envelope__hint">Desliza a la derecha para abrir<br /><span>*momento ASMR*</span></p>
          </div>
        ),
      });
      list.push({
        id: "artists",
        song: (visibleArtistCard?.topTrack ?? topArtist.topTrack) ?? topN(2),
        tone: "violet",
        scene: "violet",
        render: () => (
          <div
            className="wrapped-artist-carousel"
            data-testid="wrapped-artist-carousel"
            data-artist-page={artistCardIndex}
            data-wrapped-control="true"
            onPointerDown={startArtistDeckDrag}
            onPointerMove={moveArtistDeckDrag}
            onPointerUp={finishArtistDeckDrag}
            onPointerCancel={(event) => finishArtistDeckDrag(event, true)}
          >
            {visibleArtistCard ? (
              <div className="wrapped-artist-profile-stage">
                {visibleArtistRank === 1 ? (
                  <div className="wrapped-artist-top-note w26-center">
                    <h2 className="w26-title">Tu top artista</h2>
                    <p className="w26-text w26-text--xs">
                      Se hicieron compañía por {artistMinutesListened(stats, visibleArtistCard).toLocaleString("es-CO")} minutos: el {artistListeningShare(stats, visibleArtistCard).toLocaleString("es-CO", { maximumFractionDigits: 1 })}% de todo lo que escuchaste.
                    </p>
                    <span className="w26-sparkles" aria-hidden="true"><Sparkle /><Sparkle /><Sparkle /><Sparkle /></span>
                  </div>
                ) : (
                  <p className="w26-rank">N.º {visibleArtistRank}</p>
                )}
                <div className="wrapped-artist-profile-stack">
                  <span aria-hidden="true" className="wrapped-artist-profile-stack__shadow wrapped-artist-profile-stack__shadow--back" />
                  <span aria-hidden="true" className="wrapped-artist-profile-stack__shadow wrapped-artist-profile-stack__shadow--middle" />
                  <button
                    type="button"
                    key={`${artistCardIndex}-${visibleArtistCard.name}`}
                    data-testid="wrapped-artist-card"
                    data-artist-rank={visibleArtistRank}
                    data-wrapped-control="true"
                    aria-label={artistCardFlipped
                      ? `Volver al frente de TOP ${visibleArtistRank}, ${visibleArtistCard.name}`
                      : `Dar vuelta a la tarjeta TOP ${visibleArtistRank}, ${visibleArtistCard.name}`}
                    aria-roledescription="tarjeta de artista; toca para voltear y desliza a la derecha para ir a la siguiente"
                    className={`wrapped-artist-profile-card pointer-events-auto ${artistCardFlipped ? "wrapped-artist-profile-card--flipped" : ""} ${artistCardDirection > 0 ? "wrapped-artist-profile-card--enter-next" : "wrapped-artist-profile-card--enter-previous"} ${visibleArtistRank === 1 ? "wrapped-artist-profile-card--top-one" : ""}`}
                    style={{
                      "--wrapped-artist-drag-x": "0px",
                      "--wrapped-artist-drag-angle": "0deg",
                    } as CSSProperties}
                    onClick={handleArtistDeckClick}
                  >
                    <span className="wrapped-artist-profile-card__inner">
                      <span className="wrapped-artist-profile-card__face wrapped-artist-profile-card__face--front w26-card">
                        <span className="w26-card__strip" aria-hidden="true"><span>ONDA WRAPPED{annual ? ` ${periodLabel}` : ""}</span></span>
                        <span className="w26-card__body">
                          <span className="w26-card__name">{visibleArtistCard.name}</span>
                          <span className="w26-card__rule" />
                          <span className="w26-card__grid">
                            <span><small>PRIMERA REPRODUCCIÓN</small><strong>{visibleArtistStats?.firstPlayedAt ? new Date(visibleArtistStats.firstPlayedAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" }).replace(".", "") : "—"}</strong></span>
                            <span><small>CANCIONES REPRODUCIDAS</small><strong>{(visibleArtistStats?.songs ?? 0).toLocaleString("es-CO")}</strong></span>
                            <span><small>DÍAS DE REPRODUCCIÓN</small><strong>{(visibleArtistStats?.days ?? 0).toLocaleString("es-CO")}</strong></span>
                            <span><small>MINUTOS</small><strong>{artistMinutesListened(stats, visibleArtistCard).toLocaleString("es-CO")}</strong></span>
                          </span>
                          {visibleArtistCard.topTrack && (
                            <span className="w26-card__song">
                              <Cover src={visibleArtistCard.topTrack.image} alt="" className="w26-card__song-cover" rounded="rounded-none" />
                              <span><small>TOP CANCIÓN</small><strong>{visibleArtistCard.topTrack.title}</strong></span>
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="wrapped-artist-profile-card__face wrapped-artist-profile-card__face--back w26-card w26-card--holo">
                        <span className="w26-card__strip" aria-hidden="true"><span>TOP ARTISTA N.º {visibleArtistRank}</span></span>
                        <span className="w26-card__body">
                          <Cover
                            src={(visibleArtistCard.id ? artistProfiles[visibleArtistCard.id]?.image : null) ?? visibleArtistCard.image}
                            alt=""
                            className="w26-card__portrait wrapped-artist-profile-card__portrait"
                            rounded="rounded-full"
                          />
                          <span className="w26-card__name">{visibleArtistCard.name}</span>
                          <span className="w26-card__grid">
                            <span><small>PORCENTAJE DE TUS ESCUCHAS</small><strong>{artistListeningShare(stats, visibleArtistCard).toLocaleString("es-CO", { maximumFractionDigits: 1 })}%</strong></span>
                            <span><small>REPRODUCCIONES</small><strong>{visibleArtistCard.plays.toLocaleString("es-CO")}</strong></span>
                          </span>
                        </span>
                      </span>
                    </span>
                  </button>
                </div>
                <p className="wrapped-artist-profile-stage__hint">Toca para dar vuelta<br />Desliza a la derecha para ir a la siguiente</p>
                {visibleArtistTrackQueue.length > 0 && (
                  <button
                    type="button"
                    data-wrapped-control="true"
                    aria-label={`Escuchar una canción de ${visibleArtistCard.name}`}
                    onClick={() => playWrappedTracks(visibleArtistTrackQueue, 0, "ranking")}
                    className="w26-pill w26-pill--ghost w26-pill--sm pointer-events-auto"
                  ><Play aria-hidden="true" className="h-3.5 w-3.5 fill-current" /> Escuchar una canción</button>
                )}
              </div>
            ) : (
              <section className="wrapped-artist-summary-card w26-center" aria-label="Tus cinco artistas más escuchados">
                <h2 className="w26-heading">Tus top artistas</h2>
                <div className="wrapped-artist-collage" aria-label="Retratos de tus cinco artistas más escuchados">
                  {artistCards.map((artist, index) => (
                    <span key={`${artist.name}-${index}`} className="wrapped-artist-collage__portrait" data-rank={index + 1}>
                      <Cover
                        src={(artist.id ? artistProfiles[artist.id]?.image : null) ?? artist.image}
                        alt={`Retrato de ${artist.name}`}
                        className="wrapped-artist-collage__image"
                        rounded="rounded-full"
                      />
                    </span>
                  ))}
                </div>
                <ol className="wrapped-artist-summary-card__list w26-plain-list w26-plain-list--center">
                  {artistCards.map((artist, index) => (
                    <li key={`${artist.name}-${index}`}><span>{index + 1}</span><strong>{artist.name}</strong></li>
                  ))}
                </ol>
              </section>
            )}
            <div className="wrapped-artist-pagination">
              <button
                type="button"
                data-wrapped-control="true"
                data-artist-pagination="true"
                aria-label="Artista anterior"
                disabled={artistCardIndex === 0}
                onClick={() => goToArtistCard(artistCardIndex - 1, -1)}
                className="wrapped-artist-pagination__arrow pointer-events-auto"
              ><ArrowLeft aria-hidden="true" /></button>
              <div className="wrapped-artist-pagination__dots" role="tablist" aria-label="Páginas del mazo de artistas">
                {Array.from({ length: artistCards.length + 1 }, (_, index) => (
                  <button
                    key={index}
                    type="button"
                    role="tab"
                    data-wrapped-control="true"
                    data-artist-pagination="true"
                    aria-label={index === artistCards.length ? "Ver resumen de tus artistas" : `Ver artista TOP ${artistCards.length - index}`}
                    aria-selected={artistCardIndex === index}
                    onClick={() => goToArtistCard(index, index >= artistCardIndex ? 1 : -1)}
                    className={`wrapped-artist-pagination__dot pointer-events-auto ${artistCardIndex === index ? "is-active" : ""}`}
                  ><span className="sr-only">{index === artistCards.length ? "Resumen" : `TOP ${artistCards.length - index}`}</span></button>
                ))}
              </div>
              <button
                type="button"
                data-wrapped-control="true"
                data-artist-pagination="true"
                aria-label="Artista siguiente"
                disabled={artistCardIndex >= artistCards.length}
                onClick={() => goToArtistCard(artistCardIndex + 1, 1)}
                className="wrapped-artist-pagination__arrow wrapped-artist-pagination__arrow--next pointer-events-auto"
              ><ArrowLeft aria-hidden="true" /></button>
            </div>
          </div>
        ),
      });
    }

    /* ---------- 12. Máquina del tiempo ---------- */
    if (pastYears.length > 0) {
      const ordered = [...pastYears].sort((a, b) => a.year - b.year);
      const selected = ordered[Math.min(timeYearIndex, ordered.length - 1)] ?? ordered[0];
      list.push({
        id: "time-machine",
        song: selected.track ?? topN(0),
        tone: "lime",
        scene: "warp",
        phases: [0, 2800],
        render: (phase) => phase === 0 ? (
          <W26Lead title="Y una cosa más" subtitle={`Construimos una máquina del tiempo para ti. Nos vemos en ${ordered[0].year}.`} />
        ) : (
          <div className="w26-center">
            <p className="w26-text w26-text--xs">{selected === ordered[0] ? "Tu primer año" : "Volvamos a"}</p>
            <p className="w26-year">{selected.year}</p>
            <Cover src={selected.track?.image ?? null} alt="" className="w26-time-cover" rounded="rounded-full" />
            <p className="w26-text w26-text--xs">
              {selected.track
                ? `Si tu ${selected.year} tuviera un soundtrack, sería ${selected.track.title} de ${artistLine(selected.track)}. Ese año sonaron ${selected.plays.toLocaleString("es-CO")} canciones en ONDA.`
                : `Ese año sonaron ${selected.plays.toLocaleString("es-CO")} canciones en ONDA.`}
            </p>
            {ordered.length > 1 && (
              <div className="w26-year-tabs" role="tablist" aria-label="Años de la máquina del tiempo">
                {ordered.map((year, index) => (
                  <button
                    key={year.year}
                    type="button"
                    role="tab"
                    data-wrapped-control="true"
                    aria-selected={year === selected}
                    onClick={() => setTimeYearIndex(index)}
                    className="pointer-events-auto"
                  >{year.year}</button>
                ))}
              </div>
            )}
          </div>
        ),
      });
    }

    /* ---------- 12b. Solo anual: créditos finales ---------- */
    if ("year" in stats && stats.topArtists[0]) {
      const credits: { role: string; names: string[] }[] = [
        { role: "Protagonista", names: [stats.topArtists[0].name] },
        { role: "Reparto", names: stats.topArtists.slice(1, 5).map((artist) => artist.name) },
        { role: "Tema principal", names: topTrack ? [`«${topTrack.track.title}» · ${artistLine(topTrack.track)}`] : [] },
        { role: "Banda sonora", names: stats.topTracks.slice(1, 5).map((item) => `«${item.track.title}»`) },
        { role: "Álbum del año", names: stats.topAlbums[0] ? [stats.topAlbums[0].name] : [] },
        { role: "Género", names: genreRanking.genres[0] ? [sentenceCase(genreRanking.genres[0].name)] : [] },
        { role: "Duración", names: [`${stats.totalMinutes.toLocaleString("es-CO")} minutos`] },
        { role: "Días de rodaje", names: [`${(calendar?.activeDays || stats.activeDays).toLocaleString("es-CO")} días`] },
        { role: "Mes estelar", names: stats.bestMonth ? [sentenceCase(stats.bestMonth.monthLabel)] : [] },
        { role: "Filmado en", names: place ? [`${place.city}, ${place.country}`] : [] },
      ].filter((credit) => credit.names.length > 0);
      list.push({
        id: "year-credits",
        song: topN(0),
        tone: "violet",
        scene: "dark",
        holdMs: 9000,
        render: () => (
          <div className="w26-credits" data-testid="wrapped-year-credits">
            <div className="w26-credits__roll">
              <p className="w26-credits__presents">ONDA presenta</p>
              <h2 className="w26-credits__title">Tu {periodLabel}</h2>
              {credits.map((credit) => (
                <div key={credit.role} className="w26-credits__block">
                  <p className="w26-credits__role">{credit.role}</p>
                  {credit.names.map((name) => <p key={name} className="w26-credits__name">{name}</p>)}
                </div>
              ))}
              <p className="w26-credits__end">Fin.</p>
              <p className="w26-credits__next">Continuará en {stats.year + 1}</p>
            </div>
          </div>
        ),
      });
    }

    /* ---------- 13. Cierre ---------- */
    list.push({
      id: "outro",
      song: topN(0),
      tone: "violet",
      scene: "waves",
      render: () => (
        <W26Lead title={annual ? "Uf, qué año" : "Uf, qué mes"} subtitle="Ahora disfruta de tus logros." />
      ),
    });

    /* ---------- 14. Tu yo musical ---------- */
    if (topArtist) {
      const profileRows = [
        musicAgeInfo ? { label: "Edad musical", value: String(musicAgeInfo.age) } : null,
        relationship ? { label: "Estado sonoro", value: relationship.label } : null,
        place ? { label: "Tu lugar musical", value: `${place.city}, ${place.country}` } : null,
        genreRanking.genres[0] ? { label: "Top género", value: genreRanking.genres[0].name } : null,
      ].filter((row): row is { label: string; value: string } => Boolean(row)).slice(0, 3);
      list.push({
        id: "music-self",
        song: topN(0),
        tone: "lime",
        scene: "thermal",
        render: () => (
          <div className="w26-self">
            <p className="w26-text w26-text--xs">Tu yo musical</p>
            <button
              type="button"
              data-wrapped-control="true"
              data-self-card={selfCard}
              aria-label={profileRows.length > 0 ? "Ver la siguiente tarjeta de tu yo musical" : "Tu resumen musical"}
              onClick={() => profileRows.length > 0 && setSelfCard((current) => (current + 1) % 2)}
              className="w26-self__track pointer-events-auto"
            >
              <article className="w26-summary" aria-hidden={selfCard !== 0}>
                <div className="w26-summary__art"><Cover src={topArtist.image} alt="" className="h-full w-full" rounded="rounded-none" /></div>
                <div className="w26-summary__cols">
                  <div><small>Top artistas</small>{stats.topArtists.slice(0, 5).map((artist, index) => <span key={artist.name}>{index + 1} {artist.name}</span>)}</div>
                  <div><small>Top canciones</small>{stats.topTracks.slice(0, 5).map((item, index) => <span key={item.track.key}>{index + 1} {item.track.title}</span>)}</div>
                </div>
                <div className="w26-summary__cols w26-summary__cols--big">
                  <div><small>Minutos escuchados</small><strong>{stats.totalMinutes.toLocaleString("es-CO")}</strong></div>
                  <div><small>Top género</small><strong>{genreRanking.genres[0]?.name ?? "—"}</strong></div>
                </div>
                <p className="w26-summary__brand"><AudioLines aria-hidden="true" /> ONDA WRAPPED · {periodLabel}</p>
              </article>
              {profileRows.length > 0 && (
                <article className="w26-summary w26-summary--profile" aria-hidden={selfCard !== 1}>
                  <div className="w26-summary__portrait"><Cover src={(topArtist.id ? artistProfiles[topArtist.id]?.image : null) ?? topArtist.image} alt="" className="h-full w-full" rounded="rounded-full" /></div>
                  <div className="w26-summary__cols">
                    {profileRows.map((row) => <div key={row.label}><small>{row.label}</small><strong>{row.value}</strong></div>)}
                  </div>
                  <p className="w26-summary__brand"><AudioLines aria-hidden="true" /> ONDA WRAPPED · {periodLabel}</p>
                </article>
              )}
            </button>
            {profileRows.length > 0 && <p className="w26-text w26-text--xs">Toca la tarjeta para ver más…</p>}
          </div>
        ),
      });
    }

    /* ---------- 15. Wrapped Party ---------- */
    list.push({
      id: "party",
      song: topN(0),
      tone: "lime",
      scene: "waves",
      render: () => (
        <div className="w26-center">
          <h2 className="w26-title">Empieza una Wrapped Party</h2>
          <p className="w26-text w26-text--xs">Reúne a tus amigos y descubre cuánto saben de lo que escuchaste en {periodLabel}.</p>
          <button
            type="button"
            data-wrapped-control="true"
            onClick={() => void startParty()}
            disabled={partyBusy}
            className="w26-pill w26-pill--lime pointer-events-auto"
          >
            {partyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PartyPopper className="h-4 w-4" />}
            {partyLink ? "Compartir la fiesta" : "Empezar una fiesta"}
          </button>
        </div>
      ),
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    stats,
    firstTrack,
    relationship,
    place,
    pastYears,
    calendar,
    soundtrack,
    timeYearIndex,
    playlistPickerIndex,
    top30Tracks,
    playTops,
    playWrappedTracks,
    goToArtistCard,
    artistCards,
    artistCardIndex,
    artistCardDirection,
    artistCardFlipped,
    artistProfiles,
    visibleArtistCard,
    visibleArtistRank,
    visibleArtistStats,
    visibleArtistTrackQueue,
    playGenre,
    activeGenreId,
    isPlayingActiveGenre,
    genreRanking.genreCount,
    genreRanking.genres,
    genreRanking.pending,
    savingWrappedPlaylist,
    savedWrappedPlaylist,
    musicAgeInfo,
    envelopeOpening,
    periodEntries,
    partyBusy,
    partyLink,
    selfCard,
    albumCrateStep,
    albumCrateDirection,
  ]);

  const last = slides.length - 1;
  const navigateSlide = (direction: 1 | -1, axis: "x" | "y" = "y") => {
    const target = Math.max(0, Math.min(last, slide + direction));
    if (target === slide) return;
    // El sobre de artistas se abre (la tira se rasga y asoman las tarjetas) antes de pasar.
    if (slides[slide]?.id === "artist-intro" && direction > 0 && motionAllowed) {
      if (envelopeOpening) return;
      setEnvelopeOpening(true);
      window.setTimeout(() => {
        storyContentRef.current?.style.setProperty("--wrapped-tear", "0");
        setEnvelopeOpening(false);
        setSlideMotion({ axis, direction });
        setSlide(target);
      }, 700);
      return;
    }
    setSlideMotion({ axis, direction });
    setSlide(target);
  };
  const next = () => navigateSlide(1, "y");
  const back = () => navigateSlide(-1, "y");
  const active = slides[slide];
  const exiting = exitingSlide && exitingSlide.index !== slide ? slides[exitingSlide.index] ?? null : null;
  /* Revelado por fases: la línea inferior avanza mientras la lámina se cuenta sola. */
  const activePhases = active.phases ?? [0];
  const lastPhase = activePhases.length - 1;
  const revealMs = (activePhases[lastPhase] ?? 0) + (active.holdMs ?? (activePhases.length > 1 ? 1500 : 900));
  const [reveal, setReveal] = useState<{ id: string; phase: number; done: boolean }>({ id: "", phase: 0, done: false });
  useEffect(() => {
    const id = active.id;
    if (!motionAllowed) {
      setReveal({ id, phase: lastPhase, done: true });
      return;
    }
    setReveal({ id, phase: 0, done: false });
    const timers = activePhases.slice(1).map((at, index) => window.setTimeout(() => {
      setReveal((current) => current.id === id ? { ...current, phase: Math.max(current.phase, index + 1) } : current);
    }, at));
    timers.push(window.setTimeout(() => {
      setReveal((current) => current.id === id ? { id, phase: lastPhase, done: true } : current);
    }, revealMs));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
    // Las fases se fijan por lámina; solo reinicia al cambiar de lámina.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active.id, motionAllowed]);
  const activePhase = reveal.id === active.id ? reveal.phase : motionAllowed ? 0 : lastPhase;
  const revealDone = reveal.id === active.id ? reveal.done : !motionAllowed;
  const finishReveal = () => setReveal({ id: active.id, phase: lastPhase, done: true });
  useEffect(() => {
    if (!exitingSlide) return;
    // Respaldo si animationend no llega (pestaña oculta, animación cancelada).
    const timer = window.setTimeout(() => setExitingSlide((current) => current?.seq === exitingSlide.seq ? null : current), 520);
    return () => window.clearTimeout(timer);
  }, [exitingSlide]);
  const playlistTrackCacheRef = useRef(new Map<string, Track[]>());
  const isWrappedPlayerContext = player.contextId?.startsWith(`wrapped:${periodKey}:`) ?? false;
  const soundtrackTrack = isWrappedPlayerContext ? player.current ?? active.song : active.song;
  const soundtrackPlaying = isWrappedPlayerContext && Boolean(player.current) && !player.paused && !player.buffering;
  const receiptTarget = useMemo(() => {
    const id = active?.id ?? "";
    const topTrackItem = stats.topTracks[0];
    const topArtistItem = stats.topArtists[0];
    const topAlbumItem = stats.topAlbums[0];
    if ((id === "tracks" || id.startsWith("top-track")) && topTrackItem) {
      const key = topTrackItem.track.key;
      return { title: topTrackItem.track.title, build: () => listeningReceipt(periodEntries, (track) => track.key === key, topTrackItem.track.title, artistLine(topTrackItem.track), topTrackItem.plays) };
    }
    if ((id === "artists" || id === "artist-count" || id === "top-artist") && topArtistItem) {
      const name = topArtistItem.name.toLocaleLowerCase("es");
      return { title: topArtistItem.name, build: () => listeningReceipt(periodEntries, (track) => track.artists.some((artist) => artist.name.toLocaleLowerCase("es") === name), topArtistItem.name, "Tu artista n.º 1", topArtistItem.plays) };
    }
    if ((id === "albums" || id === "album-crate") && topAlbumItem) {
      const albumName = topAlbumItem.name;
      return { title: albumName, build: () => listeningReceipt(periodEntries, (track) => track.album?.name === albumName, albumName, topAlbumItem.artist, topAlbumItem.plays) };
    }
    return null;
  }, [active?.id, periodEntries, stats.topAlbums, stats.topArtists, stats.topTracks]);
  /* El botón TOP abre el ranking de la categoría de la lámina (como «TOP 9» en álbumes). */
  const slideRankingTab: "playlists" | "songs" | "albums" | "artists" | null = /album/.test(active.id)
    ? "albums"
    : /track|songs/.test(active.id)
      ? "songs"
      : /playlist/.test(active.id)
        ? "playlists"
        : /artist/.test(active.id)
          ? "artists"
          : null;
  const slideRankingCount = slideRankingTab
    ? Math.max(1, Math.min(20, slideRankingTab === "songs" ? stats.rankings.songs.length : slideRankingTab === "albums" ? stats.rankings.albums.length : slideRankingTab === "playlists" ? stats.rankings.playlists.length : stats.rankings.artists.length))
    : 20;
  const openRanking = () => {
    if (slideRankingTab) {
      setRankingTab(slideRankingTab);
      setExpandedRankId(null);
    }
    setRankingOpen(true);
  };
  const soundtrackLoading = isWrappedPlayerContext && player.buffering;
  const soundtrackError = isWrappedPlayerContext ? player.playbackError : null;
  const audioNeedsGesture = isWrappedPlayerContext && player.manualPlaybackRequired;
  const canToggleSoundtrack = Boolean(storySoundtrackTracks.length > 0 || (isWrappedPlayerContext && player.current));
  const soundtrackSlideTrack = active.song ?? storySoundtrackTracks[0] ?? null;
  const soundtrackPreview = soundtrackPreviewRef.current;
  const soundtrackPreviewSeconds = player.contextId === storyContextId
    && soundtrackPreview
    && soundtrackPreview.trackKey === soundtrackTrack?.key
    ? Math.round((soundtrackPreview.endMs - soundtrackPreview.startMs) / 1000)
    : 0;

  const startWrappedPreview = useCallback((track: Track) => {
    const cachedHighlight = getCachedWrappedHighlightRange(track);
    const range = cachedHighlight ?? getWrappedPreviewRange(track);
    const preview: WrappedSoundtrackPreview = {
      trackKey: track.key,
      startMs: range.startMs,
      endMs: range.endMs,
      seekApplied: false,
      highlightDetected: Boolean(cachedHighlight),
      pendingRange: null,
      applyPendingImmediately: false,
      onHighlightReady: null,
    };
    soundtrackPreviewRef.current = preview;
    setSoundtrackHighlightDetected(preview.highlightDetected);
    playerRef.current.setTransientGain(1);
    playerRef.current.play([track], 0, storyContextId);

    if (!cachedHighlight) {
      void resolveWrappedHighlightRange(track).then((highlight) => {
        if (!highlight || soundtrackPreviewRef.current !== preview) return;
        if (!preview.seekApplied) {
          // If lyrics arrive before the player is ready, use the chorus for
          // this first seek instead of starting with the duration estimate.
          preview.startMs = highlight.startMs;
          preview.endMs = highlight.endMs;
        } else if (highlight.startMs !== preview.startMs) {
          preview.pendingRange = highlight;
          preview.applyPendingImmediately = true;
          preview.onHighlightReady?.();
        }
        preview.highlightDetected = true;
        setSoundtrackHighlightDetected(true);
      }).catch(() => undefined);
    }
  }, [storyContextId]);

  const toggleSoundtrack = () => {
    if (soundtrackLoading) return;
    const globalPlayer = playerRef.current;
    const hasWrappedTrack = Boolean(
      globalPlayer.contextId?.startsWith(`wrapped:${periodKey}:`) && globalPlayer.current,
    );
    if (!hasWrappedTrack) {
      if (soundtrackSlideTrack) startWrappedPreview(soundtrackSlideTrack);
      return;
    }
    if (globalPlayer.playbackError) {
      void globalPlayer.retryCurrent();
      return;
    }
    globalPlayer.toggle();
  };

  const suppressNextClick = () => {
    suppressClickRef.current = true;
    if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, 450);
  };

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
    suppressClickTimerRef.current = null;
    event.preventDefault();
    event.stopPropagation();
  };

  const startPress = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (event.target instanceof Element) {
      const target = event.target;
      if (target.closest("[data-wrapped-overlay]")) return;
      if (target.closest("[data-wrapped-control]") && !target.closest("[data-wrapped-playlist-swipe-area]")) return;
    }
    if (pressRef.current) return;
    pressRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };

  const movePress = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    if (Math.abs(deltaX) > 14 || Math.abs(deltaY) > 14) press.moved = true;
    // El sobre se rasga siguiendo el dedo hacia la derecha, como en el video.
    if (!rankingOpen && active.id === "artist-intro" && Math.abs(deltaX) > Math.abs(deltaY)) {
      storyContentRef.current?.style.setProperty("--wrapped-tear", String(Math.max(0, Math.min(1, deltaX / 180))));
      return;
    }
    // La lámina sigue al dedo (con resistencia).
    if (!rankingOpen && Math.abs(deltaY) > Math.abs(deltaX)) {
      storyContentRef.current?.style.setProperty("--wrapped-drag-y", `${Math.max(-140, Math.min(140, deltaY)) * 0.45}px`);
    }
  };
  const resetDragFollow = () => {
    storyContentRef.current?.style.setProperty("--wrapped-drag-y", "0px");
    storyContentRef.current?.style.setProperty("--wrapped-tear", "0");
  };

  const finishPress = (pointer: { pointerId: number; clientX: number; clientY: number }, cancelled = false) => {
    const press = pressRef.current;
    if (!press || press.pointerId !== pointer.pointerId) return;
    pressRef.current = null;
    resetDragFollow();
    if (cancelled || rankingOpen) return;
    const deltaX = pointer.clientX - press.x;
    const deltaY = pointer.clientY - press.y;
    const moved = press.moved || Math.abs(deltaX) > 14 || Math.abs(deltaY) > 14;
    if (!moved) return;
    const horizontalSwipe = Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15;
    const horizontalPlaylistSwipe = active.id === "playlists" && horizontalSwipe;
    if (horizontalPlaylistSwipe) {
      suppressNextClick();
      const playlistCount = Math.min(5, stats.rankings.playlists.length);
      setPlaylistPickerIndex((current) => Math.max(-1, Math.min(playlistCount - 1, current + (deltaX < 0 ? 1 : -1))));
      return;
    }
    if (horizontalSwipe && active.id === "artist-intro" && deltaX > 0) {
      suppressNextClick();
      // La tira sigue despegada desde donde la dejó el dedo y sale volando.
      storyContentRef.current?.style.setProperty("--wrapped-tear", "1");
      navigateSlide(1, "x");
      return;
    }
    if (horizontalSwipe) return;
    if (Math.abs(deltaY) > 48) {
      suppressNextClick();
      // Match the requested story navigation: up advances; down returns.
      navigateSlide(deltaY < 0 ? 1 : -1, "y");
    }
  };

  const handleZoneTap = (direction: "next" | "back") => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
      return;
    }
    if (rankingOpen) return;
    // Como en la historia original: tocar durante el revelado lo completa.
    if (direction === "next" && !revealDone) {
      finishReveal();
      return;
    }
    if (direction === "next") next();
    else back();
  };

  const shareActiveSlide = async () => {
    if (!active || sharing) return;
    setSharing(true);
    try {
      const shareSlideId = active.id === "artists" && visibleArtistRank > 0
        ? `artist-card-${visibleArtistRank}`
        : active.id;
      const blob = await createWrappedStoryShareImage(stats, shareSlideId, genreRanking.genres, genreRanking.genreCount, (artist) => (artist.id ? artistProfiles[artist.id]?.image : null) ?? artist.image);
      const result = await sharePngImage(blob, {
        fileName: `onda-wrapped-${periodKey}-${shareSlideId}.png`,
        title: `ONDA Wrapped · ${periodLabel}`,
        text: `Mi Wrapped de ${periodLabel} · ${annual ? "año" : "mes"} en música.`,
      });
      if (result === "shared") toast("Lámina del Wrapped compartida como imagen.");
      else if (result === "downloaded") toast("Lámina del Wrapped descargada como PNG.");
    } catch (error) {
      toast((error as Error).message || "No se pudo compartir esta lámina del Wrapped.");
    } finally {
      setSharing(false);
    }
  };

  const loadPlaylistTracks = async (playlistId: string): Promise<Track[]> => {
    const cached = playlistTrackCacheRef.current.get(playlistId);
    if (cached) return cached;
    const local = getLocalPlaylistById(playlistId);
    if (local) {
      playlistTrackCacheRef.current.set(playlistId, local.tracks);
      return local.tracks;
    }
    const currentItems = `playlists/${playlistId}/items?market=from_token&additional_types=track`;
    let entries: WrappedPlaylistTrackEntry[];
    try {
      entries = await spAllFast<WrappedPlaylistTrackEntry>(currentItems, 10_000);
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error;
      entries = await spAllFast<WrappedPlaylistTrackEntry>(`playlists/${playlistId}/tracks?market=from_token`, 10_000);
    }
    const tracks = entries.flatMap((entry) => {
      const track = entry.item ?? entry.track;
      return track?.name && (track.type ?? "track") === "track" ? [toTrack(track)] : [];
    });
    playlistTrackCacheRef.current.set(playlistId, tracks);
    return tracks;
  };

  const playRankedPlaylist = async (playlist: WrappedRankedPlaylist) => {
    setLoadingPlaylistId(playlist.id);
    try {
      const tracks = await loadPlaylistTracks(playlist.id);
      if (tracks.length === 0) {
        toast(`«${playlist.name}» no tiene canciones reproducibles ahora.`);
        return;
      }
      playWrappedTracks(tracks, 0, "ranking");
    } catch (error) {
      toast((error as Error).message || `No se pudo cargar la playlist «${playlist.name}».`);
    } finally {
      setLoadingPlaylistId(null);
    }
  };

  const toggleExpandedRank = (id: string) => {
    setExpandedRankId((current) => current === id ? null : id);
  };

  const rankingTabs = [
    { id: "playlists" as const, label: "Playlists", count: stats.rankings.playlists.length, icon: ListMusic },
    { id: "songs" as const, label: "Canciones", count: stats.rankings.songs.length, icon: Music2 },
    { id: "albums" as const, label: "Álbumes", count: stats.rankings.albums.length, icon: AudioLines },
    { id: "artists" as const, label: "Artistas", count: stats.rankings.artists.length, icon: Headphones },
  ];

  const renderRankingRows = (): ReactNode => {
    if (rankingTab === "playlists") {
      if (stats.rankings.playlists.length === 0) {
        return (
          <div className="rounded-3xl border border-white/10 bg-white/[0.045] p-6 text-center">
            <ListMusic className="mx-auto h-9 w-9 text-violet-100" />
            <p className="mt-3 text-base font-extrabold text-white">Aún no hay un TOP de playlists</p>
            <p className="mx-auto mt-2 max-w-[34ch] text-xs leading-relaxed text-white">El historial anterior no guardaba desde qué playlist se reprodujo cada canción. ONDA empezará a sumar este ranking cuando pueda identificar la lista de origen.</p>
          </div>
        );
      }
      return stats.rankings.playlists.map((item, index) => (
        <WrappedRankingRow
          key={item.id}
          index={index}
          title={item.name}
          subtitle="Playlist reproducida en ONDA"
          image={item.image}
          plays={item.plays}
          monthly={item.monthly}
          expanded={expandedRankId === `playlist:${item.id}`}
          onToggle={() => toggleExpandedRank(`playlist:${item.id}`)}
          onPlay={() => void playRankedPlaylist(item)}
          playLabel="Reproducir playlist"
          loading={loadingPlaylistId === item.id}
        />
      ));
    }
    if (rankingTab === "songs") {
      if (stats.rankings.songs.length === 0) return <p className="rounded-2xl bg-white/[0.05] p-5 text-center text-sm text-white">No hay canciones con reproducciones guardadas en este periodo.</p>;
      return stats.rankings.songs.map((item, index) => (
        <WrappedRankingRow
          key={item.id}
          index={index}
          title={item.track.title}
          subtitle={artistLine(item.track)}
          image={item.track.image}
          plays={item.plays}
          monthly={item.monthly}
          expanded={expandedRankId === `song:${item.id}`}
          onToggle={() => toggleExpandedRank(`song:${item.id}`)}
          onPlay={() => playWrappedTracks([item.track], 0, "ranking")}
          playLabel="Escuchar canción"
        />
      ));
    }
    if (rankingTab === "albums") {
      if (stats.rankings.albums.length === 0) return <p className="rounded-2xl bg-white/[0.05] p-5 text-center text-sm text-white">No hay álbumes identificables en las canciones de este periodo.</p>;
      return stats.rankings.albums.map((item, index) => (
        <WrappedRankingRow
          key={item.id}
          index={index}
          title={item.name}
          subtitle={item.artist}
          image={item.image}
          plays={item.plays}
          monthly={item.monthly}
          expanded={expandedRankId === `album:${item.id}`}
          onToggle={() => toggleExpandedRank(`album:${item.id}`)}
          onPlay={() => playWrappedTracks(item.tracks.map((track) => track.track), 0, "ranking")}
          playLabel="Reproducir álbum"
        />
      ));
    }
    if (stats.rankings.artists.length === 0) return <p className="rounded-2xl bg-white/[0.05] p-5 text-center text-sm text-white">No hay artistas identificables en las canciones de este periodo.</p>;
    return stats.rankings.artists.map((item, index) => (
      <WrappedRankingRow
        key={item.id}
        index={index}
        title={item.name}
        subtitle="Artista más escuchado"
        image={item.image}
        plays={item.plays}
        monthly={item.monthly}
        expanded={expandedRankId === `artist:${item.id}`}
        onToggle={() => toggleExpandedRank(`artist:${item.id}`)}
        onPlay={() => playWrappedTracks(item.tracks.map((track) => track.track), 0, "ranking")}
        playLabel="Escuchar sus tops"
      />
    ));
  };

  useEffect(() => {
    const target = soundtrackSlideTrack;
    if (!target) {
      soundtrackPreviewRef.current = null;
      return;
    }

    const globalPlayer = playerRef.current;
    if (
      globalPlayer.contextId === storyContextId
      && globalPlayer.current?.key === target.key
      && soundtrackPreviewRef.current?.trackKey === target.key
    ) return;

    // Keep the soundtrack tied to the current card instead of letting the queue
    // drift to an unrelated artist. Artist cards provide that artist's own top
    // track; synced lyrics can move the excerpt to a repeated chorus phrase.
    startWrappedPreview(target);
  }, [active?.id, soundtrackSlideTrack, storyContextId, startWrappedPreview]);

  useEffect(() => {
    const preview = soundtrackPreviewRef.current;
    const globalPlayer = playerRef.current;
    if (
      !preview
      || preview.seekApplied
      || globalPlayer.contextId !== storyContextId
      || globalPlayer.current?.key !== preview.trackKey
      || globalPlayer.buffering
    ) return;

    // The player APIs load asynchronously (especially Media3). Seek only after
    // the requested track is the active, prepared item so we don't seek the old
    // song or lose the position during queue replacement.
    preview.seekApplied = true;
    if (preview.startMs > 0) globalPlayer.seek(preview.startMs);
  }, [active?.id, soundtrackSlideTrack, player.contextId, player.current?.key, player.paused, player.buffering, storyContextId]);

  useEffect(() => {
    const preview = soundtrackPreviewRef.current;
    const currentPlayer = playerRef.current;
    if (
      !preview
      || !preview.seekApplied
      || preview.endMs <= preview.startMs
      || currentPlayer.contextId !== storyContextId
      || currentPlayer.current?.key !== preview.trackKey
      || currentPlayer.paused
    ) return;

    let timeout: number | null = null;
    let cancelled = false;
    const isCurrentPreview = () => {
      const globalPlayer = playerRef.current;
      return !cancelled
        && soundtrackPreviewRef.current === preview
        && globalPlayer.contextId === storyContextId
        && globalPlayer.current?.key === preview.trackKey;
    };
    const schedule = (callback: () => void, delayMs: number) => {
      timeout = window.setTimeout(callback, Math.max(0, delayMs));
    };
    let fadeInProgress = false;
    const fade = (fadeIn: boolean, onComplete: () => void) => {
      if (fadeInProgress) return;
      fadeInProgress = true;
      const steps = Math.ceil(WRAPPED_PREVIEW_FADE_MS / WRAPPED_PREVIEW_FADE_STEP_MS);
      const stepMs = WRAPPED_PREVIEW_FADE_MS / steps;
      let step = 0;
      const tick = () => {
        if (!isCurrentPreview()) {
          fadeInProgress = false;
          return;
        }
        const globalPlayer = playerRef.current;
        if (globalPlayer.paused) {
          fadeInProgress = false;
          return;
        }
        if (globalPlayer.buffering) {
          schedule(tick, 100);
          return;
        }

        step += 1;
        const progress = wrappedFadeProgress(step, steps);
        globalPlayer.setTransientGain(fadeIn ? progress : 1 - progress);
        if (step >= steps) {
          fadeInProgress = false;
          onComplete();
        } else schedule(tick, stepMs);
      };
      schedule(tick, stepMs);
    };

    const restartAtPreviewStart = () => {
      if (!isCurrentPreview() || playerRef.current.paused) return;
      playerRef.current.setTransientGain(0);
      if (preview.pendingRange) {
        preview.startMs = preview.pendingRange.startMs;
        preview.endMs = preview.pendingRange.endMs;
        preview.pendingRange = null;
      }
      preview.applyPendingImmediately = false;
      playerRef.current.seek(preview.startMs);
      const fadeInWhenReady = () => {
        if (!isCurrentPreview() || playerRef.current.paused) return;
        if (playerRef.current.buffering) {
          schedule(fadeInWhenReady, 100);
          return;
        }
        fade(true, checkExcerptPosition);
      };
      schedule(fadeInWhenReady, 50);
    };

    const checkExcerptPosition = () => {
      if (!isCurrentPreview()) return;
      const globalPlayer = playerRef.current;
      if (globalPlayer.paused) return;
      if (globalPlayer.buffering) {
        schedule(checkExcerptPosition, 100);
        return;
      }

      if (preview.pendingRange && preview.applyPendingImmediately) {
        fade(false, restartAtPreviewStart);
        return;
      }
      const remainingMs = preview.endMs - globalPlayer.getPositionMs();
      if (remainingMs <= WRAPPED_PREVIEW_FADE_WINDOW_MS) {
        fade(false, restartAtPreviewStart);
        return;
      }

      // Check close to the fade window without polling at high frequency for
      // the full 30-second sample.
      schedule(checkExcerptPosition, Math.min(250, Math.max(50, remainingMs - WRAPPED_PREVIEW_FADE_WINDOW_MS)));
    };

    preview.onHighlightReady = () => {
      if (!isCurrentPreview() || fadeInProgress || !preview.pendingRange || !preview.applyPendingImmediately) return;
      if (timeout !== null) window.clearTimeout(timeout);
      timeout = null;
      checkExcerptPosition();
    };

    checkExcerptPosition();
    return () => {
      cancelled = true;
      preview.onHighlightReady = null;
      if (timeout !== null) window.clearTimeout(timeout);
      // A slide change, manual pause, or closing Wrapped must never leave the
      // user's global playback attenuated.
      playerRef.current.setTransientGain(1);
    };
  }, [active?.id, soundtrackSlideTrack, player.contextId, player.current?.key, player.paused, storyContextId]);

  useEffect(() => () => {
    if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
    if (artistDeckClickTimerRef.current !== null) window.clearTimeout(artistDeckClickTimerRef.current);
    // Deliberately do not pause the global player when this view unmounts.
  }, []);

  return createPortal(
    <div
      data-wrapped-kind={annual ? "annual" : "monthly"}
      data-wrapped-slide={active.id}
      data-wrapped-palette={active.tone}
      data-wrapped-scene={active.scene}
      data-wrapped-revealed={revealDone ? "true" : "false"}
      className={`wrapped-story-root fixed inset-0 z-[150] overflow-hidden overscroll-none text-white select-none ${annual ? "wrapped-story-root--annual" : "wrapped-story-root--monthly"} ${rankingOpen ? "touch-auto" : "touch-none"}`}
      role="dialog"
      aria-modal="true"
      aria-label={annual ? `Wrapped anual de ${stats.yearLabel}` : `Wrapped de ${stats.monthLabel}`}
      onPointerDownCapture={startPress}
      onPointerMoveCapture={movePress}
      onPointerUpCapture={(event) => finishPress(event)}
      onPointerCancelCapture={(event) => finishPress(event, true)}
      onClickCapture={handleClickCapture}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div aria-hidden="true" className="wrapped-scene-background absolute inset-0 z-0" />
      <WrappedScene key={`scene-${active.id}`} scene={active.scene} seed={active.id} photo={active.photo} playing={soundtrackPlaying} />
      <div aria-hidden="true" className="wrapped-story-grain pointer-events-none absolute inset-0 z-[4]" />
      <div className="absolute inset-x-3 top-[max(env(safe-area-inset-top),0.75rem)] z-40 flex items-center gap-2 sm:inset-x-5">
        <button
          type="button"
          data-wrapped-control="true"
          aria-label="Cerrar Wrapped"
          onClick={closeStory}
          className="wrapped-header-icon grid h-12 w-12 shrink-0 place-items-center rounded-full text-white"
        >
          <ArrowLeft className="h-7 w-7" />
        </button>
        <div data-wrapped-header="true" className="wrapped-track-pill flex min-w-0 flex-1 items-center gap-2 rounded-full px-4 py-3 backdrop-blur-xl">
          <AudioLines className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-xs leading-tight">
            <strong className="font-extrabold">{soundtrackTrack?.title ?? "ONDA Wrapped"}</strong>
            {soundtrackTrack && <span className="font-medium"> · {artistLine(soundtrackTrack)}</span>}
            {soundtrackPreviewSeconds > 0 && <span className="ml-1 text-[9px] font-bold uppercase tracking-wide text-lime-100">· {soundtrackHighlightDetected ? "Coro probable en bucle" : "Muestra en bucle"} · {soundtrackPreviewSeconds} s</span>}
            {!soundtrackTrack && <span className="font-medium"> · {periodLabel}</span>}
          </span>
        </div>
        <button
          type="button"
          data-wrapped-control="true"
          aria-label={soundtrackPlaying ? "Pausar música del Wrapped" : "Reproducir música del Wrapped"}
          disabled={soundtrackLoading || !canToggleSoundtrack}
          onClick={toggleSoundtrack}
          className="wrapped-header-icon grid h-12 w-12 shrink-0 place-items-center rounded-full text-white disabled:opacity-50"
        >
          {soundtrackLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : soundtrackPlaying ? <Volume2 className="h-7 w-7" /> : <VolumeX className="h-7 w-7" />}
        </button>
      </div>

      {(soundtrackError || audioNeedsGesture) && (
        <div role="status" className="absolute inset-x-4 top-[calc(env(safe-area-inset-top)+4.4rem)] z-40 mx-auto max-w-md rounded-2xl border border-white/10 bg-black/65 px-4 py-2 text-center text-[10px] text-white backdrop-blur-xl">
          {soundtrackError ?? "Toca ▶ para activar la música del Wrapped."}
        </div>
      )}

      <button
        type="button"
        aria-label="Lámina anterior"
        onClick={() => handleZoneTap("back")}
        className="absolute inset-y-0 left-0 z-10 w-1/3 cursor-default"
      />
      <button
        type="button"
        aria-label="Siguiente lámina"
        onClick={() => handleZoneTap("next")}
        className="absolute inset-y-0 right-0 z-10 w-2/3 cursor-default"
      />

      {receiptTarget && (
        <button
          type="button"
          data-wrapped-control="true"
          aria-label={`Ver recibo de escucha de ${receiptTarget.title}`}
          onClick={() => setReceipt(receiptTarget.build())}
          className="wrapped-receipt-button absolute bottom-[calc(max(env(safe-area-inset-bottom),1rem)+5.25rem)] right-4 z-40"
        >
          <Receipt className="h-4 w-4" /> Recibo
        </button>
      )}
      {receipt && <WrappedReceiptSheet receipt={receipt} periodLabel={periodLabel} onClose={() => setReceipt(null)} />}
      <div
        key={`story-content-${active.id}`}
        ref={storyContentRef}
        data-wrapped-story-content="true"
        data-transition-axis={slideMotion.axis}
        data-transition-direction={slideMotion.direction > 0 ? "forward" : "back"}
        className="wrapped-story-content pointer-events-none relative z-20 flex h-full w-full items-center justify-center px-5 pb-28 pt-28 sm:px-7 sm:pt-24"
      >
        {active.render(activePhase)}
      </div>

      {exiting && exitingSlide && (
        <WrappedStillContext.Provider value={true}>
          <div
            key={`story-exit-${exitingSlide.seq}`}
            aria-hidden="true"
            inert
            data-transition-axis={exitingSlide.axis}
            data-transition-direction={exitingSlide.direction > 0 ? "forward" : "back"}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              setExitingSlide((current) => current?.seq === exitingSlide.seq ? null : current);
            }}
            className="wrapped-story-exit pointer-events-none absolute inset-0 z-[19] flex h-full w-full items-center justify-center px-5 pb-28 pt-28 sm:px-7 sm:pt-24"
          >
            {exiting.render((exiting.phases?.length ?? 1) - 1)}
          </div>
        </WrappedStillContext.Provider>
      )}

      {!revealDone && (
        <div aria-hidden="true" className="w26-progress pointer-events-none absolute z-40">
          <span key={`progress-${active.id}`} style={{ "--w26-reveal": `${revealMs}ms` } as CSSProperties} />
        </div>
      )}
      <div data-revealed={revealDone ? "true" : "false"} className="wrapped-story-footer absolute inset-x-3 bottom-[max(env(safe-area-inset-bottom),0.75rem)] z-40 grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2 sm:inset-x-5 sm:gap-3">
        <button
          type="button"
          data-wrapped-control="true"
          onClick={slide >= last ? closeStory : next}
          className="wrapped-next-action"
        >
          <span className="wrapped-next-action__label">{slide >= last ? "Cerrar" : "Siguiente"}</span>
          <span className="wrapped-next-action__circle">{slide >= last ? <X className="h-6 w-6" /> : <ArrowDown className="h-7 w-7" />}</span>
        </button>
        <button
          type="button"
          data-wrapped-control="true"
          aria-label="Compartir esta lámina del Wrapped como imagen"
          title="Compartir lámina como PNG"
          disabled={sharing}
          onClick={() => void shareActiveSlide()}
          className="wrapped-share-button inline-flex min-w-0 items-center justify-center gap-2 rounded-full px-3 py-4 text-xs font-extrabold shadow-lg transition-transform active:scale-[0.98] disabled:opacity-55 sm:px-5 sm:text-sm"
        >
          {sharing ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Share2 className="h-4 w-4 shrink-0" />}
          <span className="truncate">Compartir esta historia</span>
        </button>
        <button
          type="button"
          data-wrapped-control="true"
          aria-label={`Abrir TOP ${slideRankingCount} de ${periodLabel}`}
          onClick={openRanking}
          className="wrapped-top20-button grid h-12 min-w-12 place-items-center rounded-full px-2 text-center text-[9px] font-black uppercase tracking-wide shadow-lg transition-transform active:scale-95"
        >
          TOP<br /><span>{slideRankingCount}</span>
        </button>
      </div>

      {rankingOpen && (
        <div
          data-wrapped-overlay="true"
          role="dialog"
          aria-modal="true"
          aria-label={`Rankings TOP 20 · ${periodLabel}`}
          className="absolute inset-0 z-[60] overflow-x-hidden overflow-y-auto overscroll-contain bg-[#07070a] text-white"
          style={{ backgroundImage: "radial-gradient(ellipse at 0% 0%, rgba(124,58,237,.22), transparent 42%), radial-gradient(ellipse at 100% 100%, rgba(132,204,22,.13), transparent 40%)" }}
        >
          <div className="mx-auto min-h-full w-full max-w-2xl pb-[max(env(safe-area-inset-bottom),1rem)]">
            <div className="sticky top-0 z-20 bg-[#08080b]/95 backdrop-blur-2xl">
              <header className="flex items-center gap-3 border-b border-white/10 px-4 pb-3 pt-[max(env(safe-area-inset-top),1rem)]">
                <button type="button" data-wrapped-control="true" aria-label="Cerrar TOP 20" onClick={() => setRankingOpen(false)} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.08] text-white">
                  <X className="h-5 w-5" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-[9px] font-extrabold uppercase tracking-[0.24em] text-lime-200">ONDA · RANKING</p>
                  <h2 className="truncate text-xl font-black">TOP 20 <span className="font-semibold text-white">· {periodLabel}</span></h2>
                  {rankingRangeLabel && <p className="wrapped-ranking-range">{rankingRangeLabel}</p>}
                </div>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-[9px] font-bold uppercase tracking-wide text-white">{annual ? "Año" : "Mes"}</span>
              </header>

              <nav role="tablist" aria-label="Categorías TOP 20" className="wrapped-ranking-tabs grid grid-cols-2 gap-2 border-b border-white/10 px-4 py-3 sm:grid-cols-4">
                {rankingTabs.map(({ id, label, count, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={rankingTab === id}
                    data-wrapped-control="true"
                    onClick={() => { setRankingTab(id); setExpandedRankId(null); }}
                    className={`inline-flex w-full min-w-0 items-center justify-center gap-1.5 rounded-full border px-2 py-2 text-[11px] font-extrabold transition-colors ${rankingTab === id ? annual ? "border-amber-200 bg-amber-200 text-black" : "border-lime-200 bg-lime-200 text-black" : "border-white/10 bg-white/[0.04] text-white"}`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                    <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${rankingTab === id ? "bg-black/10" : "bg-white/10"}`}>{count}</span>
                  </button>
                ))}
              </nav>
            </div>

            <main className="min-w-0 px-4 pb-8 pt-2">
              <div className="mb-4 flex items-end justify-between gap-3">
                <div>
                  <h3 className="text-2xl font-black">{rankingTabs.find((tab) => tab.id === rankingTab)?.label}</h3>
                  <p className="mt-1 text-[10px] text-white">Reproducciones guardadas · toca una fila para ver los meses</p>
                </div>
                <span className="rounded-2xl bg-white/[0.06] px-3 py-2 text-right text-[9px] font-bold uppercase leading-relaxed tracking-wide text-white">TOP<br />20</span>
              </div>

              {rankingTab === "playlists" && (!stats.rankings.playlistStatsComplete || !stats.rankings.playlistCountsUseAllSources) && (
                <aside className="mb-3 rounded-2xl border border-amber-100/10 bg-amber-100/[0.06] p-3 text-[10px] leading-relaxed text-white">
                  {!stats.rankings.playlistCountsUseAllSources
                    ? "Los conteos de playlist no se separan por fuente; aquí se muestran todas las fuentes."
                    : "Los archivos anteriores no guardaban la playlist de origen. El ranking muestra solo los contextos que ONDA pudo identificar."}
                </aside>
              )}

              <div className="min-w-0 space-y-2.5">{renderRankingRows()}</div>
            </main>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
