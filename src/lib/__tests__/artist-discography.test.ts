import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiMocks } = vi.hoisted(() => ({
  apiMocks: {
    sp: vi.fn(),
    spAllFast: vi.fn(),
  },
}));

vi.mock("@/lib/api", () => apiMocks);

import {
  albumEditionGroupKey,
  countAlbumEditions,
  filterAndSortArtistDiscography,
  loadArtistDiscography,
} from "@/lib/artist-discography";
import type { SearchResults, SpAlbumLite } from "@/lib/types";

const makeAlbum = (patch: Partial<SpAlbumLite>): SpAlbumLite => ({
  id: "album-id",
  name: "Álbum",
  uri: "spotify:album:album-id",
  album_type: "album",
  release_date: "2023",
  images: [],
  artists: [{ id: "taylor-id", name: "Taylor Swift" }],
  ...patch,
});

beforeEach(() => {
  apiMocks.sp.mockReset();
  apiMocks.spAllFast.mockReset();
});

describe("discografía completa de artista", () => {
  it("añade álbumes históricos encontrados en páginas posteriores de búsqueda", async () => {
    const recent = makeAlbum({ id: "recent", name: "Midnights", release_date: "2023" });
    const debut = makeAlbum({
      id: "taylor-debut",
      name: "Taylor Swift (Deluxe Edition)",
      uri: "spotify:album:taylor-debut",
      release_date: "2006",
    });
    const unrelated = makeAlbum({
      id: "unrelated",
      name: "Otro artista",
      artists: [{ id: "other-id", name: "Otro artista" }],
    });

    apiMocks.spAllFast.mockResolvedValue([recent]);
    apiMocks.sp.mockImplementation(async (path: string) => {
      const params = new URLSearchParams(path.split("?")[1] ?? "");
      const query = params.get("q");
      const offset = Number(params.get("offset") ?? 0);
      if (query === "artist:Taylor Swift") {
        return {
          albums: {
            items: offset === 0 ? [recent] : [debut, unrelated],
            total: 51,
            limit: 50,
            offset,
            next: null,
          },
        } satisfies SearchResults;
      }
      return {
        albums: { items: [], total: 0, limit: 50, offset, next: null },
      } satisfies SearchResults;
    });

    const albums = await loadArtistDiscography("taylor-id", "Taylor Swift");

    expect(apiMocks.sp).toHaveBeenCalledWith("search?q=artist%3ATaylor+Swift&limit=50&offset=0");
    expect(apiMocks.sp).toHaveBeenCalledWith("search?q=artist%3ATaylor+Swift&limit=50&offset=50");
    expect(albums.map((album) => album.id)).toEqual(["recent", "taylor-debut"]);
    expect(albums.find((album) => album.id === "taylor-debut")?.name).toBe("Taylor Swift (Deluxe Edition)");
    expect(apiMocks.spAllFast).toHaveBeenCalledWith(
      expect.stringContaining("include_groups=album,single,compilation"),
      5_000,
      { pageLimit: 50, concurrency: 4 },
    );
  });

  it("detecta ediciones relacionadas sin colapsar sus identificadores de Spotify", () => {
    const editions = [
      makeAlbum({ id: "fearless-original", name: "Fearless", release_date: "2008" }),
      makeAlbum({ id: "fearless-tv", name: "Fearless (Taylor's Version)", release_date: "2021" }),
      makeAlbum({ id: "debut-standard", name: "Taylor Swift", release_date: "2006" }),
      makeAlbum({ id: "debut-deluxe", name: "Taylor Swift (Deluxe Edition)", release_date: "2007" }),
    ];
    const counts = countAlbumEditions(editions);

    expect(counts.get(albumEditionGroupKey("Fearless"))).toBe(2);
    expect(counts.get(albumEditionGroupKey("Taylor Swift"))).toBe(2);
    expect(filterAndSortArtistDiscography(editions)).toHaveLength(4);
  });

  it("filtra álbumes, sencillos y compilaciones/EP, y ordena por fecha", () => {
    const albums = [
      makeAlbum({ id: "ep", name: "EP", album_type: "ep", release_date: "2024-01-01" }),
      makeAlbum({ id: "single", name: "Sencillo", album_type: "single", release_date: "2022-01-01" }),
      makeAlbum({ id: "comp", name: "Compilación", album_type: "compilation", release_date: "2020-01-01" }),
      makeAlbum({ id: "album", name: "Álbum", album_type: "album", release_date: "2018-01-01" }),
    ];

    expect(filterAndSortArtistDiscography(albums, "compilation").map(({ id }) => id)).toEqual(["ep", "comp"]);
    expect(filterAndSortArtistDiscography(albums, "all", "oldest").map(({ id }) => id)).toEqual([
      "album",
      "comp",
      "single",
      "ep",
    ]);
  });
});
