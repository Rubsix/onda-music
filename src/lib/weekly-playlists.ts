/** Lógica pura del Radar de novedades y del Descubrimiento semanal. */

import { songIdentity } from "@/lib/radio-sources";
import { toTrack, type SpAlbumLite, type SpTrack, type Track } from "@/lib/types";

/** Lunes (local) de la semana de `date`, como AAAA-MM-DD: cambia cada lunes. */
export function weekKey(date: Date): string {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (monday.getDay() + 6) % 7; // 0 = lunes
  monday.setDate(monday.getDate() - offset);
  const y = monday.getFullYear();
  const m = String(monday.getMonth() + 1).padStart(2, "0");
  const d = String(monday.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface RadarAlbum extends SpAlbumLite {
  album_type?: string;
  release_date?: string;
  tracks?: { items?: SpTrack[] };
}

const DAY = 24 * 60 * 60 * 1000;

/** Lanzamientos recientes y únicos (14 días; si hay pocos, hasta 28). */
export function recentReleases(albums: readonly RadarAlbum[], now: number, minimum = 6): RadarAlbum[] {
  const unique = new Map<string, RadarAlbum>();
  for (const album of albums) {
    if (!album?.id || unique.has(album.id)) continue;
    // Spotify a veces da solo el año: no sirve para saber si es reciente.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(album.release_date ?? "")) continue;
    unique.set(album.id, album);
  }
  const dated = Array.from(unique.values())
    .map((album) => ({ album, at: Date.parse(`${album.release_date}T12:00:00`) }))
    .filter(({ at }) => Number.isFinite(at) && at <= now + DAY)
    .sort((a, b) => b.at - a.at);
  const within = (days: number) => dated.filter(({ at }) => now - at <= days * DAY).map(({ album }) => album);
  const twoWeeks = within(14);
  return twoWeeks.length >= minimum ? twoWeeks : within(28);
}

/**
 * Canciones del Radar: de cada single entran todas (suelen ser 1–3) y de
 * cada álbum las 3 primeras, sin repetir canción y alternando artistas.
 */
export function radarTracks(albums: readonly RadarAlbum[], max = 40): Track[] {
  const perAlbum = albums.map((album) => {
    const items = album.tracks?.items ?? [];
    const take = album.album_type === "single" ? items.slice(0, 4) : items.slice(0, 3);
    return take.map((item) => toTrack(item, album));
  });
  const out: Track[] = [];
  const seen = new Set<string>();
  // Round-robin: una de cada lanzamiento por vuelta.
  for (let round = 0; out.length < max && perAlbum.some((list) => list.length > round); round++) {
    for (const list of perAlbum) {
      const track = list[round];
      if (!track || out.length >= max) continue;
      const id = songIdentity(track);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ ...track, isRecommended: true, recommendBadge: "Novedad" });
    }
  }
  return out;
}

/** Descubrimiento semanal: no repite lo de hoy en Descubrimientos diarios. */
export function weeklyDiscoveryTracks(candidates: readonly Track[], daily: readonly Track[], max = 30): Track[] {
  const exclude = new Set(daily.map(songIdentity));
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of candidates) {
    const id = songIdentity(track);
    if (exclude.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ ...track, isRecommended: true, recommendBadge: "Descubrimiento semanal" });
    if (out.length >= max) break;
  }
  return out;
}
