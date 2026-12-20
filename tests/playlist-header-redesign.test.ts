import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* Guardián por lectura de fuente: la vista de playlist sigue el diseño de
   Spotify (portada centrada, búsqueda+ordenar arriba, «⋮» que abre la hoja
   de opciones de la playlist, descarga circular + play verde, píldoras). */

// En Windows, git puede dejar los archivos con CRLF: se normaliza para comparar varias líneas.
const view = readFileSync("src/components/views/PlaylistView.tsx", "utf8").replace(/\r\n/g, "\n");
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

  it("píldoras: Agregar, Editar, Nombre y datos, Ordenar, Seleccionar y las acciones existentes", () => {
    expect(view).toContain('<CollectionChip icon={Plus} label="Agregar"');
    expect(view).toContain('label={editMode ? "Listo" : "Editar"}');
    expect(view).toContain('label="Nombre y datos"');
    expect(view).toContain('label="Seleccionar"');
    expect(view).toContain("<SortSheet");
    expect(view).toContain("playlistSortChoices(");
    expect(view).not.toContain("<SortSelect");
    expect(view).toContain("Invitar colaboradores");
    expect(view).toContain("Sincronizar con Spotify");
    expect(view).toContain('<PlaylistModeBar tracks={modeBarTracks} contextId={id}');
  });

  it("aleatorio junto al play y compartir junto a la descarga", () => {
    expect(view).toContain("<ShuffleToggle tracks={modeBarTracks} contextId={id}");
    expect(view).toContain('aria-label="Compartir playlist"');
    expect(view).toContain("<h1\n                ref={titleRef}");
  });

  it("«Editar»: ⊖ para quitar y ≡ para ordenar, cada cambio al momento", () => {
    expect(view).toContain("editMode={editMode}");
    expect(view).toContain("(editMode || webDesktop) ? setManualOrder : undefined");
    expect(view).toContain("Cada cambio se guarda al momento.");
  });

  it("«Nombre y datos» abre la hoja con portada, nombre, descripción y eliminar", () => {
    expect(view).toContain("<PlaylistDetailsSheet");
    expect(view).toContain("onSave={() => void handleSaveEdit()}");
    const details = readFileSync("src/components/PlaylistDetailsSheet.tsx", "utf8");
    for (const text of ["Cancelar", "Guardar", "Cambiar portada", "Eliminar playlist", "Descripción"]) {
      expect(details).toContain(text);
    }
  });

  it("«Seleccionar»: agregar a otra playlist, a la fila o quitar de esta", () => {
    expect(view).toContain("<SelectionBar");
    expect(view).toContain('label: "Agregar a playlist"');
    expect(view).toContain('label: "Agregar a la fila"');
    expect(view).toContain('ariaLabel: "Quitar de esta playlist"');
    expect(view).toContain("removeTracksFromPlaylist(");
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
