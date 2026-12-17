/** «Tu reloj musical»: a qué hora y qué días escuchas, y qué suena en cada parte del día. */
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"] as const;

export const DAYPARTS = [
  { id: "madrugada", label: "Madrugada", from: 0, to: 6 },
  { id: "manana", label: "Mañana", from: 6, to: 12 },
  { id: "tarde", label: "Tarde", from: 12, to: 19 },
  { id: "noche", label: "Noche", from: 19, to: 24 },
] as const;

export type DaypartId = (typeof DAYPARTS)[number]["id"];

export function daypartOf(hour: number): DaypartId {
  return (DAYPARTS.find((part) => hour >= part.from && hour < part.to) ?? DAYPARTS[0]).id;
}

export interface DaypartSummary {
  id: DaypartId;
  label: string;
  plays: number;
  topArtist: string | null;
  tracks: Track[];
}

export interface MusicClock {
  /** 7 filas (lunes a domingo) × 24 horas. */
  grid: number[][];
  max: number;
  total: number;
  peakHour: number | null;
  peakDay: number | null;
  dayparts: DaypartSummary[];
}

/** Lunes = 0 … domingo = 6. */
export function weekdayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

/**
 * Se calcula con los últimos 90 días (tus hábitos de ahora); si hay muy poco, con todo.
 */
export function musicClock(entries: readonly ListeningEntry[], now = Date.now(), recentDays = 90): MusicClock {
  const recent = entries.filter((entry) => now - entry.playedAt <= recentDays * 86_400_000);
  const source = recent.length >= 30 ? recent : entries;
  const grid = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const hours = Array<number>(24).fill(0);
  const days = Array<number>(7).fill(0);
  const parts = new Map<DaypartId, { plays: number; artists: Map<string, number>; tracks: Map<string, { track: Track; plays: number }> }>();
  for (const entry of source) {
    const date = new Date(entry.playedAt);
    const hour = date.getHours();
    const day = weekdayIndex(date);
    grid[day][hour]++;
    hours[hour]++;
    days[day]++;
    const id = daypartOf(hour);
    const part = parts.get(id) ?? { plays: 0, artists: new Map(), tracks: new Map() };
    part.plays++;
    const artist = entry.track.artists[0]?.name;
    if (artist) part.artists.set(artist, (part.artists.get(artist) ?? 0) + 1);
    const track = part.tracks.get(entry.track.key) ?? { track: entry.track, plays: 0 };
    track.plays++;
    part.tracks.set(entry.track.key, track);
    parts.set(id, part);
  }
  const top = (values: number[]) => {
    const best = Math.max(...values);
    return best > 0 ? values.indexOf(best) : null;
  };
  return {
    grid,
    max: Math.max(0, ...grid.flat()),
    total: source.length,
    peakHour: top(hours),
    peakDay: top(days),
    dayparts: DAYPARTS.map((part) => {
      const found = parts.get(part.id);
      const topArtist = found ? [...found.artists.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null : null;
      const tracks = found ? [...found.tracks.values()].sort((a, b) => b.plays - a.plays).slice(0, 50).map((item) => item.track) : [];
      return { id: part.id, label: part.label, plays: found?.plays ?? 0, topArtist, tracks };
    }),
  };
}

export function formatHour(hour: number): string {
  const suffix = hour < 12 ? "a. m." : "p. m.";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve} ${suffix}`;
}
