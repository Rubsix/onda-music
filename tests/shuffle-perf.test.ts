import { describe, expect, it } from "vitest";
import { buildSmartShuffleQueue, perceivedShuffle } from "../src/lib/shuffle-modes";
import type { Track } from "../src/lib/types";

/**
 * Guardián de rendimiento: el selector perceptual compara artista/álbum por pares.
 * Si vuelve a normalizar textos y reconstruir Sets en cada comparación (O(n²) con
 * asignaciones masivas), una lista grande congela el WebView entero — el bug del
 * "aleatorio a inteligente se traba y no deja ni pausar".
 */

function makeTrack(i: number): Track {
  const artist = { name: `Artista ${i % 90}`, id: `a${i % 90}` };
  return {
    key: `k${i}`,
    title: `Canción ${i}`,
    artists: [artist],
    album: { name: `Álbum ${Math.floor(i / 12)}`, id: `al${Math.floor(i / 12)}` },
    durationMs: 200000,
  } as unknown as Track;
}

const base = Array.from({ length: 3000 }, (_, i) => makeTrack(i));
const recs = Array.from({ length: 400 }, (_, i) => ({
  ...makeTrack(i * 7),
  key: `r${i}`,
  spotifyId: `r${i}`,
  title: `Recomendada ${i}`,
  artists: [{ name: `Descubrimiento ${i % 35}`, id: `d${i % 35}` }],
}));

describe("rendimiento del shuffle perceptual", () => {
  it("perceivedShuffle de 3000 pistas es casi inmediato (era O(n²) congelable)", () => {
    const start = Date.now();
    const out = perceivedShuffle(base, 17);
    const elapsed = Date.now() - start;
    expect(out.length).toBe(3000);
    expect(out[0].key).toBe("k17");
    expect(elapsed).toBeLessThan(15_000);
  });

  it("buildSmartShuffleQueue intercala recomendaciones sin congelar el hilo", () => {
    const start = Date.now();
    const out = buildSmartShuffleQueue(base, recs, 17);
    const elapsed = Date.now() - start;
    expect(out.length).toBeGreaterThan(3000); expect(out.some((t) => t.key.startsWith("r"))).toBe(true);
    expect(elapsed).toBeLessThan(15_000);
  });
});
