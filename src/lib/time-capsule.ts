/** Cápsula del tiempo: lo que más escuchabas en un mes pasado. */

import type { ListeningArchiveMonth } from "@/lib/listening-archive";
import type { Track } from "@/lib/types";

export const TIME_CAPSULE_SIZE = 30;

export interface TimeCapsule {
  month: string;
  /** «Hace 1 año · marzo de 2025». */
  label: string;
  plays: number;
  tracks: Track[];
}

function monthsBetween(from: string, to: Date): number {
  const [y, m] = from.split("-").map(Number);
  return (to.getFullYear() - y) * 12 + (to.getMonth() + 1 - m);
}

function agoLabel(months: number): string {
  if (months === 12) return "Hace 1 año";
  if (months > 12 && months % 12 === 0) return `Hace ${months / 12} años`;
  return months === 1 ? "Hace 1 mes" : `Hace ${months} meses`;
}

function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 15).toLocaleDateString("es", { month: "long", year: "numeric" });
}

/** Meses pasados con suficientes canciones distintas, del más antiguo marcado al más reciente. */
export function timeCapsules(months: readonly ListeningArchiveMonth[] | undefined, now: Date, minTracks = 8): TimeCapsule[] {
  return (months ?? [])
    .filter((month) => /^\d{4}-\d{2}$/.test(month.month) && monthsBetween(month.month, now) >= 1)
    .filter((month) => (month.tracks?.length ?? 0) >= minTracks)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((month) => {
      const ago = monthsBetween(month.month, now);
      return {
        month: month.month,
        label: `${agoLabel(ago)} · ${monthName(month.month)}`,
        plays: month.plays,
        tracks: month.tracks.slice(0, TIME_CAPSULE_SIZE).map((entry) => entry.track),
      };
    });
}

/** Sugerida al abrir: la de hace un año si existe; si no, la más antigua. */
export function suggestedCapsule(capsules: readonly TimeCapsule[], now: Date): TimeCapsule | null {
  return capsules.find((capsule) => monthsBetween(capsule.month, now) === 12) ?? capsules[0] ?? null;
}
