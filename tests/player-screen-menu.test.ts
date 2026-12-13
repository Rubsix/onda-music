import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Pedido del usuario (captura de Spotify): tocar la barra de reproducción
 * abre la PANTALLA del reproductor, y el menú de la canción vive en el «⋮»
 * de arriba a la derecha de esa pantalla, no en la barra.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("menú de la canción en la pantalla del reproductor", () => {
  it("la barra abre el reproductor al tocar fuera de botones y sliders", () => {
    const bar = read("src/components/PlayerBar.tsx");
    expect(bar).toContain("onClick={openPanel}");
    expect(bar).toContain("onToggleNp();");
    expect(bar).toContain('target.closest("button, a, input, select, [data-no-menu]")');
    // El menú ya no se abre desde la barra.
    expect(bar).not.toContain("TrackSheet");
  });

  it("el reproductor tiene cabecera estilo Spotify con el menú en el «⋮»", () => {
    const np = read("src/components/NowPlayingPanel.tsx");
    expect(np).toContain('aria-label="Opciones de la canción"');
    expect(np).toContain("setSheetOpen(true)");
    expect(np).toContain("<TrackSheet");
    expect(np).toContain("Reproduciendo desde");
    expect(np).toContain('aria-label="Cerrar reproductor"');
    // La fuente se deriva del contexto de la cola (playlist, radio, búsqueda…).
    expect(np).toContain("function playbackSource(");
    expect(np).toContain('return { kind: "Playlist", name: "Tus me gusta" };');
  });
});
