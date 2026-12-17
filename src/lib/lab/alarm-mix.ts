import { slotFavorites } from "@/lib/daylist";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

/**
 * Canciones del despertador sacadas de TU historial: primero lo que sueles escuchar a esa
 * hora (como la daylist), luego lo que más repites en general. Antes salía de una búsqueda
 * («buenos días música»), que traía canciones infantiles y religiosas que no reconoces.
 */
export function alarmMix(history: readonly ListeningEntry[], hour: number, minute: number, now: Date, limit = 25): Track[] {
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  const slot = slotFavorites([...history], at).tracks;
  const counts = new Map<string, { track: Track; plays: number }>();
  for (const entry of history) {
    const current = counts.get(entry.track.key);
    counts.set(entry.track.key, { track: entry.track, plays: (current?.plays ?? 0) + 1 });
  }
  const mostPlayed = [...counts.values()].sort((a, b) => b.plays - a.plays).map((item) => item.track);
  const out: Track[] = [];
  const seen = new Set<string>();
  for (const track of [...slot, ...mostPlayed]) {
    if (!track?.key || seen.has(track.key)) continue;
    seen.add(track.key);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

/** Momento en que sonará: `dayOffset` 0 = hoy, 1 = mañana, 2 = pasado mañana; null = la próxima vez. */
export function alarmMoment(now: Date, hour: number, minute: number, dayOffset: number | null): Date {
  const at = new Date(now);
  at.setHours(hour, minute, 0, 0);
  if (dayOffset === null) {
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    return at;
  }
  at.setDate(at.getDate() + dayOffset);
  return at;
}

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** «mañana jueves 17 a las 6:00 · en 8 h 45 min». */
export function describeAlarm(at: Date, now: Date): string {
  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  const day = days === 0 ? "hoy" : days === 1 ? "mañana" : days === 2 ? "pasado mañana" : "el";
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  const totalMin = Math.max(0, Math.round((at.getTime() - now.getTime()) / 60_000));
  const left = totalMin >= 60 ? `${Math.floor(totalMin / 60)} h ${totalMin % 60} min` : `${totalMin} min`;
  return `${day} ${WEEKDAYS[at.getDay()]} ${at.getDate()} a las ${time} · en ${left}`;
}
