import type { SpTrack } from "@/lib/types";

export type SpotifyTopTracksRange = "long_term" | "medium_term" | "short_term";

const RANGE_WEIGHT: Record<SpotifyTopTracksRange, number> = {
  long_term: 1,
  medium_term: 0.72,
  short_term: 0.5,
};

/**
 * Mezcla los rankings de afinidad de Spotify (largo, medio y corto plazo).
 * La API publica como máximo 50 pistas por periodo; unir los tres periodos
 * permite construir una lista más amplia sin repetir canciones.
 */
export function mergeSpotifyTopTrackRanges(
  ranges: Partial<Record<SpotifyTopTracksRange, SpTrack[]>>,
  limit = 100,
): SpTrack[] {
  const ranked = new Map<string, { track: SpTrack; score: number; order: number }>();
  let order = 0;

  for (const range of ["long_term", "medium_term", "short_term"] as const) {
    const tracks = ranges[range] ?? [];
    const weight = RANGE_WEIGHT[range];
    tracks.forEach((track, index) => {
      const id = track?.id ?? track?.uri;
      if (!id || !track?.name || !/^spotify:track:/.test(track.uri ?? "")) return;
      const score = (tracks.length - index) * weight;
      const existing = ranked.get(id);
      if (existing) {
        existing.score += score;
      } else {
        ranked.set(id, { track, score, order: order++ });
      }
    });
  }

  return [...ranked.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, Math.max(0, Math.min(100, Math.floor(limit))))
    .map((entry) => entry.track);
}
