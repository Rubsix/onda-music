import type { ListeningArchiveDay, ListeningArchiveMonth, ListeningArchivePlaylistCount, ListeningArchiveTrackCount } from "@/lib/listening-archive";
import { artistLine, type Track } from "@/lib/types";

export interface WrappedArtistCount {
  id: string;
  name: string;
  plays: number;
  image: string | null;
  topTrack: Track | null;
}

export interface WrappedAlbumCount {
  id: string;
  name: string;
  artist: string;
  plays: number;
  image: string | null;
  topTrack: Track | null;
}

/** Ranks albums using the archived track metadata; albums without metadata are omitted. */
export function rankWrappedAlbums(items: readonly ListeningArchiveTrackCount[]): WrappedAlbumCount[] {
  const albums = new Map<string, { album: WrappedAlbumCount; topTrackPlays: number }>();
  for (const { track, plays: rawPlays } of items) {
    const name = track.album?.name?.trim();
    if (!name) continue;
    const plays = Number.isFinite(rawPlays) ? Math.max(0, rawPlays) : 0;
    if (plays === 0) continue;
    const artist = artistLine(track) || "Artista desconocido";
    const id = track.album?.id
      ? `id:${track.album.id}`
      : `name:${normalize(name)}:${normalize(artist)}`;
    const existing = albums.get(id);
    if (existing) {
      existing.album.plays += plays;
      if (!existing.album.image && track.image) existing.album.image = track.image;
      if (plays > existing.topTrackPlays) {
        existing.album.topTrack = track;
        existing.topTrackPlays = plays;
      }
    } else {
      albums.set(id, {
        album: { id, name, artist, plays, image: track.image ?? null, topTrack: track },
        topTrackPlays: plays,
      });
    }
  }
  return [...albums.values()]
    .map(({ album }) => album)
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"));
}

export interface MonthlyListeningWrapped {
  month: string;
  totalPlays: number;
  uniqueTracks: number;
  uniqueArtists: number;
  activeDays: number;
  averagePlaysPerActiveDay: number;
  trackListComplete: boolean;
  sourceStatsComplete: boolean;
  timeStatsAvailable: boolean;
  busiestDay: ListeningArchiveDay | null;
  /** Full monthly rankings; UI can show a short highlight without truncating the statistics. */
  topTracks: ListeningArchiveTrackCount[];
  topArtists: WrappedArtistCount[];
  topAlbums: WrappedAlbumCount[];
  /** Playlist plays are attributed to the month of each recorded listen. */
  topPlaylists: ListeningArchivePlaylistCount[];
  playlistStatsComplete: boolean;
}

/** Builds a monthly recap from the full monthly archive, not the recent-history window. */
export type WrappedSourceFilter = "all" | "spotify" | "youtube";

function trackSource(track: ListeningArchiveTrackCount["track"]): "spotify" | "youtube" {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId)) ? "youtube" : "spotify";
}

export function buildMonthlyListeningWrapped(
  month: ListeningArchiveMonth | undefined,
  archiveDays: ListeningArchiveDay[],
  source: WrappedSourceFilter = "all",
): MonthlyListeningWrapped {
  const monthKey = month?.month ?? "";
  const allTracks = month?.tracks ?? [];
  const tracks = source === "all" ? allTracks : allTracks.filter(({ track }) => trackSource(track) === source);
  const timeStatsAvailable = source === "all";
  const days = timeStatsAvailable && monthKey
    ? archiveDays.filter((day) => day.date.startsWith(`${monthKey}-`) && day.plays > 0)
    : [];
  const artists = new Map<string, WrappedArtistCount>();
  const artistTopTrackPlays = new Map<string, number>();

  for (const { track, plays } of tracks) {
    const credits = track.artists?.length > 0
      ? track.artists
      : [{ id: null, name: artistLine(track) || "Artista desconocido" }];
    const seenOnTrack = new Set<string>();
    for (const artist of credits) {
      if (!artist?.name) continue;
      const id = artist.id ? `id:${artist.id}` : `name:${normalize(artist.name)}`;
      if (seenOnTrack.has(id)) continue;
      seenOnTrack.add(id);
      const existing = artists.get(id);
      if (existing) {
        existing.plays += plays;
        if (!existing.image && track.image) existing.image = track.image;
        if (plays > (artistTopTrackPlays.get(id) ?? -1)) {
          existing.topTrack = track;
          artistTopTrackPlays.set(id, plays);
        }
      } else {
        artists.set(id, { id, name: artist.name, plays, image: track.image ?? null, topTrack: track });
        artistTopTrackPlays.set(id, plays);
      }
    }
  }

  const topTracks = [...tracks].sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"));
  const topArtists = Array.from(artists.values()).sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"));
  const topAlbums = rankWrappedAlbums(topTracks);
  const topPlaylists = [...(month?.playlistPlays ?? [])]
    .filter((playlist) => playlist.id && playlist.name.trim() && Number.isFinite(playlist.plays) && playlist.plays > 0)
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"));
  const busiestDay = days.reduce<ListeningArchiveDay | null>(
    (best, day) => !best || day.plays > best.plays ? day : best,
    null,
  );
  const sourceTrackPlays = tracks.reduce((sum, item) => sum + item.plays, 0);
  const totalPlays = source === "all"
    ? month?.plays ?? days.reduce((sum, day) => sum + day.plays, 0)
    : month?.sourcePlays?.[source] ?? sourceTrackPlays;
  const sourceStatsComplete = source === "all"
    ? true
    : month?.sourceStatsComplete ?? month?.trackListComplete ?? true;

  return {
    month: monthKey,
    totalPlays,
    uniqueTracks: tracks.length,
    uniqueArtists: artists.size,
    activeDays: days.length,
    averagePlaysPerActiveDay: days.length > 0 ? totalPlays / days.length : 0,
    trackListComplete: month?.trackListComplete ?? true,
    sourceStatsComplete,
    timeStatsAvailable,
    busiestDay,
    topTracks,
    topArtists,
    topAlbums,
    topPlaylists,
    playlistStatsComplete: month?.playlistStatsComplete === true,
  };
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
