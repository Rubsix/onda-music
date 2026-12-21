import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loopMs, speedFor, speedWithSongs, transitionLanes, type TransitionProgram } from "../src/lib/transitions";
import { PARITY_POINTS, PARITY_PROGRAMS } from "./transition-parity-cases";

/**
 * El editor dibuja las mismas curvas que suenan en el motor nativo. Esta prueba
 * compara transitions.ts con la tabla compartida; TransitionProgramTest.java
 * compara TransitionProgram.java con la misma tabla.
 * Para regenerarla tras cambiar una curva: UPDATE_PARITY=1 npx vitest run tests/transition-parity.test.ts
 */
const FIXTURE = join(__dirname, "..", "android/app/src/test/resources/transition-parity.json");

function compute() {
  return PARITY_PROGRAMS.map((program) => {
    const p = program as unknown as TransitionProgram;
    return {
      program,
      lanes: PARITY_POINTS.map((at) => ({ p: at, ...transitionLanes(p, at) })),
      speed: speedFor(p, 124, 120),
      songSpeed: speedWithSongs(p, 116, 120, 1.04, 0.9),
      loopMs: loopMs(p.loopBeats ?? 0, 124),
    };
  });
}

describe("paridad de transiciones entre el editor y el motor", () => {
  it("transitions.ts coincide con la tabla compartida", () => {
    const actual = compute();
    if (process.env.UPDATE_PARITY === "1" || !existsSync(FIXTURE)) {
      writeFileSync(FIXTURE, JSON.stringify(actual, null, 1) + "\n");
    }
    const expected = JSON.parse(readFileSync(FIXTURE, "utf8")) as ReturnType<typeof compute>;
    expect(expected).toHaveLength(actual.length);
    actual.forEach((row, i) => {
      expect(expected[i]!.program).toEqual(row.program);
      expect(expected[i]!.speed).toBeCloseTo(row.speed, 9);
      expect(expected[i]!.songSpeed).toBeCloseTo(row.songSpeed, 9);
      expect(expected[i]!.loopMs).toBe(row.loopMs);
      row.lanes.forEach((lane, j) => {
        for (const [key, value] of Object.entries(lane)) {
          expect((expected[i]!.lanes[j] as Record<string, number>)[key], `${JSON.stringify(row.program)} p=${lane.p} ${key}`).toBeCloseTo(value, 6);
        }
      });
    });
  });

  it("las capas empiezan en A y terminan en B con los volúmenes nuevos", () => {
    for (const volume of ["cutInFadeOut", "fadeInCutOut"] as const) {
      const start = transitionLanes({ volume, eq: "none", fx: "none" }, 0);
      const end = transitionLanes({ volume, eq: "none", fx: "none" }, 1);
      expect(start.gainA).toBeCloseTo(1, 5); expect(start.gainB).toBeCloseTo(0, 5);
      expect(end.gainA).toBeCloseTo(0, 5); expect(end.gainB).toBeCloseTo(1, 5);
    }
  });

  it("los programas antiguos con el filtro en fx suenan igual que antes", () => {
    const legacy = transitionLanes({ volume: "smooth", eq: "none", fx: "filterSwap" }, 0.5);
    const modern = transitionLanes({ volume: "smooth", eq: "none", fx: "none", filter: "highpassInLowpassOut" }, 0.5);
    expect(legacy).toEqual(modern);
    expect(legacy.lowpassA).toBeGreaterThan(0);
    expect(legacy.highpassB).toBeGreaterThan(0);
  });
});
