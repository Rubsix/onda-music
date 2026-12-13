import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translateLyricsLines } from "@/lib/lyrics-translate";

const CACHE_KEY = "onda.lyrics_tr_es:v1";

function mkLines(n: number, emptyEvery = 0) {
  return Array.from({ length: n }, (_, i) => ({
    startMs: i * 250,
    words: emptyEvery > 0 && i % emptyEvery === 1 ? "   " : `línea número ${i}`,
  }));
}

describe("traductor de letras (por líneas)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse((init?.body ?? "{}") as string) as { lines: string[] };
      // "Traducción" determinista: ES:<texto>. Objeto mínimo con .json().
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, texts: body.lines.map((l) => `ES:${l}`) }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("traduce todas las líneas no vacías y deja null las vacías", async () => {
    const lines = mkLines(5, 2); // índices 1 y 3 vacíos
    const out = await translateLyricsLines("track-1", lines, () => {}, { aborted: false });
    expect(out).toHaveLength(5);
    expect(out[0]).toBe("ES:línea número 0");
    expect(out[1]).toBeNull();
    expect(out[2]).toBe("ES:línea número 2");
    expect(out[3]).toBeNull();
    expect(out[4]).toBe("ES:línea número 4");
  });

  it("conserva el sync (el arranque en ms no viaja: el arreglo queda alineado)", async () => {
    const lines = mkLines(3);
    const onLine: [number, string][] = [];
    await translateLyricsLines("track-sync", lines, () => {}, { aborted: false }, (i, t) =>
      onLine.push([i, t]),
    );
    for (const [i, t] of onLine) expect(t).toBe(`ES:línea número ${i}`);
  });

  it("cachea por track: la segunda llamada no hace fetch", async () => {
    const lines = mkLines(4);
    await translateLyricsLines("track-2", lines, () => {}, { aborted: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const out2 = await translateLyricsLines("track-2", lines, () => {}, { aborted: false });
    expect(out2[0]).toBe("ES:línea número 0");
    expect(fetchMock).toHaveBeenCalledTimes(1); // todo desde caché

    // Otro track sí hace fetch.
    await translateLyricsLines("track-3", lines, () => {}, { aborted: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("notifica progreso de 0 a 1", async () => {
    const progress: number[] = [];
    await translateLyricsLines("track-p", mkLines(6), (p) => progress.push(p), { aborted: false });
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]).toBe(1);
  });

  it("abandona el trabajo si el signal se aborta (no cachea)", async () => {
    const lines = mkLines(10);
    const signal = { aborted: false };
    let idx = 0;
    const out = await translateLyricsLines("track-abort", lines, () => {}, signal, (i) => {
      if (++idx >= 2) signal.aborted = true;
      void i;
    });
    // Al menos una línea llegó; no se escribió caché porque se abortó.
    expect(out.some((t) => t !== null)).toBe(true);
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});
