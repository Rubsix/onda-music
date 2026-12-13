import { describe, expect, it } from "vitest";
import { buildMonthlyListeningWrapped } from "@/lib/listening-wrapped";
import type { ListeningArchiveMonth } from "@/lib/listening-archive";
import type { Track } from "@/lib/types";

const makeTrack = (key: string, artistId = `artist-${key}`, artistName = `Artist ${key}`): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Song ${key}`,
  artists: [{ id: artistId, name: artistName }],
  album: { id: "album", name: "Album" },
  image: null,
  durationMs: 180_000,
  explicit: false,
});

describe("Wrapped mensual de escuchas", () => {
  it("resume el mes entero sin truncar reproducciones ni canciones distintas", () => {
    const tracks = [
      { track: makeTrack("repeat", "artist-a", "Artista A"), plays: 5_100 },
      ...Array.from({ length: 95 }, (_, index) => ({ track: makeTrack(`unique-${index}`), plays: 1 })),
    ];
    const month: ListeningArchiveMonth = { month: "2026-10", plays: 5_195, tracks };
    const wrapped = buildMonthlyListeningWrapped(month, [
      { date: "2026-10-01", plays: 5_000 },
      { date: "2026-10-02", plays: 195 },
      { date: "2026-09-30", plays: 40 },
    ]);

    expect(wrapped).toMatchObject({
      month: "2026-10",
      totalPlays: 5_195,
      uniqueTracks: 96,
      uniqueArtists: 96,
      activeDays: 2,
      busiestDay: { date: "2026-10-01", plays: 5_000 },
    });
    expect(wrapped.topTracks).toHaveLength(96);
    expect(wrapped.topTracks[0]).toMatchObject({ track: tracks[0].track, plays: 5_100 });
    expect(wrapped.topArtists[0]).toMatchObject({ name: "Artista A", plays: 5_100, topTrack: { key: "repeat" } });
    expect(wrapped.topAlbums[0]).toMatchObject({ name: "Album", plays: 5_195, topTrack: { key: "repeat" } });
    expect(wrapped.averagePlaysPerActiveDay).toBe(2_597.5);
  });

  it("filtra el Wrapped por Spotify o YouTube usando los totales mensuales de fuente", () => {
    const youtubeTrack: Track = {
      ...makeTrack("yt-1"),
      spotifyId: null,
      uri: null,
      source: "youtube",
      videoId: "yt-1",
      title: "Video de YouTube",
    };
    const month: ListeningArchiveMonth = {
      month: "2026-10",
      plays: 12,
      sourcePlays: { spotify: 9, youtube: 3 },
      sourceStatsComplete: true,
      tracks: [
        { track: makeTrack("spotify-1"), plays: 9 },
        { track: youtubeTrack, plays: 3 },
      ],
    };

    const youtube = buildMonthlyListeningWrapped(month, [
      { date: "2026-10-01", plays: 12 },
    ], "youtube");
    expect(youtube).toMatchObject({
      totalPlays: 3,
      uniqueTracks: 1,
      uniqueArtists: 1,
      activeDays: 0,
      timeStatsAvailable: false,
      sourceStatsComplete: true,
    });
    expect(youtube.topTracks.map(({ track }) => track.key)).toEqual(["yt-1"]);

    const spotify = buildMonthlyListeningWrapped(month, [], "spotify");
    expect(spotify.totalPlays).toBe(9);
    expect(spotify.topTracks.map(({ track }) => track.key)).toEqual(["spotify-1"]);
  });

  it("marca como parcial la fuente de un mes legado con ranking truncado", () => {
    const wrapped = buildMonthlyListeningWrapped({
      month: "2026-10",
      plays: 100,
      trackListComplete: false,
      tracks: [{ track: makeTrack("partial"), plays: 80 }],
    }, [], "spotify");

    expect(wrapped.totalPlays).toBe(80);
    expect(wrapped.sourceStatsComplete).toBe(false);
  });

  it("clasifica reproducciones atribuidas a playlists en el mismo mes y conserva la marca de integridad", () => {
    const wrapped = buildMonthlyListeningWrapped({
      month: "2026-10",
      plays: 7,
      tracks: [{ track: makeTrack("playlist-song"), plays: 7 }],
      playlistPlays: [
        { id: "playlist-1", name: "Mi mezcla", image: null, plays: 5 },
        { id: "playlist-2", name: "Otra mezcla", image: "cover.jpg", plays: 2 },
      ],
      playlistStatsComplete: true,
    }, []);

    expect(wrapped.topPlaylists.map(({ id, plays }) => [id, plays])).toEqual([
      ["playlist-1", 5],
      ["playlist-2", 2],
    ]);
    expect(wrapped.playlistStatsComplete).toBe(true);
  });

  it("suma a un artista una sola vez por reproducción aunque figure repetido en metadatos", () => {
    const duplicateArtistTrack = {
      ...makeTrack("collab"),
      artists: [
        { id: "artist-a", name: "Artista A" },
        { id: "artist-a", name: "Artista A" },
        { id: null, name: "Artista B" },
      ],
    };
    const wrapped = buildMonthlyListeningWrapped({
      month: "2026-10",
      plays: 3,
      tracks: [{ track: duplicateArtistTrack, plays: 3 }],
    }, [{ date: "2026-10-04", plays: 3 }]);

    expect(wrapped.uniqueArtists).toBe(2);
    expect(wrapped.topArtists.map(({ name, plays }) => [name, plays])).toEqual([
      ["Artista A", 3],
      ["Artista B", 3],
    ]);
  });
});
