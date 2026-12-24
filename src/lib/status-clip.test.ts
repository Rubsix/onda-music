import { describe, expect, it } from "vitest";
import { clipSpanForLines } from "@/lib/status-clip";

const lines = [{ startMs: 10_000 }, { startMs: 14_000 }, { startMs: 18_000 }, { startMs: 60_000 }];

describe("tramo del clip según las líneas elegidas", () => {
  it("va de la primera línea hasta que empieza la siguiente a la última", () => {
    expect(clipSpanForLines(lines, [1, 0], 200_000)).toEqual({ startMs: 9_700, durationMs: 8_300 });
  });
  it("dura al menos 5 s y como mucho 30 s", () => {
    expect(clipSpanForLines([{ startMs: 1_000 }, { startMs: 2_000 }], [0], 0)?.durationMs).toBe(5_000);
    expect(clipSpanForLines(lines, [2], 200_000)?.durationMs).toBe(30_000);
  });
  it("sin líneas elegidas no hay clip", () => {
    expect(clipSpanForLines(lines, [], 0)).toBeNull();
  });
});
