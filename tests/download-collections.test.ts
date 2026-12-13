import { describe, expect, it } from "vitest";
import { downloadPlaylistFor, mergeDownloadPlaylists, removeDownloadPlaylist, type DownloadPlaylistRef } from "@/lib/download-collections";

const ref = (id: string, overrides: Partial<DownloadPlaylistRef> = {}): DownloadPlaylistRef => ({
  id,
  name: `Playlist ${id}`,
  image: null,
  position: 0,
  ...overrides,
});

describe("asociaciones de playlists descargadas", () => {
  it("mantiene una sola asociación por playlist y refresca nombre, portada y posición", () => {
    const merged = mergeDownloadPlaylists(
      [ref("one", { name: "Nombre anterior" }), ref("two")],
      ref("one", { name: "Renombrada", image: "https://img.example/cover.jpg", position: 7 }),
    );
    expect(merged).toHaveLength(2);
    expect(downloadPlaylistFor(merged, "one")).toEqual(ref("one", {
      name: "Renombrada", image: "https://img.example/cover.jpg", position: 7,
    }));
  });

  it("desvincular una playlist conserva las otras", () => {
    const remaining = removeDownloadPlaylist([ref("one"), ref("two")], "one");
    expect(remaining).toEqual([ref("two")]);
  });

  it("no crea asociaciones para metadatos inválidos", () => {
    expect(mergeDownloadPlaylists(undefined, undefined)).toEqual([]);
    expect(mergeDownloadPlaylists(undefined, { id: "", name: "", image: null, position: 0 })).toEqual([]);
  });
});
