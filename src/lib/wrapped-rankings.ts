import type { ListeningArchiveMonth, ListeningArchiveTrackCount } from "@/lib/listening-archive";
import { artistLine, type Track } from "@/lib/types";

export interface WrappedMonthBreakdown {
  month: string;
  label: string;
  plays: number;
}

export interface WrappedRankedTrack {
  id: string;
  track: Track;
  plays: number;
  monthly: WrappedMonthBreakdown[];
}

export interface WrappedRankedArtist {
  id: string;
  name: string;
  plays: number;
  image: string | null;
  topTrack: Track | null;
  tracks: WrappedRankedTrack[];
  monthly: WrappedMonthBreakdown[];
}

export interface WrappedRankedAlbum {
  id: string;
  name: string;
  artist: string;
  plays: number;
  image: string | null;
  topTrack: Track | null;
  tracks: WrappedRankedTrack[];
  monthly: WrappedMonthBreakdown[];
}

export interface WrappedRankedPlaylist {
  id: string;
  name: string;
  image: string | null;
  plays: number;
  monthly: WrappedMonthBreakdown[];
}

export interface WrappedRankingSet {
  playlists: WrappedRankedPlaylist[];
  /** Distinct playlists with recorded playback in the requested period, before the TOP 20 cap. */
  playlistCount: number;
  songs: WrappedRankedTrack[];
  albums: WrappedRankedAlbum[];
  artists: WrappedRankedArtist[];
  /** Legacy listens and non-playlist contexts may make playlist totals partial. */
  playlistStatsComplete: boolean;
  /** Playlist counts are kept source-agnostic, even when the story filters songs. */
  playlistCountsUseAllSources: boolean;
}

interface MutableTrack {
  track: Track;
  plays: number;
  monthly: Map<string, number>;
}

interface MutableNamedRank {
  id: string;
  name: string;
  plays: number;
  image: string | null;
  monthly: Map<string, number>;
  tracks: Map<string, WrappedRankedTrack>;
  topTrack: Track | null;
  topTrackPlays: number;
  artist?: string;
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function monthLabel(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return month;
  return new Intl.DateTimeFormat("es-CO", { month: "short", year: "2-digit" })
    .format(new Date(year, monthNumber - 1, 1))
    .replace(/\.$/, "");
}

function sourceForTrack(track: Track): "spotify" | "youtube" {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId)) ? "youtube" : "spotify";
}

function isAllowedSource(track: Track, source: "all" | "spotify" | "youtube"): boolean {
  return source === "all" || sourceForTrack(track) === source;
}

function monthRows(counts: Map<string, number>): WrappedMonthBreakdown[] {
  return [...counts.entries()]
    .filter(([, plays]) => Number.isFinite(plays) && plays > 0)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, plays]) => ({ month, label: monthLabel(month), plays }));
}

function addMonth(counts: Map<string, number>, month: string, plays: number): void {
  if (plays <= 0) return;
  counts.set(month, (counts.get(month) ?? 0) + plays);
}

function trackCounts(months: readonly ListeningArchiveMonth[], source: "all" | "spotify" | "youtube"): Map<string, MutableTrack> {
  const counts = new Map<string, MutableTrack>();
  for (const month of months) {
    for (const item of month.tracks) {
      if (!item.track?.key || item.plays <= 0 || !isAllowedSource(item.track, source)) continue;
      const current = counts.get(item.track.key);
      if (current) {
        current.plays += item.plays;
        current.track = item.track;
        addMonth(current.monthly, month.month, item.plays);
      } else {
        counts.set(item.track.key, {
          track: item.track,
          plays: item.plays,
          monthly: new Map([[month.month, item.plays]]),
        });
      }
    }
  }
  return counts;
}

function rankedTrack(item: MutableTrack): WrappedRankedTrack {
  return { id: item.track.key, track: item.track, plays: item.plays, monthly: monthRows(item.monthly) };
}

function albumKey(track: Track): string | null {
  const name = track.album?.name?.trim();
  if (!name) return null;
  const artist = artistLine(track) || "Artista desconocido";
  return track.album?.id
    ? `id:${track.album.id}`
    : `name:${normalize(name)}:${normalize(artist)}`;
}

