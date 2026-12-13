import { describe, expect, it } from "vitest";
import { parseAudDResult } from "@/lib/audio-recognition";

describe("audio recognition result", () => {
  it("normalizes AudD fields and builds a trusted Spotify URL", () => {
    expect(
      parseAudDResult({
        status: "success",
        result: {
          title: "  Song\nName  ",
          artist: "Artist",
          album: "Album",
          spotify: { id: "0123456789abcdefghijkl" },
        },
      }),
    ).toEqual({
      title: "Song Name",
      artist: "Artist",
      album: "Album",
      spotifyTrackId: "0123456789abcdefghijkl",
      spotifyUrl: "https://open.spotify.com/track/0123456789abcdefghijkl",
    });
  });

  it("returns no match for empty or malformed provider responses", () => {
    expect(parseAudDResult({ status: "success", result: null })).toBeNull();
    expect(parseAudDResult({ result: { title: "Missing artist" } })).toBeNull();
  });

  it("does not trust an arbitrary provider URL or malformed ID", () => {
    const song = parseAudDResult({
      result: {
        title: "Song",
        artist: "Artist",
        spotify: { id: "not-a-spotify-id", external_urls: { spotify: "https://evil.example" } },
      },
    });
    expect(song?.spotifyTrackId).toBeNull();
    expect(song?.spotifyUrl).toBeNull();
  });
});
