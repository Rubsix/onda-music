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
import { ArrowDown, ArrowLeft, AudioLines, BookOpen, Clock3, PartyPopper, Globe2, HeartHandshake, Receipt, ChevronDown, ChevronLeft, ChevronRight, Flame, Hand, Headphones, Loader2, ListMusic, Music2, Play, Share2, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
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
  musicalAge, timeMachine as buildTimeMachine, wrappedPeriod, yearAsBook, type ListeningReceipt, type MusicAge,
} from "@/lib/wrapped-2026";
import { sharePngImage } from "@/lib/share-image";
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

/** Láminas de texto con el fondo de «ondas» luminosas (el resto usa las curvas de nivel). */
const WRAPPED_WAVE_SLIDES = new Set(["intro", "minutes", "music-age", "genre-intro", "artist-count", "month-activity", "best-month", "music-self", "outro"]);

function wrappedPaletteForSlide(slideId: string, annual: boolean): "coral" | "lime" | "violet" | "cyan" {
  if (slideId.startsWith("top-album-")) return "violet";
  if (slideId.startsWith("top-track-")) return "cyan";
  if (slideId === "playlists" || slideId === "playlist-count" || slideId.startsWith("top-playlist-")) return "lime";
  switch (slideId) {
    case "intro": return annual ? "violet" : "coral";
    case "minutes":
    case "best-day":
    case "outro": return "lime";
    case "year-activity":
    case "year-sources":
    case "month-activity":
    case "artist-intro":
    case "artist-count":
    case "top-artist":
    case "artists":
    case "top-album":
    case "albums": return "violet";
    case "year-archive-note":
    case "time-machine": return "cyan";
    case "intro-track":
    case "year-book": return "lime";
    case "sound-status": return "coral";
    case "listening-place": return "violet";
    case "music-age": return "violet";
    case "music-self": return "cyan";
    default: return "coral";
  }
}

type WrappedArtworkLayout = "mosaic" | "deck";

function WrappedArtworkStack({
  items,
  layout = "mosaic",
}: {
  items: { id: string; image: string | null }[];
  layout?: WrappedArtworkLayout;
}) {
  if (items.length === 0) return null;
  return (
    <div aria-hidden="true" className={`wrapped-art-stack wrapped-art-stack--${layout}`}>
      {items.slice(0, 5).map((item, index) => (
        <div key={item.id} data-slot={index} className="wrapped-art-stack__tile">
          <Cover src={item.image} alt="" className="h-full w-full" rounded="rounded-none" />
        </div>
      ))}
    </div>
  );
}

