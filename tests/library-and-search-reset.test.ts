import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const library = readFileSync(join(ROOT, "src/components/views/LibraryView.tsx"), "utf8");
const musicApp = readFileSync(join(ROOT, "src/components/MusicApp.tsx"), "utf8");
const equalizer = readFileSync(join(ROOT, "src/lib/equalizer.ts"), "utf8");
const service = readFileSync(join(ROOT, "android/app/src/main/java/app/onda/music/OndaPlaybackService.java"), "utf8");

describe("Al cambiar de pestaña, la búsqueda no se queda", () => {
  it("el shell limpia la consulta al salir de la vista search", () => {
    expect(musicApp).toContain('if (view.type !== "search") {');
    expect(musicApp).toContain('setSearchQ((q) => (q ? "" : q));');
    // También se olvida la confirmación: al volver a Buscar no quedan
    // resultados viejos, sino la pantalla de «Recientes».
    expect(musicApp).toContain("setSearchSubmitted(false);");
    const effect = musicApp.slice(musicApp.indexOf("Al salir del buscador"));
    expect(effect).toContain("[view.type]");
  });

  it("con el overlay de Biblioteca (mobileLib) el campo de Buscar no se ve", () => {
    expect(musicApp).toContain('view.type === "search" && !mobileLib');
    const header = musicApp.slice(musicApp.indexOf("{/* Barra superior (app y web estrecha"));
    expect(
      header.indexOf('view.type === "search" && !mobileLib'),
      "la condición del header decide antes de renderizar el input",
    ).toBeLessThan(header.indexOf("<SearchAutocomplete"));
  });
});

describe("Biblioteca con buscador de lo guardado", () => {
  it("filtra playlists y álbumes guardados ignorando acentos", () => {
    expect(library).toContain("Buscar en tu biblioteca…");
    expect(library).toContain('normalize("NFD")');
    expect(library).toContain("me/albums?limit=100");
    expect(library).toContain("filteredLocalPlaylists");
    expect(library).toContain("filteredSpotifyPlaylists");
    expect(library).toContain("filteredAlbums");
    expect(library, "los álbumes guardados aparecen como sección y abren su vista").toContain(
      'navigate({ type: "album", id: album.id })',
    );
    expect(library).toContain("Sin resultados para «");
  });
});

describe("Descargas con buscador propio", () => {
  it("filtra las canciones descargadas por título o artista (ignorando acentos)", () => {
    const offline = readFileSync(join(ROOT, "src/components/views/OfflineView.tsx"), "utf8");
    expect(offline).toContain("Buscar en tus descargas…");
    expect(offline).toContain('normalize("NFD")');
    expect(offline).toContain("visibleEntries");
    expect(offline).toContain('artistLine(entry.track)');
    expect(offline.indexOf("visibleEntries.map"), "la tabla/reproducción toma las canciones visibles").toBeGreaterThan(-1);
    expect(offline).toContain("Sin resultados para «");
  });
});

describe("Volumen más alto con red de seguridad", () => {
  it("la normalización aplica los +3 dB prometidos y el PRE nativo se limita en PCM", () => {
    expect(equalizer).toContain("NORMALIZE_BOOST_DB = 3");
    expect(equalizer).toContain("Math.min(12, state.preamp + (state.normalize ? NORMALIZE_BOOST_DB : 0))");
    expect(service).toContain("eq.optBoolean(\"normalize\", false) ? 3.0 : 0.0");
    expect(service).toContain("crossfadeGain.setPreampDb(preampDb)");
    expect(service).not.toContain("new LoudnessEnhancer(id)");
    expect(readFileSync(join(ROOT, "android/app/src/main/java/app/onda/music/CrossfadeGainAudioProcessor.java"), "utf8")).toContain("softLimit(input.getFloat() * combinedGain)");
  });
});
