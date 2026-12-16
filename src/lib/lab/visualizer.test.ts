import { describe, expect, it } from "vitest";
import { barIndex, beatPulse, peakAt, spectrumBands, synthBands } from "@/lib/lab/visualizer";
import { formatRemaining, initialFocus, startFocus, tickFocus } from "@/lib/lab/focus";

describe("visualizador", () => {
  it("golpea en cada tiempo del BPM", () => {
    expect(beatPulse(1000, 120, 0)).toBeCloseTo(1); // 120 bpm = un tiempo cada 500 ms
    expect(beatPulse(1250, 120, 0)).toBeLessThan(0.1);
    expect(barIndex(2100, 120, 0)).toBe(1);
  });
  it("lee la onda solo dentro de la ventana analizada", () => {
    const analysis = { windowStartMs: 1000, bucketMs: 100, peaks: [0.2, 0.9] };
    expect(peakAt(1150, analysis)).toBe(0.9);
    expect(peakAt(500, analysis)).toBeNull();
  });
  it("produce bandas entre 0 y 1", () => {
    for (const value of [...synthBands(24, 5000, 1, 1), ...spectrumBands(new Uint8Array(256).fill(128), 24)]) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });
});

describe("enfoque", () => {
  it("pasa de concentración a descanso y vuelve", () => {
    const start = startFocus(initialFocus(0), 0);
    const toBreak = tickFocus(start, 25 * 60_000);
    expect(toBreak.changed).toBe("toBreak");
    expect(toBreak.state.today).toBe(1);
    expect(tickFocus(toBreak.state, 31 * 60_000).changed).toBe("toFocus");
    expect(formatRemaining(61_000)).toBe("1:01");
  });
});

import { cadenceBucket, shouldRetune } from "@/lib/lab/run";
describe("modo correr", () => {
  it("traduce pasos a tempo y no cambia la lista por un frenazo", () => {
    expect(cadenceBucket(60)).toBeNull();
    expect(cadenceBucket(163)).toBe(165);
    expect(cadenceBucket(240)).toBe(185);
    expect(shouldRetune(160, 165, 0, 60_000)).toBe(false);
    expect(shouldRetune(160, 175, 0, 10_000)).toBe(false);
    expect(shouldRetune(160, 175, 0, 21_000)).toBe(true);
  });
});
