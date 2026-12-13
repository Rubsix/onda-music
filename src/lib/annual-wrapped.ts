"use client";

import type { ListeningArchiveMonth, ListeningArchiveSnapshot, ListeningArchiveTrackCount } from "@/lib/listening-archive";
import { artistLine, type Track } from "@/lib/types";
import { monthLabelOf, type WrappedArtist } from "@/lib/wrapped";
import { rankWrappedAlbums, type WrappedAlbumCount } from "@/lib/listening-wrapped";
import { buildWrappedRankings, type WrappedRankingSet } from "@/lib/wrapped-rankings";

const SEEN_PREFIX = "onda.wrapped.annual.seen:";
const FALLBACK_TRACK_MINUTES = 3.5;

export interface AnnualWrappedStats {
  year: number;
  yearLabel: string;
  totalPlays: number;
  /** Estimate from known track durations; unknown legacy plays use 3.5 minutes each. */
  totalMinutes: number;
  uniqueTracks: number;
  uniqueArtists: number;
  /** Five highest-ranked tracks for the story. */
  topTracks: ListeningArchiveTrackCount[];
  /** Album leaders calculated from the track-level listening archive. */
  topAlbums: WrappedAlbumCount[];
  /** Functional TOP 20 boards with counts and expandable monthly breakdowns. */
  rankings: WrappedRankingSet;
  /** Up to 30 highest-ranked tracks for the year-end playlist. */
  queueTracks: Track[];
  topArtists: WrappedArtist[];
  bestDay: { date: string; plays: number } | null;
  bestMonth: { month: string; monthLabel: string; plays: number } | null;
  /** Complete Jan–Dec listening arc for the annual story, including quiet months. */
  monthBreakdown: { month: string; monthLabel: string; plays: number }[];
  sourcePlays: { spotify: number; youtube: number };
  activeDays: number;
  activeMonths: number;
  /** False when a legacy archive retained aggregate plays but capped its track list. */
  trackListComplete: boolean;
  sourceStatsComplete: boolean;
}

function sourceForTrack(track: Track): "spotify" | "youtube" {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId)) ? "youtube" : "spotify";
}

