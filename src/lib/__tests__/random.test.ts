import { describe, expect, it } from "vitest";
import { fisherYatesShuffle, randomInt } from "@/lib/random";

describe("aleatoriedad compartida", () => {
  it("genera índices dentro del rango solicitado", () => {
    for (let index = 0; index < 500; index++) {
      const value = randomInt(7);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(7);
    }
    expect(randomInt(0)).toBe(0);
    expect(randomInt(1)).toBe(0);
  });

  it("Fisher–Yates respeta un selector inyectado y no muta el original", () => {
    const values = ["a", "b", "c", "d"];
    const snapshot = [...values];
    const shuffled = fisherYatesShuffle(values, (max) => max - 1);

    expect(shuffled).toEqual(values);
    expect(values).toEqual(snapshot);
    expect(fisherYatesShuffle(values, () => 0)).toEqual(["b", "c", "d", "a"]);
  });
});
