import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* Géneros reales de Spotify por artista: carga por lotes de 50, caché en
   localStorage con TTL y notificación por versión. */

const spMock = vi.fn();
vi.mock("@/lib/api", () => ({ sp: (...args: unknown[]) => spMock(...args) }));

beforeEach(() => {
  vi.resetModules();
  spMock.mockReset();
  window.localStorage.clear();
  // El respaldo de iTunes no debe tocar la red real en los tests.
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function load() {
  return await import("@/lib/artist-genres");
}

describe("artist-genres", () => {
  it("carga géneros por lotes y los expone con genresFor", async () => {
    const mod = await load();
    spMock.mockResolvedValueOnce({
      artists: [
        { id: "a1", genres: ["reggaeton", "latin pop"] },
        { id: "a2", genres: [] },
        null,
      ],
    });
    mod.requestArtistGenres([{ id: "a1", name: "Bad Bunny" }, { id: "a2", name: "X" }, { id: "a3", name: "Y" }]);
    await vi.waitFor(() => expect(mod.genresFor("a1")).toEqual(["reggaeton", "latin pop"]));
    expect(spMock).toHaveBeenCalledWith("artists?ids=a1,a2,a3");
    expect(mod.genresFor("a2")).toEqual([]);
    // Artista desconocido para Spotify: queda como [] para no reintentar en bucle.
    expect(mod.genresFor("a3")).toEqual([]);
  });

  it("persiste en localStorage y no vuelve a pedir artistas cacheados", async () => {
    const mod = await load();
    spMock.mockResolvedValueOnce({ artists: [{ id: "a1", genres: ["j-pop"] }] });
    mod.requestArtistGenres([{ id: "a1", name: "Kitani" }]);
    await vi.waitFor(() => expect(mod.genresFor("a1")).toEqual(["j-pop"]));

    // Nueva sesión (módulo reiniciado): lee de localStorage sin tocar la red.
    vi.resetModules();
    const fresh = await load();
    expect(fresh.genresFor("a1")).toEqual(["j-pop"]);
    fresh.requestArtistGenres([{ id: "a1", name: "Kitani" }]);
    await new Promise((r) => setTimeout(r, 10));
    expect(spMock).toHaveBeenCalledTimes(1);
  });

  it("notifica a los suscriptores cuando llega un lote", async () => {
    const mod = await load();
    const before = mod.getArtistGenresVersion();
    const seen = vi.fn();
    mod.subscribeArtistGenres(seen);
    spMock.mockResolvedValueOnce({ artists: [{ id: "a9", genres: ["pop rock"] }] });
    mod.requestArtistGenres([{ id: "a9", name: "Raye" }]);
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect(mod.getArtistGenresVersion()).toBeGreaterThan(before);
  });

  it("NO cachea el «vacío tolerante» del backend (cuota REST agotada)", async () => {
    const mod = await load();
    // El backend responde {items: []} con HTTP 200 cuando Spotify limita la
    // REST: sin lista de artistas no hay dato y no debe envenenar la caché.
    spMock.mockResolvedValueOnce({ items: [], total: 0, limit: 50, next: null });
    mod.requestArtistGenres([{ id: "c1", name: "Flow" }]);
    await new Promise((r) => setTimeout(r, 20));
    expect(mod.genresFor("c1")).toBeUndefined();
    expect(window.localStorage.getItem("onda:artist-genres:v2")).toBeNull();

    // Al reintentar (p. ej. al reabrir la vista) sí se obtienen los géneros.
    spMock.mockResolvedValueOnce({ artists: [{ id: "c1", genres: ["cumbia"] }] });
    mod.requestArtistGenres([{ id: "c1", name: "Flow" }]);
    await vi.waitFor(() => expect(mod.genresFor("c1")).toEqual(["cumbia"]));
  });

  it("un error de red no deja la cola atascada: se puede reintentar", async () => {
    const mod = await load();
    spMock.mockRejectedValueOnce(new Error("429"));
    mod.requestArtistGenres([{ id: "b1", name: "Celia" }]);
    await new Promise((r) => setTimeout(r, 10));
    expect(mod.genresFor("b1")).toBeUndefined();

    spMock.mockResolvedValueOnce({ artists: [{ id: "b1", genres: ["salsa"] }] });
    mod.requestArtistGenres([{ id: "b1", name: "Celia" }]);
    await vi.waitFor(() => expect(mod.genresFor("b1")).toEqual(["salsa"]));
  });

  it("cuando Spotify no trae géneros, iTunes los completa (respaldo)", async () => {
    vi.useFakeTimers();
    try {
      const mod = await load();
      spMock.mockResolvedValueOnce({ artists: [{ id: "d1", genres: [] }] });
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ results: [{ artistName: "Tatsuya Kitani", primaryGenreName: "J-Pop" }] }),
      });
      vi.stubGlobal("fetch", fetchMock);

      mod.requestArtistGenres([{ id: "d1", name: "Tatsuya Kitani" }]);
      await vi.advanceTimersByTimeAsync(10);
      // Spotify respondió sin géneros: queda [] y se encola el respaldo.
      expect(mod.genresFor("d1")).toEqual([]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(fetchMock).toHaveBeenCalledWith(
        "https://itunes.apple.com/search?term=Tatsuya%20Kitani&entity=musicArtist&limit=1",
      );
      expect(mod.genresFor("d1")).toEqual(["j-pop"]);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("genreLabel capitaliza como los chips de Spotify", async () => {
    const mod = await load();
    expect(mod.genreLabel("pop rock")).toBe("Pop rock");
    expect(mod.genreLabel("j-pop")).toBe("J-pop");
  });
});
