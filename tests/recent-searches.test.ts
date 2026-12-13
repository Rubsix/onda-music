import { beforeEach, describe, expect, it } from "vitest";
import {
  clearRecentSearches,
  getRecentSearches,
  migrateFromSearchHistory,
  queryEntry,
  recordRecentSearch,
  removeRecentSearch,
  type RecentSearchEntry,
} from "@/lib/recent-searches";
import type { Track } from "@/lib/types";

const track = (id: string, title: string): Track => ({
  key: id,
  spotifyId: id,
  uri: `spotify:track:${id}`,
  title,
  artists: [{ id: "morat", name: "Morat" }],
  album: { id: "album", name: "Lados B" },
  image: "https://example.com/cover.jpg",
  durationMs: 200_000,
  explicit: false,
});

const artistEntry = (id: string, name: string): RecentSearchEntry => ({
  kind: "artist",
  key: `artist:${id}`,
  id,
  title: name,
  subtitle: "Artista",
  image: null,
});

describe("Recientes de Buscar (entidades con portada)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearRecentSearches();
  });

  it("registra canciones y entidades, la más reciente primero", () => {
    recordRecentSearch({ kind: "track", key: "t1", track: track("t1", "Cuesta abajo") });
    recordRecentSearch(artistEntry("morat", "Morat"));
    const list = getRecentSearches();
    expect(list).toHaveLength(2);
    expect(list[0].kind).toBe("artist");
    expect(list[1].kind).toBe("track");
  });

  it("dedupe por key: repetir una entrada la sube al frente sin duplicarla", () => {
    recordRecentSearch({ kind: "track", key: "t1", track: track("t1", "Cuesta abajo") });
    recordRecentSearch(artistEntry("morat", "Morat"));
    recordRecentSearch({ kind: "track", key: "t1", track: track("t1", "Cuesta abajo") });
    const list = getRecentSearches();
    expect(list).toHaveLength(2);
    expect(list[0].key).toBe("t1");
  });

  it("máximo 12 entradas (las más viejas se descartan)", () => {
    for (let i = 0; i < 15; i++) {
      recordRecentSearch({ kind: "track", key: `t${i}`, track: track(`t${i}`, `Canción ${i}`) });
    }
    const list = getRecentSearches();
    expect(list).toHaveLength(12);
    expect(list[0].key).toBe("t14");
    expect(list.at(-1)?.key).toBe("t3");
  });

  it("el «✕» quita una sola entrada; borrar historial las quita todas", () => {
    recordRecentSearch({ kind: "track", key: "t1", track: track("t1", "Cuesta abajo") });
    recordRecentSearch(artistEntry("morat", "Morat"));
    removeRecentSearch("artist:morat");
    expect(getRecentSearches().map((e) => e.key)).toEqual(["t1"]);
    clearRecentSearches();
    expect(getRecentSearches()).toHaveLength(0);
  });

  it("ignora basura guardada en localStorage sin romper", () => {
    localStorage.setItem("onda.recent_searches_v1", JSON.stringify([{ nope: true }, 42, null]));
    // Fuerza relectura: la caché se invalida porque el raw cambió.
    expect(getRecentSearches()).toHaveLength(0);
  });
});

describe("Siembra desde el historial de textos viejo (actualización de la app)", () => {
  beforeEach(() => {
    localStorage.clear();
    clearRecentSearches();
  });

  it("queryEntry normaliza la key pero conserva el texto", () => {
    expect(queryEntry("  Cuesta Abajo ")).toEqual({
      kind: "query",
      key: "query:cuesta abajo",
      query: "Cuesta Abajo",
    });
  });

  it("migra el historial una sola vez cuando Recientes está vacío", () => {
    migrateFromSearchHistory(["morat", "cuesta abajo"]);
    expect(getRecentSearches().map((e) => e.key)).toEqual(["query:morat", "query:cuesta abajo"]);
    // Segunda llamada (otro arranque con el flag puesto): no duplica ni repone.
    removeRecentSearch("query:morat");
    migrateFromSearchHistory(["morat", "cuesta abajo"]);
    expect(getRecentSearches().map((e) => e.key)).toEqual(["query:cuesta abajo"]);
  });

  it("no pisa Recientes si ya hay entradas registradas", () => {
    recordRecentSearch(artistEntry("morat", "Morat"));
    migrateFromSearchHistory(["cuesta abajo"]);
    expect(getRecentSearches().map((e) => e.kind)).toEqual(["artist"]);
  });

  it("las entradas de texto guardadas sobreviven la validación al releer", () => {
    recordRecentSearch(queryEntry("cuesta abajo"));
    // Fuerza relectura desde el raw de localStorage.
    const raw = localStorage.getItem("onda.recent_searches_v1")!;
    localStorage.setItem("onda.recent_searches_v1", raw);
    expect(getRecentSearches()).toHaveLength(1);
    expect(getRecentSearches()[0]).toMatchObject({ kind: "query", query: "cuesta abajo" });
  });
});
