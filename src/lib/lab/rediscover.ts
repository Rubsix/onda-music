/** «Redescubre»: canciones que escuchaste mucho y hace tiempo que no suenan. */
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const DAY_MS = 86_400_000;
export const REDISCOVER_GAP_MS = 30 * DAY_MS;
export const REDISCOVER_MIN_PLAYS = 3;

export interface Rediscovery {
  track: Track;
  plays: number;
  lastPlayedAt: number;
}

function grouped(entries: readonly ListeningEntry[]): Map<string, Rediscovery> {
  const byKey = new Map<string, Rediscovery>();
  for (const entry of entries) {
    if (!entry.track?.key) continue;
    const current = byKey.get(entry.track.key) ?? { track: entry.track, plays: 0, lastPlayedAt: 0 };
    current.plays++;
    current.lastPlayedAt = Math.max(current.lastPlayedAt, entry.playedAt);
    byKey.set(entry.track.key, current);
  }
  return byKey;
}

/** Las que más sonaron (3+ veces) y no suenan desde hace 30 días o más. */
export function rediscover(entries: readonly ListeningEntry[], now = Date.now(), limit = 50): Rediscovery[] {
  return [...grouped(entries).values()]
    .filter((item) => item.plays >= REDISCOVER_MIN_PLAYS && now - item.lastPlayedAt >= REDISCOVER_GAP_MS)
    .sort((a, b) => b.plays - a.plays || a.lastPlayedAt - b.lastPlayedAt)
    .slice(0, limit);
}

/** Lo que escuchabas hace un año (± `windowDays`), de lo más escuchado a lo menos. */
export function aYearAgo(entries: readonly ListeningEntry[], now = Date.now(), windowDays = 10, limit = 50): Track[] {
  const center = now - 365 * DAY_MS;
  const from = center - windowDays * DAY_MS;
  const to = center + windowDays * DAY_MS;
  return [...grouped(entries.filter((entry) => entry.playedAt >= from && entry.playedAt <= to)).values()]
    .sort((a, b) => b.plays - a.plays)
    .slice(0, limit)
    .map((item) => item.track);
}

/** «hace 5 semanas», «hace 3 meses», «hace más de un año». */
export function describeAgo(ms: number): string {
  const days = Math.floor(ms / DAY_MS);
  if (days < 14) return `hace ${Math.max(1, days)} ${days === 1 ? "día" : "días"}`;
  if (days < 60) return `hace ${Math.floor(days / 7)} semanas`;
  if (days < 365) return `hace ${Math.floor(days / 30)} meses`;
  return "hace más de un año";
}
