import { describe, expect, it } from "vitest";
import { karaokeWordProgress } from "@/components/Karaoke";

describe("karaoke palabra por palabra", () => {
  it("ilumina las palabras en orden según el avance de la línea", () => {
    const fills = (ratio: number) => karaokeWordProgress("hola mama", ratio).filter((p) => p.fill >= 0).map((p) => Math.round(p.fill * 100));
    expect(fills(0)).toEqual([0, 0]);
    expect(fills(0.5)).toEqual([100, 0]);
    expect(fills(0.75)).toEqual([100, 50]);
    expect(fills(1)).toEqual([100, 100]);
    expect(karaokeWordProgress("hola mama", 0.5).map((p) => p.word).join("")).toBe("hola mama");
  });
});