function validPlays(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function sourceCountsFromMonth(month: ListeningArchiveMonth): { spotify: number; youtube: number } {
  if (month.sourcePlays) {
    return {
      spotify: validPlays(month.sourcePlays.spotify),
      youtube: validPlays(month.sourcePlays.youtube),
    };
  }
  const counts = { spotify: 0, youtube: 0 };
  for (const item of month.tracks) counts[sourceForTrack(item.track)] += validPlays(item.plays);
  return counts;
}

function normalizedArtist(name: string): string {
  return name.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Combines the persistent monthly archive for one calendar year. This uses the
 * full archive rather than the shorter, user-facing recent-history list.
 */
export function buildAnnualWrappedStats(
  archive: ListeningArchiveSnapshot,
  year: number,
): AnnualWrappedStats | null {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return null;
  const yearPrefix = `${String(year).padStart(4, "0")}-`;
  const months = archive.months
    .filter((month) => month.month.startsWith(yearPrefix) && validPlays(month.plays) > 0)
    .sort((a, b) => a.month.localeCompare(b.month));
  if (months.length === 0) return null;
  const playsByMonth = new Map(months.map((month) => [month.month, validPlays(month.plays)]));
  const monthBreakdown = Array.from({ length: 12 }, (_, index) => {
    const month = `${yearPrefix}${String(index + 1).padStart(2, "0")}`;
    return { month, monthLabel: monthLabelOf(month), plays: playsByMonth.get(month) ?? 0 };
  });

  const allTracks = new Map<string, ListeningArchiveTrackCount>();
  let totalPlays = 0;
  let totalMinutes = 0;
  let trackListComplete = true;
  let sourceStatsComplete = true;
  const sourcePlays = { spotify: 0, youtube: 0 };
  let bestMonth: AnnualWrappedStats["bestMonth"] = null;

  for (const month of months) {
    const monthPlays = validPlays(month.plays);
    totalPlays += monthPlays;
    trackListComplete &&= month.trackListComplete !== false;
    sourceStatsComplete &&= month.sourceStatsComplete ?? (month.trackListComplete !== false);
    if (!bestMonth || monthPlays > bestMonth.plays) {
      bestMonth = { month: month.month, monthLabel: monthLabelOf(month.month), plays: monthPlays };
    }

    const monthSources = sourceCountsFromMonth(month);
    sourcePlays.spotify += monthSources.spotify;
    sourcePlays.youtube += monthSources.youtube;

    let monthTrackPlays = 0;
    for (const item of month.tracks) {
      const plays = validPlays(item.plays);
      if (plays <= 0 || !item.track?.key) continue;
      monthTrackPlays += plays;
      const durationMinutes = item.track.durationMs > 0
        ? item.track.durationMs / 60_000
        : FALLBACK_TRACK_MINUTES;
      totalMinutes += durationMinutes * plays;

      const existing = allTracks.get(item.track.key);
      if (existing) {
        existing.plays += plays;
        // Months are processed oldest-to-newest, so retain the most recent metadata.
        existing.track = item.track;
      } else {
        allTracks.set(item.track.key, { track: item.track, plays });
      }
    }

    // Older archives can keep exact play totals after their per-track list was capped.
    totalMinutes += Math.max(0, monthPlays - monthTrackPlays) * FALLBACK_TRACK_MINUTES;
  }

  if (totalPlays <= 0) return null;

  const rankedTracks = [...allTracks.values()].sort(
    (a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"),
  );
  const artistCounts = new Map<string, WrappedArtist>();
  for (const item of rankedTracks) {
    const artists = item.track.artists?.filter((artist) => artist?.name?.trim()) ?? [];
    const uniqueOnTrack = new Set<string>();
    const credits = artists.length > 0
      ? artists.map((artist) => ({ name: artist.name.trim(), id: artist.id }))
      : [{ name: artistLine(item.track) || "Artista desconocido", id: null }];

    for (const artist of credits) {
      const key = artist.id ? `id:${artist.id}` : `name:${normalizedArtist(artist.name)}`;
      if (uniqueOnTrack.has(key)) continue;
      uniqueOnTrack.add(key);
      const existing = artistCounts.get(key);
      if (existing) {
        existing.plays += item.plays;
        if (!existing.image && item.track.image) existing.image = item.track.image;
      } else {
        artistCounts.set(key, {
          id: artist.id,
          name: artist.name,
          plays: item.plays,
          image: item.track.image ?? null,
          topTrack: item.track,
        });
      }
    }
  }

  const topArtists = [...artistCounts.values()]
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"))
    .slice(0, 5);
  const yearDays = archive.days.filter((day) => day.date.startsWith(yearPrefix) && validPlays(day.plays) > 0);
  const bestDay = yearDays.reduce<AnnualWrappedStats["bestDay"]>(
    (best, day) => !best || day.plays > best.plays ? { date: day.date, plays: day.plays } : best,
    null,
  );
  const rankings = buildWrappedRankings(months, months);

  return {
    year,
    yearLabel: String(year),
    totalPlays,
    totalMinutes: Math.max(1, Math.round(totalMinutes)),
    uniqueTracks: allTracks.size,
    uniqueArtists: artistCounts.size,
    topTracks: rankedTracks.slice(0, 5),
    topAlbums: rankWrappedAlbums(rankedTracks),
    rankings,
    queueTracks: rankedTracks.slice(0, 30).map((item) => item.track),
    topArtists,
    bestDay,
    bestMonth,
    monthBreakdown,
    sourcePlays,
    activeDays: yearDays.length,
    activeMonths: months.length,
    trackListComplete,
    sourceStatsComplete,
  };
}

/** Local calendar date: only December 31 enables the annual story. */
export function isAnnualWrappedAvailable(now: Date = new Date()): boolean {
  return now.getMonth() === 11 && now.getDate() === 31;
}

export function annualWrappedSeen(year: number): boolean {
  if (typeof window === "undefined") return true;
  try {
    return Boolean(localStorage.getItem(`${SEEN_PREFIX}${year}`));
  } catch {
    return true;
  }
}

export function markAnnualWrappedSeen(year: number): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(`${SEEN_PREFIX}${year}`, String(Date.now()));
  } catch {
    /* If storage is unavailable the annual story can still be opened manually. */
  }
}

/** Returns this year's recap once for the automatic December 31 presentation. */
export function shouldAutoShowAnnualWrapped(
  archive: ListeningArchiveSnapshot,
  now: Date = new Date(),
): AnnualWrappedStats | null {
  if (!isAnnualWrappedAvailable(now)) return null;
  const year = now.getFullYear();
  if (annualWrappedSeen(year)) return null;
  return buildAnnualWrappedStats(archive, year);
}
