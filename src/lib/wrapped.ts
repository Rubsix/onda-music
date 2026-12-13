"use client";

import type { ListeningArchiveMonth, ListeningArchiveSnapshot, ListeningArchiveTrackCount } from "@/lib/listening-archive";
import { artistLine, type Track } from "@/lib/types";
import { rankWrappedAlbums, type WrappedAlbumCount, type WrappedSourceFilter } from "@/lib/listening-wrapped";
import { buildWrappedRankings, type WrappedRankingSet } from "@/lib/wrapped-rankings";

/**
 * Wrapped mensual de ONDA: resumen visual (tipo historias) del mes anterior.
 * Se abre solo el día 1 de cada mes (una vez) y siempre está disponible
 * desde «Tu historial». Los datos salen del archivo local de escuchas.
 */

export interface WrappedArtist {
  /** Spotify artist ID when the archived track includes one. */
  id?: string | null;
  name: string;
  plays: number;
  image: string | null;
  /** Su canción más escuchada del mes: banda sonora de su lámina. */
  topTrack: Track | null;
}

export interface WrappedStats {
  /** Mes resumido, formato "YYYY-MM". */
  month: string;
  /** Nombre humano: «noviembre de 2026». */
  monthLabel: string;
  totalPlays: number;
  /** Minutos estimados (duración real por canción; 3.5 min si falta). */
  totalMinutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  topTracks: ListeningArchiveTrackCount[];
  /** Cola de «Escuchar mi TOP 30»: las 30 canciones más escuchadas del mes. */
  queueTracks: Track[];
  topArtists: WrappedArtist[];
  topAlbums: WrappedAlbumCount[];
  /** Functional TOP 20 boards with counts and expandable monthly breakdowns. */
  rankings: WrappedRankingSet;
  /** Días con música; no se puede desglosar por fuente en archivos diarios antiguos. */
  activeDays: number | null;
  /** Día del mes con más reproducciones. */
  bestDay: { date: string; plays: number } | null;
  sourcePlays: { spotify: number; youtube: number };
  sourceFilter: WrappedSourceFilter;
  sourceStatsComplete: boolean;
  trackListComplete: boolean;
}

const SEEN_PREFIX = "onda.wrapped.seen:";
const FALLBACK_TRACK_MINUTES = 3.5;

export function monthLabelOf(month: string): string {
  const [year, m] = month.split("-").map(Number);
  if (!year || !m) return month;
  const label = new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(new Date(year, m - 1, 1));
  return label;
}

/** "YYYY-MM" del mes anterior a la fecha dada. */
export function previousMonthOf(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthOf(archive: ListeningArchiveSnapshot, month: string): ListeningArchiveMonth | null {
  return archive.months.find((m) => m.month === month && m.plays > 0) ?? null;
}

function sourceForTrack(track: Track): "spotify" | "youtube" {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId)) ? "youtube" : "spotify";
}

