import { describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";
import { countPlaylistTrackSources, filterPlaylistTracksBySource, tracksRequireLocalOnlyPlaylist } from "@/lib/playlist-sources";

const track = (key: string, source?: "youtube"): Track => ({
  key,
  spotifyId: source ? null : key,
  uri: source ? null : `spotify:track:${key}`,
  title: key,
  artists: [],
  album: null,
  image: null,
  durationMs: 0,
  explicit: false,
  ...(source ? { source, videoId: key } : {}),
});

describe("filtro de origen de playlists ONDA", () => {
  const tracks = [track("spotify-1"), track("youtube-1", "youtube"), track("spotify-2")];

  it("separa Spotify y YouTube sin alterar la lista original", () => {
    expect(filterPlaylistTracksBySource(tracks, "spotify").map(({ key }) => key)).toEqual([
      "spotify-1",
      "spotify-2",
    ]);
    expect(filterPlaylistTracksBySource(tracks, "youtube").map(({ key }) => key)).toEqual([
      "youtube-1",
    ]);
    expect(filterPlaylistTracksBySource(tracks, "all")).toBe(tracks);
    expect(tracks).toHaveLength(3);
  });

  it("cuenta las fuentes de una playlist mixta", () => {
    expect(countPlaylistTrackSources(tracks)).toEqual({ spotify: 2, youtube: 1 });
  });

  it("marca como local una playlist inteligente o cola con canciones sin URI de Spotify", () => {
    expect(tracksRequireLocalOnlyPlaylist([track("spotify-1"), track("youtube-1", "youtube")])).toBe(true);
    expect(tracksRequireLocalOnlyPlaylist([{ ...track("legacy"), uri: null }])).toBe(true);
    expect(tracksRequireLocalOnlyPlaylist([track("spotify-1"), track("spotify-2")])).toBe(false);
  });
});
