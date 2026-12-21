// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translateLyricsLines } from "@/lib/lyrics-translate";

const CACHE_KEY = "onda.lyrics_tr_es:v1";
vi.mock("@/lib/backend", () => ({
  apiFetch: (path: string, init?: RequestInit) => fetch(path, init),
}));

function makeLines(count: number, emptyEvery = 0) {
  return Array.from({ length: count }, (_, index) => ({
    startMs: index * 250,
    words: emptyEvery > 0 && index % emptyEvery === 1 ? "   " : `línea ${index}`,
  }));
}

describe("traducción de letras", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { lines: string[] };
      return {
        ok: true,
        json: async () => ({ ok: true, texts: body.lines.map((line) => `ES:${line}`) }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("traduce líneas no vacías conservando su índice y deja vacías como null", async () => {
    const lines = makeLines(5, 2);
    const translated = await translateLyricsLines("track-1", lines, () => {}, { aborted: false });
    expect(translated).toEqual(["ES:línea 0", null, "ES:línea 2", null, "ES:línea 4"]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/translate");
  });

  it("agrupa líneas en lotes y conserva la marca temporal original", async () => {
    const lines = makeLines(50);
    const updates: [number, string][] = [];
    const result = await translateLyricsLines("track-batched", lines, () => {}, { aborted: false }, (i, text) => updates.push([i, text]));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result).toHaveLength(50);
    expect(updates[49]).toEqual([49, "ES:línea 49"]);
    expect(lines[49].startMs).toBe(12_250);
  });

  it("cachea por canción para que el segundo uso no llame a la API", async () => {
    const lines = makeLines(4);
    await translateLyricsLines("track-cached", lines, () => {}, { aborted: false });
    const result = await translateLyricsLines("track-cached", lines, () => {}, { aborted: false });
    expect(result[0]).toBe("ES:línea 0");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("no guarda como traducción una línea que falló, y la próxima vez pide solo esa", async () => {
    const lines = makeLines(3);
    fetchMock.mockImplementationOnce(async () => ({ ok: true, json: async () => ({ ok: true, texts: ["ES:línea 0", null, "ES:línea 2"] }) }));
    expect(await translateLyricsLines("track-partial", lines, () => {}, { aborted: false })).toEqual(["ES:línea 0", null, "ES:línea 2"]);
    expect((await translateLyricsLines("track-partial", lines, () => {}, { aborted: false }))[1]).toBe("ES:línea 1");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).lines).toEqual(["línea 1"]);
  });

  it("si cambia la letra no reutiliza las traducciones por número de línea", async () => {
    await translateLyricsLines("track-provider", makeLines(3), () => {}, { aborted: false });
    const other = [{ startMs: 0, words: "otra letra" }, ...makeLines(2)];
    expect(await translateLyricsLines("track-provider", other, () => {}, { aborted: false })).toEqual(["ES:otra letra", "ES:línea 0", "ES:línea 1"]);
  });

  it("notifica progreso hasta el 100 por ciento", async () => {
    const progress: number[] = [];
    await translateLyricsLines("track-progress", makeLines(8), (value) => progress.push(value), { aborted: false });
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.at(-1)).toBe(1);
  });

  it("respeta la cancelación y no guarda una traducción incompleta", async () => {
    const signal = { aborted: false };
    const result = await translateLyricsLines("track-aborted", makeLines(50), () => {}, signal, () => { signal.aborted = true; });
    expect(result.some(Boolean)).toBe(true);
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
  });
});
