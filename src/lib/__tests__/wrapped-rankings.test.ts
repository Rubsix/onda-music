import { describe, expect, it } from "vitest";
import type { ListeningArchiveMonth } from "@/lib/listening-archive";
import type { Track } from "@/lib/types";
import { buildWrappedRankings } from "@/lib/wrapped-rankings";

const trackA: Track = {
  key: "song-a",
  spotifyId: "song-a",
  uri: "spotify:track:song-a",
  title: "Canción A",
  artists: [{ id: "artist-a", name: "Artista A" }],
  album: { id: "album-a", name: "Álbum A" },
  image: "https://example.test/cover-a.jpg",
  durationMs: 180_000,
  explicit: false,
};
const trackB: Track = {
  ...trackA,
  key: "song-b",
  spotifyId: "song-b",
  uri: "spotify:track:song-b",
  title: "Canción B",
};

const september: ListeningArchiveMonth = {
  month: "2026-09",
  plays: 5,
  tracks: [{ track: trackA, plays: 3 }, { track: trackB, plays: 2 }],
  playlistPlays: [{ id: "mix-1", name: "Mi playlist", image: null, plays: 5 }],
  playlistStatsComplete: true,
};
const october: ListeningArchiveMonth = {
  month: "2026-10",
  plays: 5,
  tracks: [{ track: trackA, plays: 4 }, { track: trackB, plays: 1 }],
  playlistPlays: [{ id: "mix-1", name: "Mi playlist", image: null, plays: 4 }],
  playlistStatsComplete: true,
};

describe("TOP 20 Wrapped rankings", () => {
  it("ranks playlist, song, album and artist counts, with month rows and album playback tracks", () => {
    const rankings = buildWrappedRankings([october, september], [september]);

    expect(rankings.songs.map((item) => [item.track.title, item.plays])).toEqual([
      ["Canción A", 3],
      ["Canción B", 2],
    ]);
    expect(rankings.songs[0].monthly.map((item) => [item.month, item.plays])).toEqual([
      ["2026-10", 4],
      ["2026-09", 3],
    ]);
    expect(rankings.albums[0]).toMatchObject({ name: "Álbum A", artist: "Artista A", plays: 5 });
    expect(rankings.albums[0].tracks.map((item) => item.track.key)).toEqual(["song-a", "song-b"]);
    expect(rankings.artists[0]).toMatchObject({ name: "Artista A", plays: 5 });
    expect(rankings.playlists[0]).toMatchObject({ id: "mix-1", name: "Mi playlist", plays: 5 });
    expect(rankings.playlistCount).toBe(1);
    expect(rankings.playlists[0].monthly.map((item) => [item.month, item.plays])).toEqual([
      ["2026-10", 4],
      ["2026-09", 5],
    ]);
    expect(rankings.playlistStatsComplete).toBe(true);
  });

  it("counts every identified playlist even when the visible board is capped at TOP 20", () => {
    const period = {
      ...september,
      playlistPlays: Array.from({ length: 23 }, (_, index) => ({
        id: `mix-${index + 1}`,
        name: `Playlist ${index + 1}`,
        image: null,
        plays: 24 - index,
      })),
    };
    const rankings = buildWrappedRankings([period], [period]);

    expect(rankings.playlistCount).toBe(23);
    expect(rankings.playlists).toHaveLength(20);
  });

  it("keeps playlist counts honest when songs are filtered by source", () => {
    const rankings = buildWrappedRankings([september], [september], "youtube");
    expect(rankings.songs).toEqual([]);
    expect(rankings.playlists[0].plays).toBe(5);
    expect(rankings.playlistCountsUseAllSources).toBe(false);
    expect(rankings.playlistStatsComplete).toBe(false);
  });

  it("marks old archives as incomplete instead of making up playlist plays", () => {
    const oldMonth = { ...september, playlistPlays: [], playlistStatsComplete: false };
    const rankings = buildWrappedRankings([oldMonth], [oldMonth]);
    expect(rankings.playlists).toEqual([]);
    expect(rankings.playlistStatsComplete).toBe(false);
  });
});
