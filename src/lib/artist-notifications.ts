import type { SpAlbumLite, SpArtist } from "@/lib/types";

export const ARTIST_RELEASE_LOOKBACK_DAYS = 365;

export interface ArtistReleaseCandidate {
  artist: SpArtist;
  album: SpAlbumLite;
}

export interface ArtistReleaseUpdate extends ArtistReleaseCandidate {
  releaseTimestamp: number;
}

export type ArtistReleaseType = "album" | "ep" | "single";

export function getArtistReleaseType(album: SpAlbumLite): ArtistReleaseType {
  const albumType = album.album_type?.toLowerCase();
  const tracks = album.total_tracks;
  if (albumType === "ep") return "ep";
  if (typeof tracks === "number" && tracks > 0 && tracks <= 6) {
    return tracks <= 2 ? "single" : "ep";
  }
  return albumType === "single" ? "single" : "album";
}

/** Parses Spotify's year, year-month, or full-date release formats in UTC. */
export function getReleaseTimestamp(releaseDate?: string): number | null {
  if (!releaseDate) return null;
  const value = releaseDate.trim();
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (match) {
    const year = Number(match[1]);
    const month = match[2] ? Number(match[2]) : 1;
    const day = match[3] ? Number(match[3]) : 1;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const timestamp = Date.UTC(year, month - 1, day);
    const date = new Date(timestamp);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return timestamp;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** Filters and orders recent studio albums, EPs, and singles from followed artists. */
export function filterRecentArtistUpdates(
  releases: ArtistReleaseCandidate[],
  now = Date.now(),
  lookbackDays = ARTIST_RELEASE_LOOKBACK_DAYS,
): ArtistReleaseUpdate[] {
  const cutoff = now - lookbackDays * 24 * 60 * 60 * 1000;
  const seen = new Set<string>();
  const recent: ArtistReleaseUpdate[] = [];

  for (const { artist, album } of releases) {
    if (!artist.id || !album.id || !album.name) continue;
    const albumType = album.album_type?.toLowerCase();
    if (albumType && !["album", "single", "ep"].includes(albumType)) continue;

    const releaseTimestamp = getReleaseTimestamp(album.release_date);
    if (releaseTimestamp === null || releaseTimestamp < cutoff || releaseTimestamp > now) continue;

    const key = `${artist.id}:${album.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push({ artist, album, releaseTimestamp });
  }

  recent.sort((a, b) => b.releaseTimestamp - a.releaseTimestamp || a.artist.name.localeCompare(b.artist.name));

  return recent;
}