function creditArtists(track: Track): { id: string; name: string }[] {
  const artists = track.artists?.filter((artist) => artist?.name?.trim()) ?? [];
  if (artists.length === 0) {
    const name = artistLine(track) || "Artista desconocido";
    return [{ id: `name:${normalize(name)}`, name }];
  }
  const seen = new Set<string>();
  return artists.flatMap((artist) => {
    const id = artist.id ? `id:${artist.id}` : `name:${normalize(artist.name)}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, name: artist.name.trim() }];
  });
}

function accumulateNamedRanks(
  tracks: Iterable<WrappedRankedTrack>,
  kind: "artist" | "album",
): Map<string, MutableNamedRank> {
  const ranks = new Map<string, MutableNamedRank>();
  for (const item of tracks) {
    const entities = kind === "artist"
      ? creditArtists(item.track)
      : (() => {
          const key = albumKey(item.track);
          return key && item.track.album?.name
            ? [{ id: key, name: item.track.album.name.trim() }]
            : [];
        })();
    for (const entity of entities) {
      const existing = ranks.get(entity.id) ?? {
        id: entity.id,
        name: entity.name,
        plays: 0,
        image: null,
        monthly: new Map<string, number>(),
        tracks: new Map<string, WrappedRankedTrack>(),
        topTrack: null,
        topTrackPlays: -1,
      };
      existing.plays += item.plays;
      if (kind === "album") existing.artist = artistLine(item.track) || "Artista desconocido";
      if (!existing.image && item.track.image) existing.image = item.track.image;
      if (item.plays > existing.topTrackPlays) {
        existing.topTrack = item.track;
        existing.topTrackPlays = item.plays;
      }
      existing.tracks.set(item.id, item);
      for (const month of item.monthly) addMonth(existing.monthly, month.month, month.plays);
      ranks.set(entity.id, existing);
    }
  }
  return ranks;
}

function namedRows(
  ranks: Map<string, MutableNamedRank>,
  limit: number,
  kind: "artist" | "album",
): (WrappedRankedArtist | WrappedRankedAlbum)[] {
  return [...ranks.values()]
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"))
    .slice(0, limit)
    .map((item) => {
      const tracks = [...item.tracks.values()].sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"));
      const shared = {
        id: item.id,
        name: item.name,
        plays: item.plays,
        image: item.image,
        topTrack: item.topTrack,
        tracks,
        monthly: monthRows(item.monthly),
      };
      if (kind === "album") {
        return { ...shared, artist: item.artist ?? "Artista desconocido" };
      }
      return shared;
    });
}

/**
 * Builds usable TOP 20 lists for a month or year. The first month set controls
 * rank totals; all saved months provide the expandable monthly breakdown.
 */
export function buildWrappedRankings(
  allMonths: readonly ListeningArchiveMonth[],
  periodMonths: readonly ListeningArchiveMonth[],
  source: "all" | "spotify" | "youtube" = "all",
): WrappedRankingSet {
  const periodTracks = trackCounts(periodMonths, source);
  const periodRankedTracks = [...periodTracks.values()]
    .sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO"))
    .map(rankedTrack);
  const songs = periodRankedTracks.slice(0, 20);
  const artists = namedRows(accumulateNamedRanks(periodRankedTracks, "artist"), 20, "artist") as WrappedRankedArtist[];
  const albums = namedRows(accumulateNamedRanks(periodRankedTracks, "album"), 20, "album") as WrappedRankedAlbum[];

  // Only retain archive-wide monthly counts for entities that appear in one of
  // the visible TOP 20s. Avoid materializing every historical track and its
  // month map (the old path duplicated the complete archive in several maps).
  const historyMonths = new Map(allMonths.map((month) => [month.month, month]));
  for (const month of periodMonths) if (!historyMonths.has(month.month)) historyMonths.set(month.month, month);
  const songTargets = new Map(songs.map((item) => [item.id, new Map<string, number>()]));
  const artistTargets = new Map(artists.map((item) => [item.id, new Map<string, number>()]));
  const albumTargets = new Map(albums.map((item) => [item.id, new Map<string, number>()]));

  const playlistCounts = new Map<string, {
    id: string;
    name: string;
    image: string | null;
    plays: number;
    monthly: Map<string, number>;
  }>();
  for (const month of periodMonths) {
    for (const item of month.playlistPlays ?? []) {
      if (!item.id || item.plays <= 0) continue;
      const current = playlistCounts.get(item.id) ?? {
        id: item.id,
        name: item.name,
        image: item.image,
        plays: 0,
        monthly: new Map<string, number>(),
      };
      current.name = item.name || current.name;
      current.image ||= item.image;
      current.plays += item.plays;
      addMonth(current.monthly, month.month, item.plays);
      playlistCounts.set(item.id, current);
    }
  }
  const playlistLeaders = [...playlistCounts.values()]
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO"))
    .slice(0, 20);
  const playlistTargets = new Map(playlistLeaders.map((item) => [item.id, new Map<string, number>()]));

  for (const month of historyMonths.values()) {
    for (const { track, plays } of month.tracks) {
      if (plays <= 0 || !track?.key || !isAllowedSource(track, source)) continue;
      const songMonths = songTargets.get(track.key);
      if (songMonths) addMonth(songMonths, month.month, plays);

      if (artistTargets.size > 0) {
        for (const artist of creditArtists(track)) {
          const artistMonths = artistTargets.get(artist.id);
          if (artistMonths) addMonth(artistMonths, month.month, plays);
        }
      }
      const key = albumKey(track);
      if (key) {
        const albumMonths = albumTargets.get(key);
        if (albumMonths) addMonth(albumMonths, month.month, plays);
      }
    }
    for (const item of month.playlistPlays ?? []) {
      const playlistMonths = playlistTargets.get(item.id);
      if (playlistMonths) addMonth(playlistMonths, month.month, item.plays);
    }
  }

  for (const item of songs) item.monthly = monthRows(songTargets.get(item.id) ?? new Map());
  for (const item of artists) item.monthly = monthRows(artistTargets.get(item.id) ?? new Map());
  for (const item of albums) item.monthly = monthRows(albumTargets.get(item.id) ?? new Map());

  const playlists = playlistLeaders.map((item) => ({
    id: item.id,
    name: item.name,
    image: item.image,
    plays: item.plays,
    monthly: monthRows(playlistTargets.get(item.id) ?? item.monthly),
  }));

  return {
    playlists,
    playlistCount: playlistCounts.size,
    songs,
    albums,
    artists,
    playlistStatsComplete: source === "all" && periodMonths.length > 0 && periodMonths.every((month) => month.playlistStatsComplete === true),
    playlistCountsUseAllSources: source === "all",
  };
}
