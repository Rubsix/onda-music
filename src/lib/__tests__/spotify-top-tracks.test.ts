import { describe, expect, it } from "vitest";
import { mergeSpotifyTopTrackRanges } from "@/lib/spotify-top-tracks";
import type { SpTrack } from "@/lib/types";

const track = (id: string): SpTrack => ({
  id,
  name: `Track ${id}`,
  uri: `spotify:track:${id}`,
  duration_ms: 180_000,
  artists: [],
});

describe("Spotify personal top-track ranking", () => {
  it("combines time ranges, boosts tracks repeated across ranges and removes duplicates", () => {
    const ranked = mergeSpotifyTopTrackRanges({
      long_term: [track("a"), track("b"), track("c")],
      medium_term: [track("b"), track("d")],
      short_term: [track("d"), track("e")],
    });

    expect(ranked.map((item) => item.id)).toEqual(["b", "a", "d", "c", "e"]);
  });

  it("respects the requested output limit", () => {
    const ranked = mergeSpotifyTopTrackRanges({
      long_term: [track("a"), track("b"), track("c")],
      medium_term: [track("d"), track("e")],
    }, 2);
    expect(ranked.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("ignores malformed and non-track entries", () => {
    const ranked = mergeSpotifyTopTrackRanges({
      long_term: [
        track("valid"),
        { ...track("bad"), uri: "spotify:episode:bad" },
        { ...track("missing-uri"), uri: "" },
      ],
    });
    expect(ranked.map((item) => item.id)).toEqual(["valid"]);
  });
});
