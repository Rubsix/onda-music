import { beforeEach, describe, expect, it } from "vitest";
import { parseReleaseNotes, rememberPendingReleaseNotes, takeReleaseNotesFor } from "@/lib/release-notes";

describe("novedades de la versión", () => {
  beforeEach(() => localStorage.clear());

  it("separa el resumen de las novedades y une las líneas que continúan", () => {
    const notes = parseReleaseNotes([
      "PC como Spotify web y caché más grande [apk]",
      "",
      "- PC: las playlists vuelven a la cabecera de Spotify web (portada a la",
      "  izquierda, título enorme).",
      "- Configuraciones: la caché es una barra de 0 a 10.000 MB.",
      "",
      "Co-Authored-By: Claude <noreply@anthropic.com>",
    ].join("\r\n"));
    expect(notes.title).toBe("PC como Spotify web y caché más grande");
    expect(notes.items).toEqual([
      "PC: las playlists vuelven a la cabecera de Spotify web (portada a la izquierda, título enorme).",
      "Configuraciones: la caché es una barra de 0 a 10.000 MB.",
    ]);
  });

  it("muestra las novedades una sola vez, al abrir la versión nueva", () => {
    rememberPendingReleaseNotes({ versionCode: 130, versionName: "1.1.130", notes: "Mejoras\n\n- Algo nuevo" });
    // Todavía corre la versión anterior: no se muestra ni se pierde.
    expect(takeReleaseNotesFor(129)).toBeNull();
    const shown = takeReleaseNotesFor(130);
    expect(shown?.versionName).toBe("1.1.130");
    expect(takeReleaseNotesFor(130)).toBeNull();
  });

  it("descarta notas viejas si se saltó a una versión más nueva", () => {
    rememberPendingReleaseNotes({ versionCode: 128, versionName: "1.1.128", notes: "- viejo" });
    expect(takeReleaseNotesFor(131)).toBeNull();
    expect(localStorage.getItem("onda.update.whatsNew.pending")).toBeNull();
  });
});
