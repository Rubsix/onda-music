import { describe, expect, it } from "vitest";
import { rankWrappedGenres, tracksForWrappedGenre } from "@/lib/wrapped-genres";
import type { Track } from "@/lib/types";

const artists = [
  {
    id: "id:a1",
    name: "Artista A",
    plays: 20,
    image: "cover-a.jpg",
    monthly: [{ month: "2026-10", label: "oct de 26", plays: 12 }, { month: "2026-09", label: "sept de 26", plays: 8 }],
  },
  {
    id: "id:a2",
    name: "Artista B",
    plays: 12,
    image: "cover-b.jpg",
    monthly: [{ month: "2026-10", label: "oct de 26", plays: 12 }],
  },
  { id: "name:artista-c", name: "Artista C", plays: 100, monthly: [] },
];

const genres = new Map<string, string[]>([
  ["a1", ["pop latino", "Pop latino", "reggaeton"]],
  ["a2", ["pop latino"]],
]);

describe("Wrapped genre rankings", () => {
  it("weights genres by artist plays, deduplicates labels per artist, and keeps monthly history", () => {
    const result = rankWrappedGenres(artists, (id) => genres.get(id));
    expect(result[0]).toMatchObject({
      id: "pop latino",
      name: "pop latino",
      plays: 32,
      artistCount: 2,
      image: "cover-a.jpg",
      artistIds: ["a1", "a2"],
    });
    expect(result[0].monthly).toEqual([
      { month: "2026-10", label: "oct de 26", plays: 24 },
      { month: "2026-09", label: "sept de 26", plays: 8 },
    ]);
    expect(result.map((item) => item.id)).toContain("reggaeton");
    expect(result.map((item) => item.artistCount)).not.toContain(3);
  });

  it("handles pending/empty genre caches and bounded result counts", () => {
    expect(rankWrappedGenres(artists, () => undefined)).toEqual([]);
    expect(rankWrappedGenres(artists, () => ["pop", "rock"], 1)).toHaveLength(1);
    expect(rankWrappedGenres([], () => ["pop"])).toEqual([]);
  });

  it("builds a bounded queue from liked-period tracks for a genre without duplicating collaborations", () => {
    const makeTrack = (key: string, title: string): Track => ({
      key,
      spotifyId: key,
      uri: `spotify:track:${key}`,
      title,
      artists: [],
      album: null,
      image: null,
      durationMs: 180_000,
      explicit: false,
    });
    const mostPlayed = makeTrack("song-1", "Primera");
    const shared = makeTrack("song-shared", "Colaboración");
    const second = makeTrack("song-2", "Segunda");
    const queue = tracksForWrappedGenre({ artistIds: ["a1", "a2"] }, [
      { id: "id:a1", name: "Artista A", plays: 20, tracks: [{ track: mostPlayed, plays: 10 }, { track: shared, plays: 5 }] },
      { id: "id:a2", name: "Artista B", plays: 12, tracks: [{ track: shared, plays: 5 }, { track: second, plays: 8 }] },
      { id: "id:other", name: "Otro", plays: 100, tracks: [{ track: makeTrack("other", "No coincide"), plays: 100 }] },
    ], 2);

    expect(queue.map((item) => item.key)).toEqual(["song-1", "song-2"]);
    expect(tracksForWrappedGenre({ artistIds: ["a1", "a2"] }, [
      { id: "id:a1", name: "Artista A", plays: 20, tracks: [{ track: mostPlayed, plays: 10 }, { track: shared, plays: 5 }] },
      { id: "id:a2", name: "Artista B", plays: 12, tracks: [{ track: shared, plays: 5 }, { track: second, plays: 8 }] },
    ]).map((item) => item.key)).toEqual(["song-1", "song-2", "song-shared"]);
  });
});