function normalizeArtist(name: string): string {
  return name.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function buildWrappedStats(
  archive: ListeningArchiveSnapshot,
  month: string,
  source: WrappedSourceFilter = "all",
): WrappedStats | null {
  const data = monthOf(archive, month);
  if (!data || data.tracks.length === 0) return null;

  const tracks = data.tracks
    .filter(({ track }) => source === "all" || sourceForTrack(track) === source)
    .sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"));
  const trackPlays = tracks.reduce((sum, item) => sum + Math.max(0, item.plays), 0);
  const sourceStatsComplete = data.sourceStatsComplete ?? data.trackListComplete ?? true;
  const sourcePlays = data.sourcePlays ?? { spotify: 0, youtube: 0 };
  const totalPlays = source === "all"
    ? data.plays
    : data.sourcePlays?.[source] ?? trackPlays;
  if (totalPlays <= 0 || tracks.length === 0) return null;

  const topTracks = tracks.slice(0, 5);
  const queueTracks = tracks.slice(0, 30).map((item) => item.track);
  const artistCounts = new Map<string, WrappedArtist>();
  const artistTopTrackPlays = new Map<string, number>();
  let totalMinutes = Math.max(0, totalPlays - trackPlays) * FALLBACK_TRACK_MINUTES;
  for (const item of tracks) {
    const minutes = item.track.durationMs > 0 ? item.track.durationMs / 60_000 : FALLBACK_TRACK_MINUTES;
    totalMinutes += minutes * item.plays;
    const credits = item.track.artists?.length > 0
      ? item.track.artists
      : [{ id: null, name: artistLine(item.track) || "Artista desconocido" }];
    const seenOnTrack = new Set<string>();
    for (const artist of credits) {
      if (!artist?.name) continue;
      const key = artist.id ? `id:${artist.id}` : `name:${normalizeArtist(artist.name)}`;
      if (seenOnTrack.has(key)) continue;
      seenOnTrack.add(key);
      const existing = artistCounts.get(key);
      if (existing) {
        existing.plays += item.plays;
        if (!existing.image && item.track.image) existing.image = item.track.image;
        if (item.plays > (artistTopTrackPlays.get(key) ?? -1)) {
          existing.topTrack = item.track;
          artistTopTrackPlays.set(key, item.plays);
        }
      } else {
        artistCounts.set(key, { id: artist.id, name: artist.name, plays: item.plays, image: item.track.image ?? null, topTrack: item.track });
        artistTopTrackPlays.set(key, item.plays);
      }
    }
  }
  const topArtists = [...artistCounts.values()]
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"))
    .slice(0, 5);
  const topAlbums = rankWrappedAlbums(tracks);
  const rankings = buildWrappedRankings(archive.months, [data], source);

  const monthDays = archive.days.filter((day) => day.date.startsWith(`${month}-`) && day.plays > 0);
  const bestDay = source === "all"
    ? monthDays.reduce<{ date: string; plays: number } | null>(
        (best, day) => (best && best.plays >= day.plays ? best : { date: day.date, plays: day.plays }),
        null,
      )
    : null;

  return {
    month,
    monthLabel: monthLabelOf(month),
    totalPlays,
    totalMinutes: Math.max(1, Math.round(totalMinutes)),
    uniqueTracks: tracks.length,
    uniqueArtists: artistCounts.size,
    topTracks,
    queueTracks,
    topArtists,
    topAlbums,
    rankings,
    activeDays: source === "all" ? monthDays.length : null,
    bestDay,
    sourcePlays,
    sourceFilter: source,
    sourceStatsComplete,
    trackListComplete: data.trackListComplete ?? true,
  };
}

/**
 * Mes a mostrar desde el acceso manual: el mes anterior si tiene escuchas;
 * si no (app recién instalada), el mes más reciente que sí tenga datos.
 */
export function latestWrappedMonth(archive: ListeningArchiveSnapshot, now: Date = new Date()): string | null {
  const previous = previousMonthOf(now);
  if (monthOf(archive, previous)) return previous;
  return archive.months.find((m) => m.plays > 0 && m.tracks.length > 0)?.month ?? null;
}

export function wrappedSeen(month: string): boolean {
  if (typeof window === "undefined") return true;
  try {
    return Boolean(localStorage.getItem(`${SEEN_PREFIX}${month}`));
  } catch {
    return true;
  }
}

export function markWrappedSeen(month: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${SEEN_PREFIX}${month}`, String(Date.now()));
  } catch {
    /* sin espacio: se volverá a ofrecer */
  }
}

/**
 * Cada PRIMER día del mes, una sola vez: devuelve el mes del Wrapped a abrir
 * automáticamente (el mes anterior), o null el resto de los días.
 */
export function shouldAutoShowWrapped(archive: ListeningArchiveSnapshot, now: Date = new Date()): string | null {
  if (now.getDate() !== 1) return null;
  const month = previousMonthOf(now);
  if (wrappedSeen(month)) return null;
  return monthOf(archive, month) ? month : null;
}
