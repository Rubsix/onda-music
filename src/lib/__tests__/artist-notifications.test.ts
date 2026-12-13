import { describe, expect, it } from "vitest";
import { filterRecentArtistUpdates, getArtistReleaseType, getReleaseTimestamp } from "@/lib/artist-notifications";
import type { SpAlbumLite, SpArtist } from "@/lib/types";

const artist = (id: string, name = `Artist ${id}`): SpArtist => ({
  id,
  name,
  uri: `spotify:artist:${id}`,
});

const album = (id: string, release_date: string, album_type = "album"): SpAlbumLite => ({
  id,
  name: `Release ${id}`,
  release_date,
  album_type,
});

const now = Date.UTC(2026, 9, 7);

describe("novedades de artistas seguidos", () => {
  it("interpreta fechas Spotify con año, mes o día", () => {
    expect(getReleaseTimestamp("2025")).toBe(Date.UTC(2025, 0, 1));
    expect(getReleaseTimestamp("2025-06")).toBe(Date.UTC(2025, 5, 1));
    expect(getReleaseTimestamp("2025-06-17")).toBe(Date.UTC(2025, 5, 17));
    expect(getReleaseTimestamp("2025-02-30")).toBeNull();
  });

  it("filtra lanzamientos antiguos y compilaciones, elimina duplicados y ordena por fecha", () => {
    const releases = filterRecentArtistUpdates(
      [
        { artist: artist("a"), album: album("old", "2024-01-01") },
        { artist: artist("a"), album: album("single", "2026-08-01", "single") },
        { artist: artist("b"), album: album("compilation", "2026-09-01", "compilation") },
        { artist: artist("b"), album: album("new", "2026-09-15") },
        { artist: artist("a"), album: album("single", "2026-08-01", "single") },
      ],
      now,
    );

    expect(releases.map(({ album: release }) => release.id)).toEqual(["new", "single"]);
  });

  it("clasifica EP y sencillos a partir del tipo y número de pistas", () => {
    expect(getArtistReleaseType({ ...album("ep", "2026-09-01"), total_tracks: 5 })).toBe("ep");
    expect(getArtistReleaseType({ ...album("single", "2026-09-01", "single"), total_tracks: 1 })).toBe("single");
    expect(getArtistReleaseType({ ...album("album", "2026-09-01"), total_tracks: 12 })).toBe("album");
  });

  it("conserva todas las novedades recientes de un artista", () => {
    const releases = filterRecentArtistUpdates(
      ["01", "02", "03", "04"].map((day) => ({
        artist: artist("a"),
        album: album(day, `2026-09-${day}`),
      })),
      now,
    );

    expect(releases.map(({ album: release }) => release.id)).toEqual(["04", "03", "02", "01"]);
  });
});