function WrappedPlaylistPagination({
  items,
  selectedIndex,
  onSelect,
  label,
}: {
  items: WrappedRankedPlaylist[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  label: string;
}) {
  if (items.length <= 1) return null;
  const previous = selectedIndex - 1;
  const next = selectedIndex + 1;
  return (
    <div role="group" aria-label={label} className="wrapped-playlist-pagination pointer-events-auto">
      <button
        type="button"
        data-wrapped-control="true"
        aria-label={previous >= 0 ? `Playlist anterior: ${items[previous].name}` : "Playlist anterior"}
        disabled={previous < 0}
        onClick={() => { if (previous >= 0) onSelect(previous); }}
        className="wrapped-playlist-pagination__step"
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      <div role="group" aria-label="Seleccionar posición del TOP" className="wrapped-playlist-pagination__dots">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            data-wrapped-control="true"
            aria-label={`Seleccionar playlist TOP ${index + 1}: ${item.name}`}
            aria-pressed={index === selectedIndex}
            onClick={() => onSelect(index)}
            className={`wrapped-playlist-pagination__dot ${index === selectedIndex ? "is-active" : ""}`}
          >
            <span className="sr-only">TOP {index + 1}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        data-wrapped-control="true"
        aria-label={next < items.length ? `Playlist siguiente: ${items[next].name}` : "Playlist siguiente"}
        disabled={next >= items.length}
        onClick={() => { if (next < items.length) onSelect(next); }}
        className="wrapped-playlist-pagination__step"
      >
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );
}

function WrappedPlaylistSelector({
  items,
  selectedIndex,
  onSelect,
  onOpen,
}: {
  items: WrappedRankedPlaylist[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onOpen: (index: number) => void;
}) {
  const playlist = items[selectedIndex];
  if (!playlist) return null;
  const rank = selectedIndex + 1;
  return (
    <div data-testid="wrapped-playlist-overview" data-playlist-rank={rank} className="wrapped-playlist-picker">
      <p className="wrapped-slide-kicker">TUS TOP PLAYLISTS</p>
      <p className="wrapped-playlist-picker__hint">Explora una portada a la vez</p>
      <button
        key={playlist.id}
        type="button"
        data-wrapped-control="true"
        data-wrapped-playlist-swipe-area="true"
        aria-label={`Abrir detalle de playlist TOP ${rank}: ${playlist.name}`}
        onClick={() => onOpen(selectedIndex)}
        className="wrapped-playlist-picker__cover pointer-events-auto"
      >
        <Cover src={playlist.image} alt="" className="wrapped-playlist-picker__image h-full w-full" rounded="rounded-[1.65rem]" />
        <span className="wrapped-playlist-picker__rank">TOP {rank}</span>
        <span className="wrapped-playlist-picker__open" aria-hidden="true"><ChevronRight /></span>
      </button>
      <div className="wrapped-playlist-picker__copy">
        <h2 className="wrapped-playlist-picker__title">{playlist.name}</h2>
        <p className="wrapped-playlist-picker__plays">{playlist.plays.toLocaleString("es-CO")} reproducciones</p>
      </div>
      <WrappedPlaylistPagination
        items={items}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
        label="Cambiar playlist destacada"
      />
      <p className="wrapped-playlist-picker__hint wrapped-playlist-picker__hint--footer">Toca la portada para ver su detalle</p>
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
        details: ["Desliza para abrir", "Tarjetas n.º 1–5"],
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

function createWrappedStoryShareImage(
  stats: WrappedPresentationStats,
  slideId: string,
  genres: readonly WrappedGenreCount[] = [],
  genreCount = genres.length,
): Promise<Blob> {
  const content = wrappedStoryCardContent(stats, slideId, genres, genreCount);
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext("2d");
  if (!context) return Promise.reject(new Error("No se pudo crear la tarjeta del Wrapped."));

  const annual = "year" in stats;
  const background = context.createLinearGradient(0, 0, 1080, 1350);
  background.addColorStop(0, "#171719");
  background.addColorStop(0.5, "#080809");
  background.addColorStop(1, "#151518");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const [x, y, radius, color] of [
    [950, 155, 340, content.accent],
    [55, 1180, 330, "#7c66ff"],
    [1010, 990, 220, "#ff6988"],
  ] as const) {
    const glow = context.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, `${color}50`);
    glow.addColorStop(1, `${color}00`);
    context.fillStyle = glow;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  context.save();
  context.globalAlpha = 0.38;
  context.translate(540, 675);
  context.rotate(-0.34);
  const ribbon = context.createLinearGradient(-540, 0, 540, 0);
  ribbon.addColorStop(0, "#67f5f1");
  ribbon.addColorStop(0.3, "#6c79ff");
  ribbon.addColorStop(0.62, "#ff668f");
  ribbon.addColorStop(0.82, "#9bf05b");
  ribbon.addColorStop(1, "#67f5f1");
  context.fillStyle = ribbon;
  context.fillRect(-720, -50, 1440, 100);
  context.restore();

  context.fillStyle = content.accent;
  context.font = "800 28px system-ui, sans-serif";
  context.textAlign = "left";
  context.fillText("ONDA  ·  WRAPPED", 76, 96);
  context.fillStyle = "rgba(255,255,255,0.7)";
  context.font = "700 23px system-ui, sans-serif";
  context.fillText(content.label.toLocaleUpperCase("es-CO"), 78, 145, 920);

  context.fillStyle = "#ffffff";
  const headlineSize = content.headline.length > 26 ? 61 : content.headline.length > 16 ? 76 : 98;
  context.font = `900 ${headlineSize}px system-ui, sans-serif`;
  const headlineLines = wrapCanvasText(context, content.headline, 920, 3);
  let y = 330;
  headlineLines.forEach((line) => {
    context.fillText(line, 78, y, 920);
    y += headlineSize + 14;
  });

  context.fillStyle = "rgba(255,255,255,0.72)";
  context.font = "650 30px system-ui, sans-serif";
  const subtitleLines = wrapCanvasText(context, content.subtitle, 900, 2);
  subtitleLines.forEach((line) => {
    context.fillText(line, 82, y + 10, 900);
    y += 40;
  });

  const panelY = Math.max(610, y + 85);
  context.fillStyle = "rgba(255,255,255,0.08)";
  context.fillRect(76, panelY, 928, 440);
  const rows = content.details.slice(0, 5);
  const rowHeight = rows.length > 0 ? Math.min(82, 400 / rows.length) : 82;
  rows.forEach((detail, index) => {
    const rowY = panelY + 24 + index * rowHeight;
    context.fillStyle = "rgba(255,255,255,0.08)";
    context.fillRect(98, rowY, 884, rowHeight - 8);
    context.fillStyle = content.accent;
    context.font = "800 24px system-ui, sans-serif";
    context.fillText(String(index + 1).padStart(2, "0"), 120, rowY + 39);
    context.fillStyle = "#ffffff";
    context.font = "650 27px system-ui, sans-serif";
    const lines = wrapCanvasText(context, detail, 770, 2);
    lines.forEach((line, lineIndex) => context.fillText(line, 175, rowY + 34 + lineIndex * 30, 770));
  });

  context.fillStyle = "rgba(255,255,255,0.45)";
  context.font = "600 22px system-ui, sans-serif";
  context.fillText(annual ? "12 MESES · UNA SOLA HISTORIA · HECHO CON ONDA" : "Hecho con ONDA  ·  Tus escuchas, tu historia", 78, 1280, 900);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo exportar la tarjeta del Wrapped.")), "image/png");
  });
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

function WrappedAnnualMonthArc({
  stats,
  compact = false,
}: {
  stats: AnnualWrappedStats;
  compact?: boolean;
}) {
  const maxPlays = Math.max(1, ...stats.monthBreakdown.map((month) => month.plays));
  return (
    <div
      role="group"
      aria-label={`Actividad musical de enero a diciembre de ${stats.yearLabel}`}
      className={`wrapped-annual-month-arc ${compact ? "wrapped-annual-month-arc--compact" : ""}`}
    >
      {stats.monthBreakdown.map((month, index) => {
        const isPeak = month.month === stats.bestMonth?.month;
        const height = month.plays === 0 ? 7 : 18 + Math.round((month.plays / maxPlays) * 82);
        return (
          <div
            key={month.month}
            data-wrapped-month={month.month}
            data-empty={month.plays === 0 ? "true" : undefined}
            data-peak={isPeak ? "true" : undefined}
            title={`${month.monthLabel}: ${month.plays.toLocaleString("es-CO")} reproducciones`}
            aria-label={`${month.monthLabel}: ${month.plays.toLocaleString("es-CO")} reproducciones${isPeak ? ", tu mes más musical" : ""}`}
            className="wrapped-annual-month-arc__item"
          >
            <span aria-hidden="true" className="wrapped-annual-month-arc__track">
              <span
                className="wrapped-annual-month-arc__bar"
                style={{ height: `${height}%`, animationDelay: `${index * 36}ms` }}
              />
            </span>
            <span aria-hidden="true" className="wrapped-annual-month-arc__label">
              {month.monthLabel.slice(0, 3).toLocaleUpperCase("es-CO")}
            </span>
          </div>
        );
      })}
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

/**
 * Fondo de la edición 2026: curvas de nivel concéntricas que se deforman despacio y
 * laten al ritmo mientras suena la música del Wrapped (como un mapa topográfico).
 */
function WrappedTopo({ playing, seed }: { playing: boolean; seed: string }) {
  const rings = useMemo(() => {
    let hash = 0;
    for (let index = 0; index < seed.length; index++) hash = (hash * 31 + seed.charCodeAt(index)) | 0;
    const wobble = (index: number, angle: number) => Math.sin(angle * 3 + index * 0.7 + (hash % 7)) * (6 + index * 1.4)
      + Math.cos(angle * 5 - index * 0.4 + (hash % 5)) * (3 + index * 0.6);
    return Array.from({ length: 14 }, (_, index) => {
      const radius = 26 + index * 22;
      const points = Array.from({ length: 48 }, (_, step) => {
        const angle = (step / 48) * Math.PI * 2;
        const r = radius + wobble(index, angle);
        return `${(300 + Math.cos(angle) * r).toFixed(1)},${(300 + Math.sin(angle) * r).toFixed(1)}`;
      });
      return `M${points.join("L")}Z`;
    });
  }, [seed]);
  return (
    <div aria-hidden="true" data-playing={playing ? "true" : "false"} className="wrapped-topo pointer-events-none absolute inset-0 z-[2]">
      <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" className="wrapped-topo__svg">
        <defs>
          <radialGradient id="wrapped-topo-stroke" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="var(--wrapped-topo-a)" />
            <stop offset="60%" stopColor="var(--wrapped-topo-b)" />
            <stop offset="100%" stopColor="var(--wrapped-topo-c)" />
          </radialGradient>
        </defs>
        {rings.map((path, index) => (
          <path key={index} d={path} className="wrapped-topo__ring" style={{ animationDelay: `${index * -0.09}s`, opacity: Math.max(0.12, 0.85 - index * 0.05) } as CSSProperties} />
        ))}
      </svg>
    </div>
  );
}

/**
 * «Ondas»: arcos concéntricos luminosos arriba y abajo de la pantalla, como en la
 * edición 2026. Laten más fuerte mientras suena la música del Wrapped.
 */
function WrappedWaves({ playing }: { playing: boolean }) {
  const arcs = [0, 1, 2, 3, 4, 5];
  return (
    <div aria-hidden="true" data-playing={playing ? "true" : "false"} className="wrapped-waves pointer-events-none absolute inset-0 z-[2]">
      {(["top", "bottom"] as const).map((side) => (
        <div key={side} className={`wrapped-waves__band wrapped-waves__band--${side}`}>
          {arcs.map((index) => <span key={index} style={{ "--wave-i": index } as CSSProperties} />)}
        </div>
      ))}
    </div>
  );
}

/** Arranque: anillo de carga → logo con ondas → «Prepárate, Nombre» → «Desliza hacia arriba». */
function WrappedPreroll({ name, plays, annual, onDone }: { name: string; plays: number; annual: boolean; onDone: () => void }) {
  const [phase, setPhase] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const pressY = useRef<number | null>(null);
  useEffect(() => {
    const timers = [
      window.setTimeout(() => setPhase((current) => Math.max(current, 1)), 750),
      window.setTimeout(() => setPhase((current) => Math.max(current, 2)), 2300),
      window.setTimeout(() => setPhase((current) => Math.max(current, 3)), 4300),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onDone, 480);
  };
  const advance = () => {
    if (phase < 3) setPhase(3);
    else leave();
  };
  return (
    <div
      data-wrapped-overlay="true"
      data-phase={phase}
      data-leaving={leaving ? "true" : "false"}
      role="button"
      tabIndex={0}
      aria-label="Empezar tu Wrapped"
      className="wrapped-preroll absolute inset-0 z-[35] grid place-items-center"
      onPointerDown={(event) => { pressY.current = event.clientY; }}
      onPointerUp={(event) => {
        const start = pressY.current;
        pressY.current = null;
        if (start !== null && start - event.clientY > 40) leave();
        else advance();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown" || event.key === "ArrowRight") {
          event.preventDefault();
          advance();
        }
      }}
    >
      <WrappedWaves playing={phase >= 1} />
      {phase === 0 && <span className="wrapped-preroll__ring" />}
      {phase === 1 && (
        <span className="wrapped-preroll__logo">
          <AudioLines aria-hidden="true" />
          <span>ONDA</span>
        </span>
      )}
      {phase === 2 && <p className="wrapped-preroll__hello">Prepárate{name ? `, ${name}` : ""}</p>}
      {phase === 3 && (
        <div className="wrapped-preroll__ready">
          <p className="wrapped-preroll__count"><WrappedCountUp value={plays} durationMs={1300} /></p>
          <p className="wrapped-preroll__caption">canciones sonaron en tu {annual ? "año" : "mes"}.<br />Te toca a ti.</p>
          <span className="wrapped-preroll__hint"><Hand aria-hidden="true" /> Desliza hacia arriba para descubrir más</span>
        </div>
      )}
    </div>
  );
}

/** Primero «Escuchaste mucho…» y luego la cifra que sube mientras cambian los elogios. */
const WRAPPED_PRAISE = ["Bien hecho", "Bravo", "Estupendo"];
function WrappedMinutesReveal({ minutes, annual, note, footnote }: { minutes: number; annual: boolean; note: string; footnote: string }) {
  const still = useContext(WrappedStillContext);
  const [animate] = useState(() => !still && minutes > 0 && wrappedMotionAllowed());
  const [phase, setPhase] = useState<"lead" | "count">(animate ? "lead" : "count");
  const [praise, setPraise] = useState(animate ? 0 : WRAPPED_PRAISE.length - 1);
  useEffect(() => {
    if (!animate) return;
    const timers = [
      window.setTimeout(() => setPhase("count"), 1800),
      window.setTimeout(() => setPraise(1), 1800 + 500),
      window.setTimeout(() => setPraise(2), 1800 + 1050),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [animate]);
  if (phase === "lead") {
    return (
      <div className="wrapped26-lead">
        <h2>Escuchaste mucho este {annual ? "año" : "mes"}</h2>
        <p>Llevamos la cuenta.</p>
      </div>
    );
  }
  return (
    <div className="wrapped-story-stat wrapped-story-stat--minutes">
      <p key={praise} className="wrapped26-praise">{WRAPPED_PRAISE[praise]}</p>
      <p className="wrapped-metric__value wrapped26-big-number"><WrappedCountUp value={minutes} durationMs={1500} /></p>
      <p className="wrapped-metric__label">{annual ? "minutos escuchados" : "minutos"}</p>
      <p className="wrapped-metric__note">{note}</p>
      <p className="wrapped-metric__footnote">{footnote}</p>
    </div>
  );
}

/** Edad musical: «¿edad nueva?» y luego la edad, según la época de lo que escuchas. */
function WrappedMusicAge({ age, eraLabel, annual }: { age: MusicAge; eraLabel: string; annual: boolean }) {
  const still = useContext(WrappedStillContext);
  const [animate] = useState(() => !still && wrappedMotionAllowed());
  const [phase, setPhase] = useState<"lead" | "age">(animate ? "lead" : "age");
  useEffect(() => {
    if (!animate) return;
    const timer = window.setTimeout(() => setPhase("age"), 1900);
    return () => window.clearTimeout(timer);
  }, [animate]);
  if (phase === "lead") {
    return (
      <div className="wrapped26-lead">
        <h2>{annual ? "Año nuevo" : "Mes nuevo"}, ¿edad nueva?</h2>
        <p>Vamos a averiguarlo.</p>
      </div>
    );
  }
  const young = age.age < 30;
  return (
    <div className="wrapped26-age">
      <p className="wrapped26-age__kicker">{young ? "Te ves un poco más joven" : "Tienes alma de clásico"}</p>
      <p className="wrapped26-big-number wrapped26-age__value"><WrappedCountUp value={age.age} durationMs={1300} /></p>
      <p className="wrapped26-age__label">es tu edad musical</p>
      <p className="wrapped26-age__note">
        {young ? "Más juvenil, como si te hubieras hecho un tratamiento. " : "Tus oídos tienen recorrido. "}
        Escuchaste sobre todo música de {eraLabel}.
      </p>
    </div>
  );
}

/** Boleto: primero el portal «Te reservamos un boleto…» y después el destino con pase de abordar. */
function WrappedTicketReveal({ city, country, why, gate }: { city: string; country: string; why: string; gate: string }) {
  const still = useContext(WrappedStillContext);
  const [animate] = useState(() => !still && wrappedMotionAllowed());
  const [phase, setPhase] = useState<"portal" | "seat" | "place">(animate ? "portal" : "place");
  useEffect(() => {
    if (!animate) return;
    const timers = [window.setTimeout(() => setPhase("seat"), 1500), window.setTimeout(() => setPhase("place"), 3300)];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [animate]);
  if (phase !== "place") {
    return (
      <div className="wrapped26-portal">
        <div className="wrapped26-portal__ring" aria-hidden="true" />
        <div className="wrapped26-portal__copy">
          <h2>Te reservamos un boleto de ida a tu lugar musical</h2>
          {phase === "seat" && <p>Te tocó el asiento del medio, perdón.</p>}
        </div>
      </div>
    );
  }
  const code = city.normalize("NFD").replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase() || "OND";
  return (
    <div className="wrapped26-card wrapped26-place">
      <p className="wrapped26-kicker"><Globe2 className="h-4 w-4" /> Tu lugar musical</p>
      <h2 className="wrapped26-title wrapped26-title--xl">{city}</h2>
      <p className="wrapped26-sub">{country}</p>
      <div className="wrapped26-pass" aria-label={`Pase de abordar a ${city}`}>
        <div className="wrapped26-pass__route">
          <span><small>DESDE</small><strong>ONDA</strong></span>
          <span className="wrapped26-pass__plane" aria-hidden="true">✈</span>
          <span><small>HACIA</small><strong>{code}</strong></span>
        </div>
        <div className="wrapped26-pass__grid">
          <span><small>PUERTA</small><strong>{gate}</strong></span>
          <span><small>ASIENTO</small><strong>17B</strong></span>
          <span><small>CLASE</small><strong>Ida</strong></span>
        </div>
        <div className="wrapped26-pass__barcode" aria-hidden="true" />
      </div>
      <p className="wrapped26-note">{why}</p>
    </div>
  );
}

/** «Tu yo musical»: la tarjeta resumen para compartir antes del cierre. */
function WrappedMusicSelf({ rows, image, periodLabel }: { rows: { label: string; value: string }[]; image: string | null; periodLabel: string }) {
  return (
    <div className="wrapped26-self">
      <p className="wrapped26-self__kicker">Tu yo musical</p>
      <div className="wrapped26-self__card">
        <div className="wrapped26-self__art">
          <Cover src={image} alt="" className="h-full w-full" rounded="rounded-full" />
        </div>
        <dl className="wrapped26-self__grid">
          {rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
        <p className="wrapped26-self__brand">ONDA · WRAPPED {periodLabel}</p>
      </div>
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
  const [playlistPickerIndex, setPlaylistPickerIndex] = useState(0);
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
  const albumCardPressRef = useRef<{ pointerId: number; x: number; y: number; moved: boolean } | null>(null);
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
  const book = useMemo(() => yearAsBook({
    periodKey,
    topArtist: stats.topArtists[0]?.name ?? null,
    topTrack: stats.topTracks[0]?.track.title ?? null,
    bestMonthLabel: annual ? stats.bestMonth?.monthLabel ?? null : null,
    topGenre: genreRanking.genres[0]?.name ?? null,
    status: relationship,
  }), [annual, genreRanking.genres, periodKey, relationship, stats]);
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
  const [prerollDone, setPrerollDone] = useState(() => !wrappedMotionAllowed());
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
  const visibleArtistCard = artistCards[artistCardIndex - 1] ?? null;
  const visibleArtistTrackQueue = artistTrackQueues[artistCardIndex - 1] ?? [];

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
    if (event.target instanceof Element && event.target.closest("[data-album-play]")) return;
    if (albumCardPressRef.current) return;
    albumCardPressRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    event.currentTarget.classList.add("wrapped-album-spotlight--dragging");
    if (typeof event.currentTarget.setPointerCapture === "function") {
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional in test/browser fallbacks. */ }
    }
  };

  const moveAlbumCardDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const press = albumCardPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    if (Math.abs(deltaX) > 12 || Math.abs(deltaY) > 12) press.moved = true;
    if (Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      const offset = Math.max(-150, Math.min(150, deltaX));
      event.currentTarget.style.setProperty("--wrapped-album-drag-x", `${offset}px`);
      event.currentTarget.style.setProperty("--wrapped-album-drag-angle", `${offset * 0.04}deg`);
      event.currentTarget.style.setProperty("--wrapped-album-drag-scale", `${1 - Math.min(0.025, Math.abs(offset) / 6000)}`);
    }
  };

  const finishAlbumCardDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const press = albumCardPressRef.current;
    if (!press || press.pointerId !== event.pointerId) return;
    albumCardPressRef.current = null;
    if (typeof event.currentTarget.releasePointerCapture === "function" && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* It may already have been released by the browser. */ }
    }
    event.currentTarget.classList.remove("wrapped-album-spotlight--dragging");
    event.currentTarget.style.setProperty("--wrapped-album-drag-x", "0px");
    event.currentTarget.style.setProperty("--wrapped-album-drag-angle", "0deg");
    event.currentTarget.style.setProperty("--wrapped-album-drag-scale", "1");
    if (cancelled) return;

    const deltaX = event.clientX - press.x;
    const deltaY = event.clientY - press.y;
    if (Math.abs(deltaX) > 48 && Math.abs(deltaX) > Math.abs(deltaY) * 1.15) {
      const direction = deltaX < 0 ? 1 : -1;
      const rank = Number(event.currentTarget.dataset.albumRank);
      const albumCount = Number(event.currentTarget.dataset.albumCount);
      const hasAdjacentAlbum = direction > 0 ? rank > 1 : rank < albumCount;
      if (hasAdjacentAlbum) {
        setSlideMotion({ axis: "x", direction });
        setSlide((current) => current + direction);
      }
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
    try {
      const playlistId = await createPlaylist(
        `ONDA Wrapped ${periodLabel} · TOP ${tracks.length}`,
        `Tus canciones más escuchadas en ${periodLabel}, guardadas desde ONDA Wrapped.`,
        tracks.find((track) => track.image)?.image ?? null,
      );
      wrappedPlaylistSavedRef.current = true;
      setSavedWrappedPlaylist(playlistId);
      await addTracksToPlaylist(playlistId, tracks);
      toast(`Tu TOP ${tracks.length} de Wrapped quedó guardado en «Mis playlists».`);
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

  /* Cada lámina: paleta dinámica + dato protagonista + canción de fondo. */
  const slides = useMemo(() => {
    const list: { id: string; song: Track | null; body: ReactNode }[] = [];
    list.push({
      id: "intro",
      song: topN(0),
      body: annual ? (
        <div data-testid="wrapped-annual-intro" className="wrapped-annual-intro w-full max-w-sm text-center">
          <div className="wrapped-annual-wordmark">
            <span className="wrapped-annual-wordmark__onda">ONDA</span>
            <span className="wrapped-annual-wordmark__rule" />
            <span className="wrapped-annual-wordmark__edition">WRAPPED · {stats.yearLabel}</span>
          </div>
          <div className="wrapped-annual-frame wrapped-yearbook-cover" aria-label={`Wrapped ${stats.yearLabel}: tu año musical`}>
            <div className="wrapped-yearbook-cover__header"><span>ONDA</span><span>EDICIÓN ANUAL</span></div>
            <div className="wrapped-yearbook-cover__year">{stats.yearLabel}</div>
            <div className="wrapped-yearbook-cover__title">TU AÑO<br />MUSICAL</div>
            <div className="wrapped-yearbook-cover__art">
              <WrappedArtworkStack items={stats.topTracks.map((item) => ({ id: item.track.key, image: item.track.image }))} />
            </div>
            <div className="wrapped-yearbook-cover__footer"><span>ENERO — DICIEMBRE</span><span>12 MOMENTOS</span></div>
          </div>
          <p className="wrapped-annual-hint">Desliza para abrir tu historia <span aria-hidden="true">↓</span></p>
          <div className="wrapped-annual-arc-card">
            <div className="wrapped-annual-arc-card__heading"><span>EL AÑO, MES A MES</span><span>12 CAPÍTULOS</span></div>
            <WrappedAnnualMonthArc stats={stats} compact />
          </div>
        </div>
      ) : (
        <div className="wrapped-monthly-intro flex flex-col items-center text-center">
          <WrappedArtworkStack items={stats.topTracks.map((item) => ({ id: item.track.key, image: item.track.image }))} />
          <p className="wrapped-slide-kicker">ONDA · WRAPPED</p>
          <h2 className="wrapped-slide-title">{sentenceCase(periodLabel)}</h2>
          <p className="wrapped-slide-subtitle">Así sonó tu mes. Desliza para abrirlo.</p>
        </div>
      ),
    });
    if (firstTrack) {
      list.push({
        id: "intro-track",
        song: firstTrack.track,
        body: (
          <div className="wrapped26-card wrapped26-intro-track">
            <p className="wrapped26-kicker">{annual ? `Tu primera canción de ${periodLabel}` : `Así empezó ${periodLabel}`}</p>
            <div className="wrapped26-intro-track__cover">
              <Cover src={firstTrack.track.image} alt="" className="h-full w-full" rounded="rounded-[1.6rem]" />
              <span className="wrapped26-intro-track__date">{formatReceiptDate(firstTrack.playedAt)}</span>
            </div>
            <h2 className="wrapped26-title">{firstTrack.track.title}</h2>
            <p className="wrapped26-sub">{artistLine(firstTrack.track)}</p>
            <p className="wrapped26-note">Con esta abriste el {annual ? "año" : "mes"}. Lo que vino después, ya lo sabes.</p>
          </div>
        ),
      });
    }
    list.push({
      id: "minutes",
      song: topN(1),
      body: (
        <WrappedMinutesReveal
          minutes={stats.totalMinutes}
          annual={annual}
          note={`${stats.totalPlays.toLocaleString("es-CO")} reproducciones · ${stats.uniqueTracks.toLocaleString("es-CO")} canciones distintas`}
          footnote="Tiempo estimado a partir de la duración de las canciones guardadas."
        />
      ),
    });
    if (musicAgeInfo) {
      list.push({
        id: "music-age",
        song: topN(2),
        body: <WrappedMusicAge age={musicAgeInfo} eraLabel={musicAgeInfo.eraLabel} annual={annual} />,
      });
    }
    if (annual) {
      list.push({
        id: "year-activity",
        song: topN(1),
        body: (
          <div className="wrapped-annual-activity w-full max-w-md">
            <p className="wrapped-slide-kicker">DOCE MESES · {stats.yearLabel}</p>
            <div className="wrapped-annual-activity__hero">
              <span className="wrapped-metric__value"><WrappedCountUp value={stats.activeDays} durationMs={900} /></span>
              <span className="wrapped-metric__label">días con música</span>
              <span className="wrapped-metric__note">Tu música estuvo ahí, día tras día.</span>
            </div>
            <div className="wrapped-annual-arc-card wrapped-annual-arc-card--large">
              <div className="wrapped-annual-arc-card__heading"><span>ASÍ SONÓ TU AÑO</span><span>{stats.activeMonths}/12 MESES</span></div>
              <WrappedAnnualMonthArc stats={stats} />
            </div>
            {stats.bestMonth && (
              <div className="wrapped-annual-peak-month">
                <span className="wrapped-annual-peak-month__seal"><Flame className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1"><span className="wrapped-annual-peak-month__label">TU MES MÁS MUSICAL</span><span className="wrapped-annual-peak-month__month">{sentenceCase(stats.bestMonth.monthLabel)}</span></span>
                <span className="wrapped-annual-peak-month__plays">{stats.bestMonth.plays.toLocaleString("es-CO")}×</span>
              </div>
            )}
          </div>
        ),
      });
      if (stats.bestMonth) {
        list.push({
          id: "best-month",
          song: topN(2),
          body: (
            <div className="wrapped-story-stat wrapped-story-stat--best-month">
              <p className="wrapped-slide-kicker">EL MES QUE MÁS SONÓ</p>
              <h2 className="wrapped-feature-title">{sentenceCase(stats.bestMonth.monthLabel)}</h2>
              <p className="wrapped-metric__value wrapped-metric__value--compact"><WrappedCountUp value={stats.bestMonth.plays} /></p>
              <p className="wrapped-metric__label">reproducciones</p>
            </div>
          ),
        });
      }
      if (stats.sourcePlays.spotify > 0 || stats.sourcePlays.youtube > 0 || !stats.sourceStatsComplete) {
        list.push({
          id: "year-sources",
          song: topN(3),
          body: (
            <div className="wrapped-story-stat wrapped-story-stat--sources">
              <p className="wrapped-slide-kicker">SONÓ DESDE</p>
              <div className="wrapped-source-counts">
                <p><strong>{stats.sourcePlays.spotify.toLocaleString("es-CO")}</strong><span>Spotify</span></p>
                <p><strong>{stats.sourcePlays.youtube.toLocaleString("es-CO")}</strong><span>YouTube</span></p>
              </div>
              {!stats.sourceStatsComplete && <p className="wrapped-metric__footnote">El desglose por fuente puede estar incompleto en algunos meses archivados.</p>}
            </div>
          ),
        });
      }
      if (!stats.trackListComplete) {
        list.push({
          id: "year-archive-note",
          song: topN(4),
          body: (
            <div className="wrapped-story-stat wrapped-story-stat--archive-note">
              <p className="wrapped-slide-kicker">TU ARCHIVO MUSICAL</p>
              <p className="wrapped-metric__note wrapped-metric__note--center">
                Conservamos los totales de reproducción del año, pero algunos meses antiguos no tienen el detalle completo de cada canción. Tus rankings pueden ser parciales.
              </p>
            </div>
          ),
        });
      }
    }
    if (!annual && stats.activeDays !== null) {
      list.push({
        id: "month-activity",
        song: topN(1),
        body: (
          <div className="wrapped-story-stat wrapped-story-stat--activity">
            <p className="wrapped-slide-kicker">TU RITMO DEL MES</p>
            <p className="wrapped-metric__value"><WrappedCountUp value={stats.activeDays} durationMs={900} /></p>
            <p className="wrapped-metric__label">días con música</p>
            {stats.bestDay && <p className="wrapped-metric__note">Tu día más activo fue el {dayLabel(stats.bestDay.date)}.</p>}
          </div>
        ),
      });
    }

    if (topArtist && artistCards.length > 0) {
      list.push({
        id: "artist-intro",
        song: topArtist.topTrack ?? topN(0),
        body: (
          <div className="wrapped-artist-envelope-wrap" data-opening={envelopeOpening ? "true" : "false"}>
            <div className="wrapped-artist-envelope-peek" aria-hidden="true">
              {artistCards.slice(0, 3).map((artist, index) => (
                <span key={`${artist.name}-${index}`} style={{ "--peek-i": index } as CSSProperties}>
                  <Cover src={(artist.id ? artistProfiles[artist.id]?.image : null) ?? artist.image} alt="" className="h-full w-full" rounded="rounded-full" />
                </span>
              ))}
            </div>
            <div data-envelope="true" className="wrapped-artist-envelope" aria-label={`ONDA Wrapped ${periodLabel}: sobre de tarjetas de artistas`}>
              <span className="wrapped-artist-envelope__tear" aria-hidden="true" />
              <div className="wrapped-artist-envelope__brand"><span>ONDA</span><span>WRAPPED · {periodLabel}</span></div>
              <div className="wrapped-artist-envelope__title">Tu<br />artista<br />top</div>
              <div className="wrapped-artist-envelope__seal" aria-hidden="true">✦</div>
              <div className="wrapped-artist-envelope__footer"><span>SOBRE DE TARJETAS</span><span>N.º 1–5</span></div>
            </div>
            <p className="wrapped-artist-envelope__hint">Desliza hacia arriba para abrirlo <span aria-hidden="true">✦</span><br /><small>*momento ASMR*</small></p>
          </div>
        ),
      });
      list.push({
        id: "artist-count",
        song: topN(1),
        body: (
          <div className="wrapped-artist-count">
            <h2>Escuchaste a <strong>{stats.uniqueArtists.toLocaleString("es-CO")}</strong> artistas</h2>
            <p>Tus top cinco están guardados aquí.</p>
          </div>
        ),
      });
      list.push({
        id: "artists",
        song: (artistCardIndex > 0 ? visibleArtistCard?.topTrack : topArtist.topTrack) ?? topN(2),
        body: (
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
            {artistCardIndex === 0 ? (
              <section className="wrapped-artist-summary-card" aria-label="Tus cinco artistas más escuchados">
                <h2 className="wrapped-artist-summary-card__title">Tus top artistas</h2>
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
                <ol className="wrapped-artist-summary-card__list">
                  {artistCards.map((artist, index) => (
                    <li key={`${artist.name}-${index}`}>
                      <span>{index + 1}</span><strong>{artist.name}</strong>
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  data-wrapped-control="true"
                  data-artist-pagination="true"
                  aria-label="Abrir tarjeta de artista TOP 1"
                  onClick={() => goToArtistCard(1, 1)}
                  className="wrapped-artist-summary-card__open pointer-events-auto"
                >Abrir mis tarjetas TOP 5 <ArrowLeft aria-hidden="true" /></button>
              </section>
            ) : visibleArtistCard ? (
              <div className="wrapped-artist-profile-stage">
                {artistCardIndex === 1 && (
                  <div className="wrapped-artist-top-note">
                    <h2>Tu top artista</h2>
                    <p>
                      Compartieron <strong>{artistMinutesListened(stats, visibleArtistCard).toLocaleString("es-CO")} minutos</strong>.
                      Eso equivale al <strong>{artistListeningShare(stats, visibleArtistCard).toLocaleString("es-CO", { maximumFractionDigits: 1 })}%</strong> de tus reproducciones registradas.
                    </p>
                  </div>
                )}
                <div className="wrapped-artist-profile-stack">
                  <span aria-hidden="true" className="wrapped-artist-profile-stack__shadow wrapped-artist-profile-stack__shadow--back" />
                  <span aria-hidden="true" className="wrapped-artist-profile-stack__shadow wrapped-artist-profile-stack__shadow--middle" />
                  <button
                    type="button"
                    key={`${artistCardIndex}-${visibleArtistCard.name}`}
                    data-testid="wrapped-artist-card"
                    data-artist-rank={artistCardIndex}
                    data-wrapped-control="true"
                    aria-label={artistCardFlipped
                      ? `Volver al frente de TOP ${artistCardIndex}, ${visibleArtistCard.name}`
                      : `Dar vuelta a la tarjeta TOP ${artistCardIndex}, ${visibleArtistCard.name}`}
                    aria-roledescription="tarjeta de artista; toca para voltear y desliza a la derecha para ir a la siguiente"
                    className={`wrapped-artist-profile-card pointer-events-auto ${artistCardFlipped ? "wrapped-artist-profile-card--flipped" : ""} ${artistCardDirection > 0 ? "wrapped-artist-profile-card--enter-next" : "wrapped-artist-profile-card--enter-previous"} ${artistCardIndex === 1 ? "wrapped-artist-profile-card--top-one" : ""}`}
                    style={{
                      "--wrapped-artist-drag-x": "0px",
                      "--wrapped-artist-drag-angle": "0deg",
                    } as CSSProperties}
                    onClick={handleArtistDeckClick}
                  >
                    <span className="wrapped-artist-profile-card__inner">
                      <span className="wrapped-artist-profile-card__face wrapped-artist-profile-card__face--front">
                        <span className="wrapped-artist-profile-card__rank">N.º {String(artistCardIndex).padStart(2, "0")}</span>
                        <Cover
                          src={(visibleArtistCard.id ? artistProfiles[visibleArtistCard.id]?.image : null) ?? visibleArtistCard.image}
                          alt=""
                          className="wrapped-artist-profile-card__portrait"
                          rounded="rounded-full"
                        />
                        <span className="wrapped-artist-profile-card__name">{visibleArtistCard.name}</span>
                        <span className="wrapped-artist-profile-card__plays">{visibleArtistCard.plays.toLocaleString("es-CO")} reproducciones</span>
                        <span className="wrapped-artist-profile-card__rule" />
                        <span className="wrapped-artist-profile-card__metrics">
                          <span className="wrapped-artist-profile-card__metric">
                            <span>PORCENTAJE DE TUS ESCUCHAS</span>
                            <strong>{artistListeningShare(stats, visibleArtistCard).toLocaleString("es-CO", { maximumFractionDigits: 1 })}%</strong>
                          </span>
                        </span>
                        <span className="wrapped-artist-profile-card__brand">ONDA WRAPPED · {periodLabel}</span>
                        <span aria-hidden="true" className="wrapped-artist-profile-card__side">TOP ARTISTA N.º {artistCardIndex}</span>
                      </span>
                      <span className="wrapped-artist-profile-card__face wrapped-artist-profile-card__face--back">
                        <span className="wrapped-artist-profile-card__back-label">TU HISTORIA CON</span>
                        <strong>{visibleArtistCard.name}</strong>
                        <span>{artistMinutesListened(stats, visibleArtistCard).toLocaleString("es-CO")} minutos escuchados</span>
                        <span>{artistListeningShare(stats, visibleArtistCard).toLocaleString("es-CO", { maximumFractionDigits: 1 })}% de tus reproducciones</span>
                        <span className="wrapped-artist-profile-card__back-track">
                          {visibleArtistCard.topTrack ? `Tu canción más escuchada: ${visibleArtistCard.topTrack.title}` : "Tu artista más escuchado de este periodo."}
                        </span>
                        <span className="wrapped-artist-profile-card__back-hint">Toca para volver a la tarjeta</span>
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
                    className="wrapped-artist-profile-stage__play pointer-events-auto"
                  ><Play aria-hidden="true" /> Escuchar una canción</button>
                )}
              </div>
            ) : (
              <p role="status" className="wrapped-genre-empty">Aún no hay artistas con reproducciones en este periodo.</p>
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
                    aria-label={index === 0 ? "Ver resumen de tus artistas" : `Ver artista TOP ${index}`}
                    aria-selected={artistCardIndex === index}
                    onClick={() => goToArtistCard(index, index >= artistCardIndex ? 1 : -1)}
                    className={`wrapped-artist-pagination__dot pointer-events-auto ${artistCardIndex === index ? "is-active" : ""}`}
                  ><span className="sr-only">{index === 0 ? "Resumen" : `TOP ${index}`}</span></button>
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

    list.push({
      id: "genre-intro",
      song: topN(2),
      body: (
        <div className="wrapped-genre-intro">
          <h2>Alternaste entre <strong>{genreRanking.pending && genreRanking.genreCount === 0 ? "…" : genreRanking.genreCount.toLocaleString("es-CO")}</strong> {genreRanking.genreCount === 1 ? "género" : "géneros"}</h2>
          <p>{genreRanking.pending && genreRanking.genreCount === 0 ? "Estamos reuniendo los sonidos de tus artistas." : "Te deben doler los brazos de tanto remar."}</p>
        </div>
      ),
    });
    list.push({
      id: "genres",
      song: topN(2),
      body: (
        <div className="wrapped-genre-list" data-testid="wrapped-genre-list">
          <p className="wrapped-slide-kicker">Tus top géneros</p>
          {genreRanking.genres.length > 0 ? (
            <ol className="wrapped-genre-ranking-list">
              {genreRanking.genres.slice(0, 5).map((genre, index) => {
                const active = genre.id === activeGenreId;
                const tracks = genreTracklists.get(genre.id) ?? [];
                return (
                  <li key={genre.id}>
                    <button
                      type="button"
                      data-wrapped-control="true"
                      data-testid={`wrapped-genre-row-${index + 1}`}
                      aria-pressed={active}
                      aria-label={`Género TOP ${index + 1}: ${genre.name}${active ? ", tocar para cambiar de canción" : ", tocar para reproducir"}`}
                      disabled={tracks.length === 0}
                      onClick={() => playGenre(genre.id, active ? undefined : 0)}
                      className={`wrapped-genre-ranking-row pointer-events-auto ${active ? "is-active" : ""} ${isPlayingActiveGenre && active ? "is-playing" : ""}`}
                    >
                      <span className="wrapped-genre-ranking-row__rank">{index + 1}</span>
                      <span className="wrapped-genre-ranking-row__copy">
                        <span className="wrapped-genre-ranking-row__name">{genre.name}</span>
                        {active && <span className="wrapped-genre-ranking-row__hint">Tocar para cambiar de canción</span>}
                      </span>
                      {active && isPlayingActiveGenre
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
    if (relationship) {
      list.push({
        id: "sound-status",
        song: topN(3),
        body: (
          <div className="wrapped26-card wrapped26-status">
            <p className="wrapped26-kicker"><HeartHandshake className="h-4 w-4" /> Tu estado sentimental musical</p>
            <h2 className="wrapped26-title wrapped26-title--xl">{relationship.label}</h2>
            <p className="wrapped26-sub">{relationship.blurb}</p>
            <div className="wrapped26-status__meters">
              {[
                ["Fidelidad", relationship.signals.topArtistShare],
                ["Repetición", relationship.signals.replayRate],
                ["Artistas nuevos", Math.min(1, relationship.signals.newArtistRate * 2)],
                ["Constancia", relationship.signals.activeDayRate],
              ].map(([label, value]) => (
                <div key={label as string} className="wrapped26-meter">
                  <span>{label as string}</span>
                  <span className="wrapped26-meter__track"><span style={{ width: `${Math.round((value as number) * 100)}%` }} /></span>
                </div>
              ))}
            </div>
          </div>
        ),
      });
    }
    if (place) {
      list.push({
        id: "listening-place",
        song: topN(2),
        body: (
          <WrappedTicketReveal city={place.city} country={place.country} why={place.why} gate={(genreRanking.genres[0]?.name ?? "A1").slice(0, 14)} />
        ),
      });
    }
    const podiumTracks = stats.topTracks.slice(0, 3);
    for (let index = podiumTracks.length - 1; index >= 0; index--) {
      const item = podiumTracks[index];
      const rank = index + 1;
      list.push({
        id: `top-track-${rank}`,
        song: item.track,
        body: (
          <div
            role="button"
            tabIndex={0}
            data-wrapped-control="true"
            aria-label={`Escuchar TOP ${rank}: ${item.track.title}`}
            onClick={() => playWrappedTracks([item.track], 0, "ranking")}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                playWrappedTracks([item.track], 0, "ranking");
              }
            }}
            className="wrapped-track-spotlight pointer-events-auto cursor-pointer text-center"
          >
            <span className="wrapped-track-spotlight__cover-wrap">
              <span className="wrapped-track-spotlight__halo" />
              <Cover src={item.track.image} alt="" className="wrapped-track-spotlight__cover" rounded="rounded-none" />
            </span>
            <span className="wrapped-slide-kicker">TOP {rank} · {annual ? "PODIO DEL AÑO" : "PODIO DEL MES"}</span>
            <span className="wrapped-track-spotlight__title block">{item.track.title}</span>
            <span className="wrapped-track-spotlight__artist block">{artistLine(item.track)}</span>
            <span className="wrapped-track-spotlight__meta block">{item.plays.toLocaleString("es-CO")} reproducciones · toca para escuchar</span>
          </div>
        ),
      });
    }
    if (topTrack) {
      list.push({
        id: "tracks",
        song: topN(1),
        body: (
          <div className="wrapped-story-ranking">
            <p className="wrapped-slide-kicker">{annual ? "TUS TOP CANCIONES" : "TUS CANCIONES FAVORITAS"}</p>
            <ol className="wrapped-story-ranking__list">
              {stats.topTracks.map((item, index) => (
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
                    className="wrapped-story-ranking__row pointer-events-auto w-full cursor-pointer text-left hover:bg-white/[0.08]"
                  >
                    <span className="wrapped-story-ranking__number">{index + 1}</span>
                    <Cover src={item.track.image} alt="" className="wrapped-story-ranking__cover" rounded="rounded-none" />
                    <span className="wrapped-story-ranking__copy">
                      <span className="wrapped-story-ranking__name">{item.track.title}</span>
                      <span className="wrapped-story-ranking__meta">{artistLine(item.track)} · {item.plays.toLocaleString("es-CO")}×</span>
                    </span>
                    <Play className="wrapped-story-ranking__icon" aria-hidden="true" />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }
    if (topAlbum) {
      const rankedAlbums = stats.topAlbums.slice(0, 5);
      for (let albumIndex = rankedAlbums.length - 1; albumIndex >= 0; albumIndex--) {
        const album = rankedAlbums[albumIndex];
        const rank = albumIndex + 1;
        const albumRanking = stats.rankings.albums.find((item) => item.id === album.id);
        const mostPlayedTrack = albumRanking?.tracks.find((item) => item.track.key === album.topTrack?.key);
        const albumTrackQueue = albumRanking?.tracks.map((item) => item.track) ?? [];
        if (albumTrackQueue.length === 0 && album.topTrack) albumTrackQueue.push(album.topTrack);
        const albumDeck = [album, ...rankedAlbums.filter((item) => item.id !== album.id).slice(0, 4)];
        list.push({
          id: `top-album-${rank}`,
          song: album.topTrack ?? topN(2),
          body: (
            <div
              data-testid="wrapped-album-card"
              data-album-rank={rank}
              data-album-count={rankedAlbums.length}
              role="group"
              aria-label={`Álbum TOP ${rank} de ${rankedAlbums.length}: ${album.name}. Desliza a la izquierda hacia el TOP 1 y a la derecha para volver.`}
              className="wrapped-album-spotlight pointer-events-auto"
              style={{
                "--wrapped-album-drag-x": "0px",
                "--wrapped-album-drag-angle": "0deg",
                "--wrapped-album-drag-scale": "1",
              } as CSSProperties}
              onPointerDown={startAlbumCardDrag}
              onPointerMove={moveAlbumCardDrag}
              onPointerUp={finishAlbumCardDrag}
              onPointerCancel={(event) => finishAlbumCardDrag(event, true)}
            >
              <WrappedArtworkStack
                layout="deck"
                items={albumDeck.map((item) => ({ id: item.id, image: item.image }))}
              />
              <p className="wrapped-slide-kicker">Tu álbum n.º {rank}</p>
              <h2 className="wrapped-album-spotlight__title">{album.name}</h2>
              <p className="wrapped-album-spotlight__artist">{album.artist}</p>
              {album.topTrack && (
                <p className="wrapped-album-spotlight__note">
                  {album.topTrack.title} fue la canción que más escuchaste de este álbum{mostPlayedTrack ? ` con ${mostPlayedTrack.plays.toLocaleString("es-CO")} reproducciones` : ""}.
                </p>
              )}
              <p className="wrapped-album-spotlight__meta">{album.plays.toLocaleString("es-CO")} reproducciones del álbum</p>
              <p className="wrapped-album-spotlight__hint">
                {rank > 1 ? "Desliza a la izquierda para acercarte al TOP 1" : rank < rankedAlbums.length ? "Desliza a la derecha para volver al TOP 2" : "Este es tu álbum número uno"}
              </p>
              <button
                type="button"
                data-wrapped-control="true"
                data-album-play="true"
                aria-label={`Reproducir álbum ${album.name}`}
                disabled={albumTrackQueue.length === 0}
                onClick={() => playWrappedTracks(albumTrackQueue, 0, "ranking")}
                className="wrapped-album-spotlight__play pointer-events-auto"
              ><Play aria-hidden="true" /> Reproducir álbum</button>
            </div>
          ),
        });
      }
      list.push({
        id: "albums",
        song: topAlbum.topTrack ?? topN(2),
        body: (
          <div className="wrapped-story-ranking">
            <p className="wrapped-slide-kicker">{annual ? "Tus álbumes del año" : "Tus álbumes del mes"}</p>
            <WrappedArtworkStack
              layout="mosaic"
              items={stats.topAlbums.slice(0, 5).map((album) => ({ id: album.id, image: album.image }))}
            />
            <ol className="wrapped-story-ranking__list wrapped-story-ranking__list--compact">
              {stats.topAlbums.slice(0, 5).map((album, index) => (
                <li key={album.id} className="wrapped-story-ranking__row">
                  <span className="wrapped-story-ranking__number">{index + 1}</span>
                  <span className="wrapped-story-ranking__copy">
                    <span className="wrapped-story-ranking__name">{album.name}</span>
                    <span className="wrapped-story-ranking__meta">{album.artist}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }
    if (stats.rankings.playlists.length > 0) {
      const topPlaylists = stats.rankings.playlists.slice(0, 5);
      const selectedIndex = Math.max(0, Math.min(topPlaylists.length - 1, playlistPickerIndex));
      const playlistDetailStartIndex = list.length + 2;
      const openPlaylistCard = (index: number) => {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          if (suppressClickTimerRef.current !== null) window.clearTimeout(suppressClickTimerRef.current);
          suppressClickTimerRef.current = null;
          return;
        }
        if (index < 0 || index >= topPlaylists.length) return;
        setPlaylistPickerIndex(index);
        setSlideMotion({ axis: "x", direction: 1 });
        setSlide(playlistDetailStartIndex + index);
      };
      const moveToPlaylistCard = (index: number, currentIndex: number) => {
        if (index < 0 || index >= topPlaylists.length || index === currentIndex) return;
        setPlaylistPickerIndex(index);
        setSlideMotion({ axis: "x", direction: index > currentIndex ? 1 : -1 });
        setSlide(playlistDetailStartIndex + index);
      };
      list.push({
        id: "playlists",
        song: topN(2),
        body: (
          <WrappedPlaylistSelector
            items={topPlaylists}
            selectedIndex={selectedIndex}
            onSelect={setPlaylistPickerIndex}
            onOpen={openPlaylistCard}
          />
        ),
      });
      list.push({
        id: "playlist-count",
        song: topN(3),
        body: (
          <div className="wrapped-playlist-count">
            <p className="wrapped-slide-kicker">HABLANDO DE PLAYLISTS</p>
            <h2>Escuchaste <strong>{stats.rankings.playlistCount.toLocaleString("es-CO")}</strong></h2>
            <p>{stats.rankings.playlistStatsComplete ? "playlists distintas" : "playlists registradas en tu historial"}</p>
            {!stats.rankings.playlistStatsComplete && (
              <span>Los registros antiguos podrían no incluir todas tus playlists.</span>
            )}
          </div>
        ),
      });
      for (let playlistIndex = 0; playlistIndex < topPlaylists.length; playlistIndex++) {
        const playlist = topPlaylists[playlistIndex];
        const rank = playlistIndex + 1;
        const playlistPeriodKey = annual ? String(stats.year) : stats.month;
        const periodActivity = playlist.monthly.filter((month) => annual
          ? month.month.startsWith(`${playlistPeriodKey}-`)
          : month.month === playlistPeriodKey);
        const peakMonth = periodActivity.reduce<WrappedMonthBreakdown | null>(
          (best, month) => !best || month.plays > best.plays ? month : best,
          null,
        );
        list.push({
          id: `top-playlist-${rank}`,
          song: topN(2),
          body: (
            <div
              data-testid="wrapped-playlist-card"
              data-playlist-rank={rank}
              className={`wrapped-playlist-spotlight ${rank === 1 ? "wrapped-playlist-spotlight--top-one" : ""}`}
            >
              <p className="wrapped-slide-kicker">
                {rank === 1 ? "✦ TOP 1 · TU PLAYLIST MÁS ESCUCHADA" : `TOP ${rank} · TU PLAYLIST`}
              </p>
              <div className="wrapped-playlist-spotlight__art-wrap">
                {rank === 1 && <span aria-hidden="true" className="wrapped-playlist-spotlight__halo" />}
                <div className="wrapped-playlist-spotlight__art">
                  <Cover src={playlist.image} alt="" className="h-full w-full" rounded="rounded-[1.65rem]" />
                </div>
              </div>
              <h2 className="wrapped-playlist-spotlight__title">{playlist.name}</h2>
              <p className="wrapped-playlist-spotlight__meta">
                {playlist.plays.toLocaleString("es-CO")} reproducciones en {periodLabel}
              </p>
              <p className="wrapped-playlist-spotlight__insight">
                {annual && peakMonth
                  ? `Su mes más activo fue ${peakMonth.label}, con ${peakMonth.plays.toLocaleString("es-CO")} reproducciones.`
                  : rank === 1
                    ? `Fue la playlist que más te acompañó en ${periodLabel}.`
                    : `Una de las playlists que más te acompañó en ${periodLabel}.`}
              </p>
              <WrappedPlaylistPagination
                items={topPlaylists}
                selectedIndex={playlistIndex}
                onSelect={(index) => moveToPlaylistCard(index, playlistIndex)}
                label="Explorar otras playlists del TOP"
              />
              <p className="wrapped-playlist-spotlight__hint">Toca una posición o desliza para cambiar de playlist</p>
            </div>
          ),
        });
      }
    }

    if (pastYears.length > 0) {
      list.push({
        id: "time-machine",
        song: pastYears[0]?.track ?? topN(0),
        body: (
          <div className="wrapped26-card wrapped26-time">
            <p className="wrapped26-kicker"><Clock3 className="h-4 w-4" /> Máquina del tiempo</p>
            <h2 className="wrapped26-title">Antes de {periodLabel}…</h2>
            <ol className="wrapped26-time__list">
              {pastYears.map((year) => (
                <li key={year.year}>
                  <span className="wrapped26-time__year">{year.year}</span>
                  <Cover src={year.track?.image ?? null} alt="" className="wrapped26-time__cover" rounded="rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="wrapped26-time__song">{year.track?.title ?? "Sin canción top"}</span>
                    <span className="wrapped26-time__meta">{year.track ? artistLine(year.track) : ""} · {year.plays.toLocaleString("es-CO")} reproducciones</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ),
      });
    }
    if (book) {
      list.push({
        id: "year-book",
        song: topN(0),
        body: (
          <div className="wrapped26-card wrapped26-book">
            <p className="wrapped26-kicker"><BookOpen className="h-4 w-4" /> {annual ? "Tu año como libro" : "Tu mes como libro"}</p>
            <div className="wrapped26-book__cover">
              <span className="wrapped26-book__spine" aria-hidden="true" />
              <span className="wrapped26-book__edition">ONDA EDICIONES · {periodLabel}</span>
              <span className="wrapped26-book__title">{book.title}</span>
              <span className="wrapped26-book__author">una novela de {stats.topArtists[0]?.name ?? "ti"} y tú</span>
            </div>
            <ul className="wrapped26-book__chapters">
              {book.chapters.map((chapter) => <li key={chapter}>{chapter}</li>)}
            </ul>
          </div>
        ),
      });
    }
    if (stats.bestDay) {
      list.push({
        id: "best-day",
        song: topN(2),
        body: (
          <div className="wrapped-story-stat wrapped-story-stat--best-day">
            <p className="wrapped-slide-kicker">{annual ? "Tu día más musical del año" : "Tu día más musical"}</p>
            <h2 className="wrapped-feature-title">{sentenceCase(dayLabel(stats.bestDay.date))}</h2>
            <p className="wrapped-metric__value wrapped-metric__value--compact">{stats.bestDay.plays.toLocaleString("es-CO")}</p>
            <p className="wrapped-metric__label">reproducciones en un día</p>
            {!annual && (stats.sourcePlays.spotify > 0 || stats.sourcePlays.youtube > 0) && (
              <p className="wrapped-metric__note">
                {stats.sourcePlays.spotify.toLocaleString("es-CO")} de Spotify · {stats.sourcePlays.youtube.toLocaleString("es-CO")} de YouTube
              </p>
            )}
          </div>
        ),
      });
    }
    const selfRows = [
      topArtist ? { label: "Artista top", value: topArtist.name } : null,
      topTrack ? { label: "Canción top", value: topTrack.track.title } : null,
      { label: "Minutos", value: stats.totalMinutes.toLocaleString("es-CO") },
      genreRanking.genres[0] ? { label: "Género top", value: genreRanking.genres[0].name } : null,
      relationship ? { label: "Estado sonoro", value: relationship.label } : null,
      musicAgeInfo ? { label: "Edad musical", value: String(musicAgeInfo.age) } : null,
      place ? { label: "Lugar musical", value: place.city } : null,
    ].filter((row): row is { label: string; value: string } => Boolean(row)).slice(0, 6);
    if (topArtist && selfRows.length >= 3) {
      list.push({
        id: "music-self",
        song: topN(0),
        body: <WrappedMusicSelf rows={selfRows} image={(topArtist.id ? artistProfiles[topArtist.id]?.image : null) ?? topArtist.image} periodLabel={periodLabel} />,
      });
    }
    list.push({
      id: "outro",
      song: topN(0),
      body: (
        <div className="w-full max-w-sm">
          <div className={`wrapped-outro-card relative max-h-[calc(100dvh-12rem)] overflow-y-auto rounded-[2rem] border p-4 text-center shadow-[0_28px_90px_rgba(0,0,0,.46)] backdrop-blur-2xl sm:p-5 ${annual ? "wrapped-annual-outro-card border-white/25 ring-1 ring-white/10" : "border-white/20 bg-gradient-to-b from-black/45 via-black/60 to-black/80 ring-1 ring-white/10"}`}>
            <div aria-hidden="true" className="wrapped-outro-card__glow wrapped-outro-card__glow--one pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full blur-3xl" />
            <div aria-hidden="true" className="wrapped-outro-card__glow wrapped-outro-card__glow--two pointer-events-none absolute -bottom-20 -left-16 h-48 w-48 rounded-full blur-3xl" />
            <div className="relative">
              {annual ? (
                <div className="wrapped-annual-outro__edition"><Sparkles className="h-3.5 w-3.5" /> ONDA · WRAPPED {periodLabel}</div>
              ) : (
                <div className="mb-2 flex items-center justify-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.2em] text-lime-200"><Headphones className="h-3.5 w-3.5" /> ONDA Wrapped · {periodLabel}</div>
              )}
              <h2 className={annual ? "wrapped-annual-outro__title" : "text-3xl font-black leading-tight text-white"}>{annual ? "Uf, qué año" : "Así sonó tu mes"}</h2>
              <p className="mt-1 text-xs text-white">{annual ? "Ahora disfruta de tus logros." : topArtist ? `${topArtist.name} fue tu artista más escuchado.` : `${stats.uniqueArtists.toLocaleString("es-CO")} artistas te acompañaron.`}</p>

              {stats.topTracks.length > 0 && (
                <div className="relative mx-auto mt-3 h-36 w-full max-w-[18rem]" aria-label="Collage de tus canciones favoritas">
                  {stats.topTracks.slice(0, 3).map((item, index) => (
                    <div
                      key={item.track.key}
                      className="absolute left-1/2 top-1/2 h-32 w-32 rounded-2xl border border-white/35 bg-black/30 p-1.5 shadow-[0_18px_40px_rgba(0,0,0,.52)]"
                      style={{ zIndex: 3 - index, transform: `translate(calc(-50% + ${(index - 1) * 42}px), -50%) rotate(${(index - 1) * 9}deg)` }}
                    >
                      <Cover src={item.track.image} alt="" className="h-full w-full rounded-xl" />
                      <span className="absolute -bottom-2 -right-2 grid h-7 w-7 place-items-center rounded-full border border-white/25 bg-black/75 text-[9px] font-black text-lime-200">{String(index + 1).padStart(2, "0")}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 grid grid-cols-2 gap-2 text-left">
                <div className="rounded-2xl bg-white/[0.08] p-3">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-white">Minutos escuchados</p>
                  <p className="mt-1 text-xl font-black tabular-nums text-white">{stats.totalMinutes.toLocaleString("es-CO")}</p>
                </div>
                <div className="rounded-2xl bg-white/[0.08] p-3">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-white">Reproducciones</p>
                  <p className="mt-1 text-xl font-black tabular-nums text-white">{stats.totalPlays.toLocaleString("es-CO")}</p>
                </div>
              </div>
              {!annual && <p className="mt-2 text-[9px] font-bold uppercase tracking-wide text-white">Fuente: {stats.sourceFilter === "all" ? "todas las fuentes" : stats.sourceFilter}</p>}
              {!annual && !stats.sourceStatsComplete && <p className="mt-2 rounded-xl bg-amber-100/10 px-3 py-2 text-left text-[10px] text-white">El archivo antiguo puede conservar solo una parte del desglose por fuente.</p>}
              {!stats.trackListComplete && <p className="mt-2 rounded-xl bg-amber-100/10 px-3 py-2 text-left text-[10px] text-white">Los totales se conservan, pero algunos rankings pueden ser parciales.</p>}

              <div className="mt-3 space-y-2 text-left">
                {topArtist && (
                  <div className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-2.5">
                    <Cover src={topArtist.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded-full" />
                    <span className="min-w-0 flex-1"><span className="block text-[9px] font-bold uppercase tracking-wide text-lime-200">Artista top</span><span className="block truncate text-xs font-extrabold text-white">{topArtist.name}</span></span>
                    <span className="shrink-0 text-[10px] font-bold text-white">{topArtist.plays.toLocaleString("es-CO")}×</span>
                  </div>
                )}
                {topTrack && (
                  <div className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-2.5">
                    <Cover src={topTrack.track.image} alt="" className="h-11 w-11 shrink-0 rounded-lg" />
                    <span className="min-w-0 flex-1"><span className="block text-[9px] font-bold uppercase tracking-wide text-cyan-100">Canción top</span><span className="block truncate text-xs font-extrabold text-white">{topTrack.track.title}</span></span>
                    <span className="shrink-0 text-[10px] font-bold text-white">{topTrack.plays.toLocaleString("es-CO")}×</span>
                  </div>
                )}
                {topAlbum && (
                  <div className="flex items-center gap-3 rounded-2xl bg-white/[0.07] p-2.5">
                    <Cover src={topAlbum.image} alt="" className="h-11 w-11 shrink-0 rounded-lg" />
                    <span className="min-w-0 flex-1"><span className="block text-[9px] font-bold uppercase tracking-wide text-violet-200">Álbum top</span><span className="block truncate text-xs font-extrabold text-white">{topAlbum.name}</span></span>
                    <span className="shrink-0 text-[10px] font-bold text-white">{topAlbum.plays.toLocaleString("es-CO")}×</span>
                  </div>
                )}
              </div>

              {top30Tracks.length > 0 && (
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    data-wrapped-control="true"
                    aria-label={`Escuchar mi TOP 30 · ${top30Tracks.length} canciones`}
                    onClick={playTops}
                    className="wrapped-accent-button pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full px-5 py-3 text-xs font-black transition-transform active:scale-95"
                  >
                    <Play className="h-4 w-4 shrink-0 fill-current" />
                    <span className="truncate">Escuchar mi TOP 30</span>
                    <span className="shrink-0 border-l border-black/15 pl-2 text-[10px] font-extrabold">{top30Tracks.length} canciones</span>
                  </button>
                  <button
                    type="button"
                    data-wrapped-control="true"
                    disabled={savingWrappedPlaylist || Boolean(savedWrappedPlaylist)}
                    onClick={() => void saveTopTracksPlaylist()}
                    className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-3 text-xs font-extrabold text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {savingWrappedPlaylist ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListMusic className="h-4 w-4" />}
                    {savedWrappedPlaylist ? "Guardado en Mis playlists" : savingWrappedPlaylist ? "Guardando…" : "Guardar playlist"}
                  </button>
                </div>
              )}
            </div>
          </div>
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
    book,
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
        setEnvelopeOpening(false);
        setSlideMotion({ axis, direction });
        setSlide(target);
      }, 700);
      return;
    }
    const targetPlaylistRank = /^top-playlist-(\d+)$/.exec(slides[target]?.id ?? "");
    if (targetPlaylistRank) setPlaylistPickerIndex(Number(targetPlaylistRank[1]) - 1);
    setSlideMotion({ axis, direction });
    setSlide(target);
  };
  const next = () => navigateSlide(1, "y");
  const back = () => navigateSlide(-1, "y");
  const active = slides[slide];
  const exiting = exitingSlide && exitingSlide.index !== slide ? slides[exitingSlide.index] ?? null : null;
  const exitingImage = exiting?.song?.image && exiting.song.image !== active.song?.image ? exiting.song.image : null;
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
    if ((id === "albums" || id.startsWith("top-album")) && topAlbumItem) {
      const albumName = topAlbumItem.name;
      return { title: albumName, build: () => listeningReceipt(periodEntries, (track) => track.album?.name === albumName, albumName, topAlbumItem.artist, topAlbumItem.plays) };
    }
    return null;
  }, [active?.id, periodEntries, stats.topAlbums, stats.topArtists, stats.topTracks]);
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
    // La lámina sigue al dedo (con resistencia) y el sobre se va rasgando al subir.
    if (!rankingOpen && Math.abs(deltaY) > Math.abs(deltaX)) {
      storyContentRef.current?.style.setProperty("--wrapped-drag-y", `${Math.max(-140, Math.min(140, deltaY)) * 0.45}px`);
      if (active.id === "artist-intro") {
        storyContentRef.current?.style.setProperty("--wrapped-tear", String(Math.max(0, Math.min(1, -deltaY / 160))));
      }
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
    const horizontalAlbumSwipe = active.id.startsWith("top-album-") && horizontalSwipe;
    const horizontalPlaylistSwipe = (active.id === "playlists" || active.id.startsWith("top-playlist-")) && horizontalSwipe;
    if (horizontalPlaylistSwipe) {
      suppressNextClick();
      const playlistCount = Math.min(5, stats.rankings.playlists.length);
      if (active.id === "playlists") {
        const nextIndex = Math.max(0, Math.min(playlistCount - 1, playlistPickerIndex + (deltaX < 0 ? 1 : -1)));
        setPlaylistPickerIndex(nextIndex);
      } else {
        const rank = Number(active.id.slice("top-playlist-".length));
        const nextRank = rank + (deltaX < 0 ? 1 : -1);
        if (nextRank >= 1 && nextRank <= playlistCount) navigateSlide(deltaX < 0 ? 1 : -1, "x");
      }
      return;
    }
    if (horizontalAlbumSwipe || horizontalSwipe) return;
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
    if (direction === "next") next();
    else back();
  };

  const shareActiveSlide = async () => {
    if (!active || sharing) return;
    setSharing(true);
    try {
      const shareSlideId = active.id === "artists" && artistCardIndex > 0
        ? `artist-card-${artistCardIndex}`
        : active.id;
      const blob = await createWrappedStoryShareImage(stats, shareSlideId, genreRanking.genres, genreRanking.genreCount);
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
      data-wrapped-palette={wrappedPaletteForSlide(active.id, annual)}
      data-wrapped-preroll={prerollDone ? undefined : "true"}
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
      <div key={`scene-${active.id}`} aria-hidden="true" className="wrapped-scene-background absolute inset-0 z-0" />
      {exitingImage && (
        <div
          key={`art-exit-${exitingSlide?.seq}`}
          aria-hidden="true"
          className="wrapped-art-backdrop wrapped-art-backdrop--exit pointer-events-none absolute inset-[-3rem] z-[1]"
          style={{ backgroundImage: `url(${JSON.stringify(exitingImage)})` }}
        />
      )}
      <div
        key={`art-${active.song?.image ?? "none"}`}
        aria-hidden="true"
        className="wrapped-art-backdrop pointer-events-none absolute inset-[-3rem] z-[1]"
        style={active.song?.image ? { backgroundImage: `url(${JSON.stringify(active.song.image)})` } : undefined}
      />
      <div aria-hidden="true" className="wrapped-aurora z-[2]" />
      {WRAPPED_WAVE_SLIDES.has(active.id)
        ? <WrappedWaves playing={soundtrackPlaying} />
        : <WrappedTopo playing={soundtrackPlaying} seed={active.id} />}
      <div aria-hidden="true" className="wrapped-contrast-wash pointer-events-none absolute inset-0 z-[3]" />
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
      {(active.id === "outro" || active.id === "year-book") && (
        <button
          type="button"
          data-wrapped-control="true"
          onClick={() => void startParty()}
          disabled={partyBusy}
          className="wrapped-party-button absolute bottom-[calc(max(env(safe-area-inset-bottom),1rem)+5.25rem)] left-1/2 z-40 -translate-x-1/2"
        >
          {partyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PartyPopper className="h-4 w-4" />}
          {partyLink ? "Compartir la Wrapped Party" : "Reta a tus amigos: Wrapped Party"}
        </button>
      )}
      {receipt && <WrappedReceiptSheet receipt={receipt} periodLabel={periodLabel} onClose={() => setReceipt(null)} />}
      {!prerollDone && (
        <WrappedPreroll
          name={(getClientSession()?.userName ?? "").split(/\s+/)[0] ?? ""}
          plays={stats.totalPlays}
          annual={annual}
          onDone={() => setPrerollDone(true)}
        />
      )}
      <div
        key={`story-content-${active.id}`}
        ref={storyContentRef}
        data-wrapped-story-content="true"
        data-transition-axis={slideMotion.axis}
        data-transition-direction={slideMotion.direction > 0 ? "forward" : "back"}
        className="wrapped-story-content pointer-events-none relative z-20 flex h-full w-full items-center justify-center px-5 pb-28 pt-28 sm:px-7 sm:pt-24"
      >
        {active.body}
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
            {exiting.body}
          </div>
        </WrappedStillContext.Provider>
      )}

      <div className="wrapped-story-footer absolute inset-x-3 bottom-[max(env(safe-area-inset-bottom),0.75rem)] z-40 grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2 sm:inset-x-5 sm:gap-3">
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
          <span className="truncate"><span className="sm:hidden">Compartir</span><span className="hidden sm:inline">Compartir esta historia</span></span>
        </button>
        <button
          type="button"
          data-wrapped-control="true"
          aria-label={`Abrir TOP 20 de ${periodLabel}`}
          onClick={() => setRankingOpen(true)}
          className="wrapped-top20-button grid h-12 min-w-12 place-items-center rounded-full px-2 text-center text-[9px] font-black uppercase tracking-wide shadow-lg transition-transform active:scale-95"
        >
          TOP<br /><span>20</span>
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
