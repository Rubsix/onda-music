import { beforeEach, describe, expect, it } from "vitest";
import { clearSearchHistory, getSearchHistory, recordSearch } from "@/lib/search-history";

const KEY = "onda.search_history_v1";

beforeEach(() => {
  localStorage.clear();
});

describe("historial de búsquedas", () => {
  it("el snapshot es estable por identidad (useSyncExternalStore no da loops)", () => {
    recordSearch("estable");
    const a = getSearchHistory();
    const b = getSearchHistory();
    const c = getSearchHistory();
    expect(a).toBe(b);
    expect(b).toBe(c);
    // Al mutar el store, el snapshot cambia de referencia.
    recordSearch("otro");
    expect(getSearchHistory()).not.toBe(a);
  });

  it("empieza vacío y registra en orden nuevo→viejo", () => {
    expect(getSearchHistory()).toEqual([]);
    recordSearch("reggaetón 2026");
    expect(getSearchHistory()).toEqual(["reggaetón 2026"]);
    recordSearch("salsa romántica");
    expect(getSearchHistory()).toEqual(["salsa romántica", "reggaetón 2026"]);
  });

  it("ignora búsquedas demasiado cortas", () => {
    recordSearch("ab");
    recordSearch("  ");
    expect(getSearchHistory()).toEqual([]);
  });

  it("deduplica por texto normalizado (case-insensitive) y mueve al frente", () => {
    recordSearch("Vida Loca");
    recordSearch("otra búsqueda");
    recordSearch("vida loca");
    expect(getSearchHistory()).toEqual(["vida loca", "otra búsqueda"]);
  });

  it("corta a 10 entradas", () => {
    for (let i = 0; i < 14; i++) recordSearch(`búsqueda ${i}`);
    const h = getSearchHistory();
    expect(h).toHaveLength(10);
    expect(h[0]).toBe("búsqueda 13");
    expect(h.includes("búsqueda 3")).toBe(false);
  });

  it("persiste en localStorage y el borrado limpia todo", () => {
    recordSearch("algo");
    expect(localStorage.getItem(KEY)).toContain("algo");
    clearSearchHistory();
    expect(getSearchHistory()).toEqual([]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
