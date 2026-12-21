import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* Guardián por lectura de fuente: «Tus me gusta» sigue el diseño de Spotify
   (degradado azul con búsqueda arriba, título grande, descarga circular a la
   izquierda, aleatorio y play verde a la derecha, píldoras Agregar · Filtrar ·
   Ordenar · Seleccionar y chips de modos debajo) y las filas de canciones
   abren el menú con su botón «⋮». */

// En Windows, git puede dejar los archivos con CRLF: se normaliza para comparar varias líneas.
const liked = readFileSync("src/components/views/LikedView.tsx", "utf8").replace(/\r\n/g, "\n");
const ui = readFileSync("src/components/ui.tsx", "utf8");

describe("Tus me gusta estilo Spotify", () => {
  it("cabecera: degradado azul con búsqueda en la playlist", () => {
    expect(liked).toContain("bg-gradient-to-b from-[#2a4bcb]");
    expect(liked).toContain('placeholder="Buscar en la playlist"');
    // Al bajar, el título pasa a la barra de arriba.
    expect(liked).toContain("<h1 ref={titleRef}");
    expect(liked).toContain('useCollapsingTitle(titleRef, "Tus me gusta"');
    // El título y el contador viven dentro del degradado.
    expect(liked).toContain("Tus me gusta\n            </h1>");
    // En PC vuelve la portada morada con corazón a la izquierda, como Spotify web.
    expect(liked).toContain("md:from-[#5038a0]");
    expect(liked).toContain("from-liked-1 to-liked-2");
    expect(liked).toContain("canciones");
  });

  it("acciones: descarga masiva a la izquierda, aleatorio y play grande a la derecha", () => {
    expect(liked).toContain("<DownloadButton tracks={allTracks} disabled={!likedDone} compact />");
    expect(liked).toContain('<ShuffleToggle tracks={modeBarTracks} contextId="liked"');
    expect(liked).toContain('className="h-14 w-14 shrink-0"');
    expect(liked).toContain("items-center justify-between");
    // Los modos de reproducción quedan como fila de chips bajo las acciones.
    expect(liked).toContain('<PlaylistModeBar tracks={modeBarTracks} contextId="liked"');
    // La cabecera antigua no debe volver.
    expect(liked).not.toContain("<DetailHeader");
  });

  it("píldoras deslizables: Agregar, Filtrar, Ordenar y Seleccionar", () => {
    expect(liked).toContain("no-scrollbar");
    expect(liked).toContain("overflow-x-auto");
    for (const label of ['label="Agregar"', '"Filtrar"', '"Ordenar"', 'label="Seleccionar"']) {
      expect(liked).toContain(label);
    }
    // «Ordenar» abre la hoja «Ordenar por»; el selector antiguo no vuelve.
    expect(liked).toContain("<SortSheet");
    expect(liked).toContain("likedSortChoices()");
    expect(liked).not.toContain("<SortSelect");
  });

  it("«Filtrar» muestra los géneros reales de Spotify en una barra flotante", () => {
    // Géneros del objeto de artista de Spotify, cargados por lotes y cacheados.
    expect(liked).toContain('from "@/lib/artist-genres"');
    expect(liked).toContain("requestArtistGenres(ids)");
    expect(liked).toContain("genresFor(a.id)");
    expect(liked).toContain("<FilterBar");
    expect(liked).toContain("onPick={setGenreFilter}");
    const controls = readFileSync("src/components/CollectionControls.tsx", "utf8");
    // Chip activo en blanco con texto negro, como en Spotify; tocarlo otra vez lo quita.
    expect(controls).toContain('"bg-white text-black"');
    expect(controls).toContain("onPick(on ? null : chip)");
  });

  it("«Seleccionar»: varias canciones a la vez para playlist, fila o quitar", () => {
    expect(liked).toContain("<SelectionBar");
    expect(liked).toContain('label: "Agregar a playlist"');
    expect(liked).toContain('label: "Agregar a la fila"');
    expect(liked).toContain('label: "Eliminar"');
    expect(liked).toContain("setTracksLiked(list, false)");
    // Deshacer devuelve las canciones con su fecha original.
    expect(liked).toContain("setTracksLiked(list, true, (t) => dates.get(t.key))");
    expect(liked).toContain("<AddTracksSheet");
    expect(liked).toContain("selectMode={selecting}");
  });

  it("la píldora «Agregar» abre la pantalla de agregar", () => {
    expect(liked).toContain('title="Agregar a esta playlist"');
    expect(liked).toContain("setAddOpen(true)");
    expect(liked).toContain("<AddSongsScreen");
    expect(liked).toContain('title="Agregar a tus Me gusta"');
  });

  it("pantalla de agregar con sugerencias por semillas, preview, «+» y búsqueda", () => {
    const add = readFileSync("src/components/AddSongsScreen.tsx", "utf8");
    expect(add).toContain("Sugerencias");
    expect(add).toContain("Lo más reproducido");
    expect(add).toContain("Recientemente reproducidas");
    expect(add).toContain("me/top/tracks");
    expect(add).toContain("me/player/recently-played");
    expect(add).toContain("fetchPlaylistRecommendations(");
    expect(readFileSync("src/lib/playlist-recommendations.ts", "utf8")).toContain("track-radio/");
    expect(add).toContain("¿Qué te gustaría agregar?");
    // Lo que ya está en la lista NO se vuelve a sugerir.
    expect(add).toContain("exclude.has(t.key)");
    // Vista previa tocando la portada, con el reproductor real.
    expect(add).toContain("previewToggle");
    expect(add).toContain('"add-preview"');
    // El «+» usa el sistema de likes real o la playlist destino.
    expect(add).toContain("likes.toggle(t)");
    expect(add).toContain("custom.add(t)");
    // El botón atrás de Android cierra la pantalla antes que el shell.
    expect(add).toContain("useAndroidBack(true");
  });

  it("la animación de inicio (BootSplash) aparece ANTES que cualquier carga", () => {
    const gate = readFileSync("src/components/AppGate.tsx", "utf8");
    const app = readFileSync("src/components/MusicApp.tsx", "utf8");
    const splash = readFileSync("src/components/BootSplash.tsx", "utf8");
    const css = readFileSync("src/app/globals.css", "utf8");
    // El splash vive en AppGate: tapa el «Cargando tu música…» del dynamic
    // import y el primer render de MusicApp (la carga ocurre de fondo).
    expect(gate).toContain("<BootSplash />");
    expect(gate.indexOf("<BootSplash />")).toBeLessThan(gate.indexOf("<MusicApp"));
    expect(app).not.toContain("BootSplash");
    expect(splash).toContain("splash-pop");
    expect(splash).toContain("ONDA");
    expect(css).toContain("@keyframes splash-pop");
    expect(css).toContain("@keyframes splash-glow");
  });

  it("las filas de TrackTable abren el menú de la canción con el botón «⋮»", () => {
    expect(ui).toContain("aria-label={`Opciones de ${t.title}`}");
    expect(ui).toContain("onSheet(t);");
    expect(ui).toContain("onSheet={(track) => setSheet({ track, index: i })}");
    expect(ui).toContain("<TrackSheet");
    // La hoja puede abrir álbum/artista sin navigate, vía callbacks de la tabla.
    expect(ui).toContain("onOpenAlbum={onOpenAlbum}");
    expect(ui).toContain("onOpenArtist={onOpenArtist}");
  });
});
