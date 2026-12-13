import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián de las confirmaciones destructivas.
 *
 * `window.confirm` en el WebView de Android llega al WebChromeClient por
 * defecto, que lo DESCARTA en silencio: nada se muestra y devuelve false.
 * Toda confirmación del shell compartido debe usar <ConfirmDialog />.
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

const SHELL_FILES_WITH_CONFIRMS = [
  "src/components/views/OfflineView.tsx",
  "src/components/views/ListeningHistoryView.tsx",
  "src/components/TurnPlaylist.tsx",
];

describe("confirmaciones en la app: ConfirmDialog, nunca window.confirm", () => {
  for (const file of SHELL_FILES_WITH_CONFIRMS) {
    it(`${file} usa el diálogo React y no window.confirm`, () => {
      const source = read(file);
      expect(source).toContain("ConfirmDialog");
      expect(source).not.toMatch(/window\.confirm\s*\(/);
    });
  }

  it("borrar todas las descargas pide confirmación", () => {
    const view = read("src/components/views/OfflineView.tsx");
    expect(view).toContain("¿Eliminar todas las descargas?");
    expect(view).toContain("Eliminar todas");
  });

  it("borrar UNA canción descargada también pide confirmación", () => {
    const view = read("src/components/views/OfflineView.tsx");
    expect(view).toContain("¿Eliminar esta descarga?");
    // El botón de la tabla ya no borra directo: solo abre la confirmación.
    expect(view).toContain('setConfirmDelete({ kind: "track", key: track.key, title: track.title })');
  });

  it("terminar un «Pasa el control» como anfitrión pide confirmación", () => {
    const turn = read("src/components/TurnPlaylist.tsx");
    expect(turn).toContain("¿Terminar esta playlist para todos?");
    expect(turn).toContain("Terminar para todos");
  });
});
