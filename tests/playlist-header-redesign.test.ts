import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* Guardián por lectura de fuente: la vista de playlist sigue el diseño de
   Spotify (portada centrada, búsqueda+ordenar arriba, «⋮» que abre la hoja
   de opciones de la playlist, descarga circular + play verde, píldoras). */

const view = readFileSync("src/components/views/PlaylistView.tsx", "utf8");
const sheet = readFileSync("src/components/PlaylistSheet.tsx", "utf8");

describe("vista de playlist estilo Spotify", () => {
  it("cabecera: portada centrada, búsqueda y «⋮» arriba, play a la derecha", () => {
    expect(view).toContain('placeholder="Buscar en esta playlist"');
    expect(view).toContain('aria-label="Opciones de la playlist"');
    expect(view).toContain("setSheetOpen(true)");
    expect(view).toContain('className="mx-auto mt-6 h-44 w-44');
    expect(view).toContain('className="h-14 w-14 shrink-0"');
    // La cabecera antigua no debe volver.
    expect(view).not.toContain("<DetailHeader");
  });

  it("píldoras: Agregar, Nombre y datos y las acciones existentes", () => {
    expect(view).toContain("<Plus className=\"h-4 w-4\" /> Agregar");
    expect(view).toContain("Nombre y datos");
    expect(view).toContain("Invitar colaboradores");
    expect(view).toContain("Sincronizar con Spotify");
    expect(view).toContain('<PlaylistModeBar tracks={modeBarTracks} contextId={id}');
  });

  it("el «⋮» abre PlaylistSheet con las opciones reales de ONDA", () => {
    expect(view).toContain("<PlaylistSheet");
    // Acciones condicionales construidas desde la vista.
    for (const id of ["download", "add", "edit", "invite", "sync", "refresh", "delete"]) {
      expect(view).toContain(`id: "${id}"`);
    }
    expect(sheet).toContain("Compartir");
    expect(sheet).toContain("open.spotify.com/playlist/");
    // Hoja inferior con el mismo estilo del menú de canción.
    expect(sheet).toContain("rounded-t-3xl");
    expect(sheet).toContain("useAndroidBack(true");
  });

  it("«Agregar a esta playlist» sugiere con semillas de ESTA playlist", () => {
    expect(view).toContain("<AddSongsScreen");
    expect(view).toContain('title="Agregar a esta playlist"');
    expect(view).toContain("seeds={addSeeds}");
    expect(view).toContain("excludeKeys={trackKeys}");
    // El «+» agrega a la playlist local o de Spotify (no a Me gusta).
    expect(view).toContain("add: addTrackHere");
    expect(view).toContain("remove: removeTrackHere");
    const add = readFileSync("src/components/AddSongsScreen.tsx", "utf8");
    expect(add).toContain("aggregate=1");
  });
});
