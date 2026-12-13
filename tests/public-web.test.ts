import { describe, expect, it } from "vitest";
import { PUBLIC_WEB_ORIGIN, sharedTrackFromUrl, trackShareLink } from "@/lib/public-web";

const spotifyId = "0123456789ABCDEFGHIJKL";

describe("ONDA shared song links", () => {
  it("builds a verified root App Link for a Spotify track and validates its metadata", () => {
    const link = trackShareLink({
      spotifyId,
      title: "Luz & Mar",
      artists: [{ name: "Artista, Uno" }, { name: "Dos" }],
    });

    expect(link.startsWith(`${PUBLIC_WEB_ORIGIN}/?`)).toBe(true);
    expect(sharedTrackFromUrl(link)).toEqual({
      spotifyId,
      videoId: null,
      title: "Luz & Mar",
      artist: "Artista, Uno, Dos",
    });
  });

  it("supports YouTube-only tracks and rejects malformed or unrelated links", () => {
    const link = trackShareLink({
      spotifyId: null,
      videoId: "a1B2c3D4_eF",
      title: "Canción",
      artists: [{ name: "Artista" }],
    });

    expect(sharedTrackFromUrl(link)).toMatchObject({
      spotifyId: null,
      videoId: "a1B2c3D4_eF",
      title: "Canción",
      artist: "Artista",
    });
    expect(sharedTrackFromUrl("https://example.com/?track=" + spotifyId)).toBeNull();
    expect(sharedTrackFromUrl(`${PUBLIC_WEB_ORIGIN}/buzon/ABC123?track=${spotifyId}`)).toBeNull();
    expect(sharedTrackFromUrl(`${PUBLIC_WEB_ORIGIN}/?track=bad`)).toBeNull();
    expect(trackShareLink({ spotifyId: null, title: "Sin id", artists: [] })).toBe("");
  });
});
