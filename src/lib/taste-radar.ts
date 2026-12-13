import type { ListeningEntry } from "@/lib/listening-history";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import { buildListeningStats, type ArtistPlayCount, type TrackPlayCount } from "@/lib/listening-stats";
import type { TasteArtistDiscovery } from "@/lib/taste-profile";

export type TasteRadarPeriod = "week" | "month";

export interface TasteRadarSummary {
  period: TasteRadarPeriod;
  startAt: number;
  endAt: number;
  label: string;
  totalPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  activeDays: number;
  topTracks: TrackPlayCount[];
  topArtists: ArtistPlayCount[];
  newArtists: TasteArtistDiscovery[];
}

function periodStart(period: TasteRadarPeriod, now: Date): Date {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === "month") {
    start.setDate(1);
    return start;
  }
  // Semana local de lunes a domingo.
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return start;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function periodLabel(start: Date, now: Date, period: TasteRadarPeriod): string {
  const format = new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" });
  if (period === "month") {
    return new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(start);
  }
  return `${format.format(start)} – ${format.format(now)}`;
}

/** Builds a private weekly/monthly taste snapshot from ONDA's local listen log. */
export function buildTasteRadar(
  entries: ListeningEntry[],
  discoveries: TasteArtistDiscovery[],
  period: TasteRadarPeriod,
  now = new Date(),
  archive?: ListeningArchiveSnapshot,
): TasteRadarSummary {
  const start = periodStart(period, now);
  const startAt = start.getTime();
  const endAt = now.getTime();
  const inPeriod = entries.filter((entry) =>
    Number.isFinite(entry.playedAt) && entry.playedAt >= startAt && entry.playedAt <= endAt,
  );
  const stats = buildListeningStats(inPeriod);
  let totalPlays = stats.totalPlays;
  let activeDays = stats.activeDays;
  if (archive) {
    const startKey = localDateKey(start);
    const endKey = localDateKey(now);
    const days = archive.days.filter((day) => day.date >= startKey && day.date <= endKey && day.plays > 0);
    if (days.length > 0) {
      totalPlays = days.reduce((sum, day) => sum + day.plays, 0);
      activeDays = days.length;
    }
    if (period === "month") {
      const month = archive.months.find((item) => item.month === startKey.slice(0, 7));
      if (month) totalPlays = month.plays;
    }
  }
  const newArtists = discoveries
    .filter((artist) => artist.firstListenedAt >= startAt && artist.firstListenedAt <= endAt)
    .sort((a, b) => b.firstListenedAt - a.firstListenedAt);

  return {
    period,
    startAt,
    endAt,
    label: periodLabel(start, now, period),
    totalPlays,
    uniqueTracks: stats.uniqueTracks,
    uniqueArtists: stats.uniqueArtists,
    activeDays,
    topTracks: stats.topTracks.slice(0, 10),
    topArtists: stats.topArtists.slice(0, 10),
    newArtists,
  };
}
