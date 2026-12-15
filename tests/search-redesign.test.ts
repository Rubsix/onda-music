import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del rediseño de Buscar estilo Spotify:
 *  - caja vacía → pantalla con «Recientes» (lista vertical de entidades);
 *  - mientras se ESCRIBE → solo sugerencias (textos con lupa/«↖» + canciones);
 *  - al CONFIRMAR (Enter / lupa del teclado) → resultados completos.
 * También cubre el arreglo del parpadeo del menú «⋮» sobre el reproductor.
 */

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("Buscar: escribir → sugerencias; confirmar → resultados", () => {
  const musicApp = read("src/components/MusicApp.tsx");
  const searchView = read("src/components/views/SearchView.tsx");
  const bar = read("src/components/SearchAutocomplete.tsx");

  it("tres menús como Spotify: pestaña → exploración; caja tocada → Recientes; escribir → sugerencias", () => {
    // Tocar la CAJA activa el modo búsqueda (pantalla completa de Recientes).
    expect(musicApp).toContain("const [searchActive, setSearchActive] = useState(false)");
    expect(musicApp).toContain("onFocus={() => setSearchActive(true)}");
    expect(musicApp).toContain("active={searchActive}");
    // La flecha «←» y el botón atrás de Android vuelven a la exploración.
    expect(musicApp).toContain('aria-label="Cerrar búsqueda"');
    expect(musicApp).toContain("exitSearch(); return true; }, 40)");
    const searchViewSrc = read("src/components/views/SearchView.tsx");
    // Teléfono: la caja tocada abre «Recientes» como pantalla propia, solo si hay recientes
    // (antes, sin recientes, la pantalla quedaba en blanco).
    expect(searchViewSrc).toContain("if (active && !webDesktop && recentSearches.length > 0) {");
    // PC (Spotify web): la exploración incluye las búsquedas recientes arriba; en el teléfono no.
    const exploreBranch = searchViewSrc.slice(searchViewSrc.indexOf("const discoverRow"));
    expect(exploreBranch).toContain("{webDesktop && recentSearches.length > 0 && (");
  });

  it("el shell distingue texto en vivo (typeSearch) de búsqueda confirmada (submitSearch)", () => {
    expect(musicApp).toContain("const [searchSubmitted, setSearchSubmitted] = useState(false)");
    expect(musicApp).toContain("const typeSearch = (q: string)");
    expect(musicApp).toContain("const submitSearch = (q: string)");
    expect(musicApp).toContain("onQueryChange={typeSearch} onSubmit={submitSearch}");
    expect(musicApp).toContain("submitted={searchSubmitted}");
    // Géneros, reconocimiento de audio y saltos desde otras vistas CONFIRMAN.
    expect(musicApp).toContain("<PlaylistView id={view.id} navigate={navigate} setQuery={submitSearch} />");
    expect(musicApp).toContain("<TasteView navigate={navigate} setQuery={submitSearch} />");
  });

  it("la barra confirma con Enter (lupa del teclado) y ya no tiene panel propio", () => {
    expect(bar).toContain('enterKeyHint="search"');
    expect(bar).toContain("onSubmit?.(q)");
    expect(bar).not.toContain("useSWR");
    expect(bar).not.toContain("listbox");
  });

  it("SearchView: en el teléfono, sin confirmar solo se ven las sugerencias; en PC, resultados al escribir", () => {
    expect(searchView).toContain("const live = submitted || webDesktop;");
    expect(searchView).toContain("if (!live)");
    expect(searchView).toContain("<SearchSuggestions query={query} onSubmit={setQuery} onType={typeQuery ?? setQuery} navigate={navigate} />");
    // Los resultados completos solo se piden con la búsqueda confirmada.
    expect(searchView).toContain("live && dq ? `search?q=");
    expect(searchView).toContain("const youtubeSearchEnabled = live && youtubeMode");
  });

  it("caja vacía: pantalla con «Recientes» y reproducir/abrir alimenta la lista", () => {
    const recents = read("src/components/views/SearchRecents.tsx");
    expect(searchView).toContain("<SearchRecents navigate={navigate} onSearch={setQuery} />");
    // Confirmar una búsqueda también la deja en «Recientes» (fila con lupa).
    expect(searchView).toContain("recordRecentSearch(queryEntry(dq))");
    expect(searchView).toContain("playFromResults");
    expect(searchView.match(/recordRecentSearch\(/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
    // Filas estilo captura: portada + «Canción • Artista» + «⊕» + «✕».
    expect(recents).toContain("Canción • ");
    expect(recents).toContain("removeRecentSearch(entry.key)");
    expect(recents).toContain("Borrar historial de búsqueda");
    expect(recents).toContain("CirclePlus");
    // Siembra única desde el historial de textos viejo: sin esto, tras
    // actualizar la app la pantalla de «Recientes» saldría vacía.
    expect(recents).toContain("migrateFromSearchHistory(getSearchHistory())");
    expect(recents).toContain("onSearch(entry.query)");
  });

  it("las sugerencias tienen textos con lupa y flecha «↖» que solo rellena la caja", () => {
    const suggestions = read("src/components/views/SearchSuggestions.tsx");
    expect(suggestions).toContain("ArrowUpLeft");
    expect(suggestions).toContain("onClick={() => onType(value)}");
    expect(suggestions).toContain("onClick={() => onSubmit(value)}");
    expect(suggestions).toContain("recordRecentSearch({ kind: \"track\"");
  });

  it("en sugerencias el check verde es SOLO para Tus me gusta y hay artistas", () => {
    const suggestions = read("src/components/views/SearchSuggestions.tsx");
    expect(suggestions).toContain("canLike(track) && likedOf(track)");
    expect(suggestions).toContain("type=track,artist");
    expect(suggestions).toContain("Artista");
    expect(suggestions).toContain('recordRecentSearch({ kind: "artist"');
  });
});

describe("Menú «⋮» sobre el reproductor sin parpadeo", () => {
  it("el fondo de TrackSheet no usa backdrop-filter (parpadea en el WebView)", () => {
    const sheet = read("src/components/TrackSheet.tsx");
    expect(sheet).not.toContain('className="absolute inset-0 h-full w-full cursor-default bg-black/60 backdrop-blur');
    expect(sheet).toContain('bg-black/60 animate-[fade-in_.2s_ease-out]');
  });
});
