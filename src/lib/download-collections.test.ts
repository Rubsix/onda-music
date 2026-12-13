import { describe, expect, it } from "vitest";
import {
  downloadAlbumCollection,
  isDownloadedAlbumCollection,
  mergeDownloadPlaylists,
} from "./download-collections";

describe("descargas agrupadas en colecciones", () => {
  it("asigna a cada álbum un ID distinto y conserva su presentación", () => {
    const album = downloadAlbumCollection("album-42", "Disco nuevo", "https://img.test/cover.jpg");

    expect(album).toEqual({
      id: "album:album-42",
      name: "Disco nuevo",
      image: "https://img.test/cover.jpg",
    });
    expect(isDownloadedAlbumCollection(album.id)).toBe(true);
    expect(isDownloadedAlbumCollection("playlist:42")).toBe(false);
  });

  it("añade álbumes sin borrar pertenencias de playlist guardadas anteriormente", () => {
    const oldPlaylist = { id: "playlist-1", name: "Favoritas", image: null, position: 2 };
    const album = { ...downloadAlbumCollection("album-42", "Disco nuevo", null), position: 0 };

    expect(mergeDownloadPlaylists([oldPlaylist], album)).toEqual([oldPlaylist, album]);
  });
});
