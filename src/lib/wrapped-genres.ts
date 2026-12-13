import type { WrappedMonthBreakdown } from "@/lib/wrapped-rankings";
import type { Track } from "@/lib/types";

export interface WrappedGenreArtist {
  /** Artist IDs from the archive use the `id:<spotify-id>` form. */
  id: string;
  name: string;
  plays: number;
  image?: string | null;
  monthly?: WrappedMonthBreakdown[];
  /** Period tracks used to build a personal, genre-matched listening queue. */
  tracks?: readonly { track: Track; plays: number }[];
}

export interface WrappedGenreCount {
  id: string;
  name: string;
  plays: number;
  artistCount: number;
  image: string | null;
  artistIds: string[];
  monthly: WrappedMonthBreakdown[];
}

interface MutableGenreCount {
  id: string;
  name: string;
  plays: number;
  image: string | null;
  artists: Set<string>;
  monthly: Map<string, { label: string; plays: number }>;
}

function normalizeGenre(value: string): string {
  return value.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Builds a listening-weighted genre ranking from the cached genre labels for
 * Spotify artists. A collaborator contributes one listen per track play, and
 * duplicate genre labels from the same artist are counted only once.
 */
export function rankWrappedGenres(
  artists: readonly WrappedGenreArtist[],
  genresForArtist: (spotifyArtistId: string) => string[] | undefined,
  limit = 20,
): WrappedGenreCount[] {
  const counts = new Map<string, MutableGenreCount>();
  for (const artist of artists) {
    if (!artist.id.startsWith("id:") || !Number.isFinite(artist.plays) || artist.plays <= 0) continue;
    const artistId = artist.id.slice(3);
    if (!artistId) continue;
    const genres = genresForArtist(artistId);
    if (!genres?.length) continue;
    const seen = new Set<string>();
    for (const rawGenre of genres) {
      if (typeof rawGenre !== "string") continue;
      const name = rawGenre.trim();
      const id = normalizeGenre(name);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const current = counts.get(id) ?? {
        id,
        name,
        plays: 0,
        image: null,
        artists: new Set<string>(),
        monthly: new Map<string, { label: string; plays: number }>(),
      };
      current.plays += artist.plays;
      current.artists.add(artistId);
      current.image ||= artist.image ?? null;
      for (const month of artist.monthly ?? []) {
        if (!Number.isFinite(month.plays) || month.plays <= 0) continue;
        const saved = current.monthly.get(month.month) ?? { label: month.label, plays: 0 };
        saved.plays += month.plays;
        current.monthly.set(month.month, saved);
      }
      counts.set(id, current);
    }
  }

  return [...counts.values()]
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"))
    .slice(0, Math.max(0, limit))
    .map((item) => ({
      id: item.id,
      name: item.name,
      plays: item.plays,
      artistCount: item.artists.size,
      image: item.image,
      artistIds: [...item.artists],
      monthly: [...item.monthly.entries()]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([month, value]) => ({ month, label: value.label, plays: value.plays })),
    }));
}

/** Return a bounded, play-ranked queue from the user's own tracks by genre. */
export function tracksForWrappedGenre(
  genre: Pick<WrappedGenreCount, "artistIds">,
  artists: readonly WrappedGenreArtist[],
  limit = 50,
): Track[] {
  const genreArtistIds = new Set(genre.artistIds);
  const candidates = new Map<string, { track: Track; plays: number }>();
  for (const artist of artists) {
    if (!artist.id.startsWith("id:")) continue;
    const artistId = artist.id.slice(3);
    if (!genreArtistIds.has(artistId)) continue;
    for (const item of artist.tracks ?? []) {
      if (!item.track?.key || !Number.isFinite(item.plays) || item.plays <= 0) continue;
      const previous = candidates.get(item.track.key);
      // A collaboration may appear under multiple artists; keep one queue row.
      if (!previous || item.plays > previous.plays) candidates.set(item.track.key, item);
    }
  }
  return [...candidates.values()]
    .sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"))
    .slice(0, Math.max(0, Math.floor(limit)))
    .map(({ track }) => track);
}
