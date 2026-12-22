import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

/** «Tus números»: racha, hoy, esta semana frente a la anterior y artistas nuevos. Todo local. */
export interface MusicPulse {
  /** Días seguidos con música, contando hoy (o ayer si hoy aún no suena nada). */
  streak: number;
  /** La racha más larga del historial. */
  bestStreak: number;
  todayMinutes: number;
  todayPlays: number;
  weekMinutes: number;
  lastWeekMinutes: number;
  /** Cambio frente a la semana anterior, en %, o null si la anterior estuvo vacía. */
  weekChange: number | null;
  /** Artistas que escuchaste por primera vez en los últimos 30 días. */
  newArtists: string[];
  /** La canción que más se repite hoy. */
  todayTop: { track: Track; plays: number } | null;
}

const DAY = 86_400_000;
const FALLBACK_MS = 3.5 * 60_000;

function dayKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

const minutesOf = (entry: ListeningEntry) => (entry.track.durationMs > 0 ? entry.track.durationMs : FALLBACK_MS) / 60_000;

export function musicPulse(entries: readonly ListeningEntry[], now = Date.now()): MusicPulse {
  const days = new Set(entries.map((entry) => dayKey(entry.playedAt)));
  const today = startOfDay(now);

  // Racha actual: hacia atrás desde hoy (o desde ayer, para no romperla temprano en la mañana).
  let cursor = days.has(dayKey(today)) ? today : today - DAY;
  let streak = 0;
  while (days.has(dayKey(cursor + DAY / 2))) { streak++; cursor -= DAY; }

  // Racha más larga: recorre los días ordenados.
  const sortedDays = [...new Set(entries.map((entry) => startOfDay(entry.playedAt)))].sort((a, b) => a - b);
  let bestStreak = 0, run = 0, previous = -Infinity;
  for (const day of sortedDays) {
    // 20-28 h entre días seguidos absorbe los cambios de horario.
    run = day - previous > DAY * 0.8 && day - previous < DAY * 1.2 ? run + 1 : 1;
    bestStreak = Math.max(bestStreak, run);
    previous = day;
  }
  bestStreak = Math.max(bestStreak, streak);

  const weekStart = today - 6 * DAY;
  const lastWeekStart = weekStart - 7 * DAY;
  let todayMinutes = 0, todayPlays = 0, weekMinutes = 0, lastWeekMinutes = 0;
  const todayCounts = new Map<string, { track: Track; plays: number }>();
  const firstSeen = new Map<string, { name: string; at: number }>();
  for (const entry of entries) {
    const minutes = minutesOf(entry);
    if (entry.playedAt >= today && entry.playedAt <= now) {
      todayMinutes += minutes;
      todayPlays++;
      const current = todayCounts.get(entry.track.key) ?? { track: entry.track, plays: 0 };
      current.plays++;
      todayCounts.set(entry.track.key, current);
    }
    if (entry.playedAt >= weekStart && entry.playedAt <= now) weekMinutes += minutes;
    else if (entry.playedAt >= lastWeekStart && entry.playedAt < weekStart) lastWeekMinutes += minutes;
    for (const artist of entry.track.artists) {
      const id = (artist.id ?? artist.name).toLowerCase();
      const seen = firstSeen.get(id);
      if (!seen || entry.playedAt < seen.at) firstSeen.set(id, { name: artist.name, at: entry.playedAt });
    }
  }
  const oldest = entries.reduce((min, entry) => Math.min(min, entry.playedAt), Infinity);
  // Si todo el historial cabe en 30 días, «nuevo» no significa nada: no se muestra.
  const newArtists = now - oldest > 45 * DAY
    ? [...firstSeen.values()].filter((item) => item.at >= now - 30 * DAY).sort((a, b) => b.at - a.at).map((item) => item.name)
    : [];
  const todayTop = [...todayCounts.values()].sort((a, b) => b.plays - a.plays)[0] ?? null;
  return {
    streak,
    bestStreak,
    todayMinutes: Math.round(todayMinutes),
    todayPlays,
    weekMinutes: Math.round(weekMinutes),
    lastWeekMinutes: Math.round(lastWeekMinutes),
    weekChange: lastWeekMinutes > 0 ? Math.round(((weekMinutes - lastWeekMinutes) / lastWeekMinutes) * 100) : null,
    newArtists,
    todayTop: todayTop && todayTop.plays >= 2 ? todayTop : null,
  };
}
