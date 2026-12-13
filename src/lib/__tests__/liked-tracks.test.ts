import { describe, expect, it } from "vitest";
import { sortLikedEntries, stripPlaybackTags } from "@/lib/liked-tracks";
import type { Track } from "@/lib/types";

const decoratedTrack: Track = {
  key: "song",
  spotifyId: "song",
  uri: "spotify:track:song",
  title: "Canción",
  artists: [{ id: null, name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
  isRecommended: true,
  recommendBadge: "DJ Livi",
  themeTag: "🚗 Manejo nocturno",
};

describe("biblioteca de me gusta", () => {
  it("no arrastra insignias de recomendación ni etiquetas temáticas", () => {
    expect(stripPlaybackTags(decoratedTrack)).toEqual({
      key: "song",
      spotifyId: "song",
      uri: "spotify:track:song",
      title: "Canción",
      artists: [{ id: null, name: "Artista" }],
      album: null,
      image: null,
      durationMs: 180_000,
      explicit: false,
    });
    // No muta el objeto que sigue usando el reproductor.
    expect(decoratedTrack.themeTag).toBe("🚗 Manejo nocturno");
  });

  it("ordena los likes locales y de Spotify del más reciente al más antiguo", () => {
    const sorted = sortLikedEntries([
      { id: "old", added_at: "2025-01-01T00:00:00.000Z" },
      { id: "new", added_at: "2026-01-01T00:00:00.000Z" },
      { id: "middle", added_at: "2025-06-01T00:00:00.000Z" },
    ]);
    expect(sorted.map((entry) => entry.id)).toEqual(["new", "middle", "old"]);
  });
});
