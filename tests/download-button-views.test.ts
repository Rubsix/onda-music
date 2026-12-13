import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián de regresión (mismo patrón que el corazón): el botón de descarga
 * debe estar en la cabecera de playlist, álbum y Me gusta. El port lo quitó
 * de las tres vistas de una vez.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("botón de descarga en las vistas de lista", () => {
  it("PlaylistView: descarga la playlist con su nombre e imagen", () => {
    const view = read("src/components/views/PlaylistView.tsx");
    expect(view).toContain('import { DownloadButton } from "@/components/DownloadButton"');
    expect(view).toContain("<DownloadButton tracks={tracks} playlist={{ id, name: playlistTitle, image }} compact />");
  });

  it("AlbumView: descarga el álbum completo", () => {
    const view = read("src/components/views/AlbumView.tsx");
    expect(view).toContain('import { DownloadButton } from "@/components/DownloadButton"');
    expect(view).toContain("downloadAlbumCollection(id, data.album.name, image)");
    expect(view).toContain("<DownloadButton");
    expect(view).toContain("tracks={tracks}");
  });

  it("LikedView: descarga Tus me gusta con la carga completa", () => {
    const view = read("src/components/views/LikedView.tsx");
    expect(view).toContain('import { DownloadButton } from "@/components/DownloadButton"');
    expect(view).toContain("<DownloadButton tracks={allTracks} disabled={!likedDone} compact />");
  });

  it("el componente sigue vivo y acepta playlist", () => {
    const btn = read("src/components/DownloadButton.tsx");
    expect(btn).toContain("queueDownloads");
    expect(btn).toContain("playlist?: DownloadPlaylist");
  });
});
