import { describe, expect, it } from "vitest";
import { buildSleepQueue } from "@/lib/lab/sleep";
import { ambientSamples } from "@/lib/lab/ambient";
import type { Track } from "@/lib/types";

const t = (key: string, min = 4) => ({ key, title: key, artists: [], durationMs: min * 60_000 }) as unknown as Track;

describe("modo dormir", () => {
  it("va de lo menos calmado a lo más calmado y cubre el tiempo pedido", () => {
    const stages = [["a1", "a2", "a3", "a4"].map((k) => t(k)), ["b1", "b2", "b3", "b4"].map((k) => t(k)), ["c1", "c2", "c3", "c4", "c5"].map((k) => t(k))];
    const queue = buildSleepQueue(stages, 20).map((track) => track.key);
    // 30 min objetivo (20 + 10 de margen): ~10 min por etapa, en orden.
    expect(queue).toEqual(["a1", "a2", "a3", "b1", "b2", "b3", "c1", "c2"]);
  });

  it("genera sonidos de fondo dentro del rango de audio", () => {
    for (const kind of ["lluvia", "olas", "rosa", "blanco"] as const) {
      const samples = ambientSamples(kind, 8000, 2);
      expect(samples.length).toBe(16000);
      expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
      expect(samples.some((value) => value !== 0)).toBe(true);
    }
  });
});
