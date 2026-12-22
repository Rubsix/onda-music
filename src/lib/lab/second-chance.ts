import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

/**
 * «Dales otra oportunidad»: canciones de artistas que sonaron solo una o dos veces en tu
 * historial y hace más de una semana. Lo que pasó de largo, no lo que ya quemaste.
 */
export function secondChance(entries: readonly ListeningEntry[], now = Date.now(), limit = 40): Track[] {
  const artistPlays = new Map<string, number>();
  const lastByTrack = new Map<string, { track: Track; at: number; plays: number }>();
  for (const entry of entries) {
    const artist = (entry.track.artists[0]?.id ?? entry.track.artists[0]?.name ?? "").toLowerCase();
    if (artist) artistPlays.set(artist, (artistPlays.get(artist) ?? 0) + 1);
    const current = lastByTrack.get(entry.track.key) ?? { track: entry.track, at: 0, plays: 0 };
    current.plays++;
    current.at = Math.max(current.at, entry.playedAt);
    lastByTrack.set(entry.track.key, current);
  }
  const week = 7 * 86_400_000;
  const picked: Track[] = [];
  const usedArtists = new Set<string>();
  const candidates = [...lastByTrack.values()]
    .filter((item) => {
      const artist = (item.track.artists[0]?.id ?? item.track.artists[0]?.name ?? "").toLowerCase();
      return artist && (artistPlays.get(artist) ?? 0) <= 2 && item.plays <= 2 && now - item.at > week;
    })
    .sort((a, b) => b.at - a.at);
  for (const item of candidates) {
    const artist = (item.track.artists[0]?.id ?? item.track.artists[0]?.name ?? "").toLowerCase();
    if (usedArtists.has(artist)) continue; // un artista por canción: más variedad
    usedArtists.add(artist);
    picked.push(item.track);
    if (picked.length >= limit) break;
  }
  return picked;
}
