import type { Track } from "@/lib/types";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";

export type PlaylistSourceFilter = "all" | "spotify" | "youtube";

/** Tracks without a Spotify URI must remain in an ONDA-only playlist. */
export function tracksRequireLocalOnlyPlaylist(tracks: Track[]): boolean {
  return tracks.some((track) => isYouTubeOnlyTrack(track) || !track.uri);
}

export function filterPlaylistTracksBySource(
  tracks: Track[],
  source: PlaylistSourceFilter,
): Track[] {
  if (source === "all") return tracks;
  return tracks.filter((track) => isYouTubeOnlyTrack(track) === (source === "youtube"));
}

export function countPlaylistTrackSources(tracks: Track[]): { spotify: number; youtube: number } {
  return tracks.reduce(
    (counts, track) => {
      if (isYouTubeOnlyTrack(track)) counts.youtube += 1;
      else counts.spotify += 1;
      return counts;
    },
    { spotify: 0, youtube: 0 },
  );
}
