import { describe, expect, it } from "vitest";
import {
  MAX_DURATION_MINUTES,
  extractDurationMinutes,
  extractQuantity,
  parseDjRequest,
  tracksForDurationMinutes,
} from "@/lib/dj-nlu";

/** Guardián de «pon X horas de canciones de X, Y, Z»: duración + varios artistas. */
describe("DJ: duraciones en lenguaje natural", () => {
  it("interpreta horas con dígito y con letra", () => {
    expect(extractDurationMinutes("pon 2 horas de canciones de shakira, feid y bad bunny")).toBe(120);
    expect(extractDurationMinutes("dame tres horas de salsa")).toBe(180);
    expect(extractDurationMinutes("ponme una hora de rock")).toBe(60);
    expect(extractDurationMinutes("pon 1h de gym")).toBe(60);
    expect(extractDurationMinutes("una hora y media de baladas")).toBe(90);
    expect(extractDurationMinutes("media hora de piano")).toBe(30);
    expect(extractDurationMinutes("un cuarto de hora de jazz")).toBe(15);
    expect(extractDurationMinutes("un par de horas de fiesta")).toBe(120);
    expect(extractDurationMinutes("90 minutos de reguetón")).toBe(90);
  });

  it("no inventa duraciones y las acota a 12 horas", () => {
    expect(extractDurationMinutes("ponme música de morat")).toBeNull();
    expect(extractDurationMinutes("dame canciones de los horas")).toBeNull();
    expect(extractDurationMinutes("pon 48 horas de techno")).toBe(MAX_DURATION_MINUTES);
  });

  it("la duración se convierte en canciones (~4 min por tema)", () => {
    expect(tracksForDurationMinutes(120)).toBe(30);
    expect(tracksForDurationMinutes(60)).toBe(15);
    expect(tracksForDurationMinutes(30)).toBe(8);
    expect(extractQuantity("pon 2 horas de canciones de shakira, feid y bad bunny")).toBe(30);
    expect(extractQuantity("dame una hora y media de rock")).toBe(23);
  });

  it("«2 horas» ya NO se lee como 2 canciones", () => {
    expect(extractQuantity("pon 2 horas de salsa")).not.toBe(2);
    expect(extractQuantity("dame 3 canciones de morat")).toBe(3);
    expect(extractQuantity("ponme 50 temas de bad bunny")).toBe(50);
  });

  it("«pon X horas de canciones de x, y, z» llega como mezcla de varios artistas", () => {
    const intent = parseDjRequest("pon 2 horas de canciones de shakira, feid y bad bunny");
    expect(intent.kind).toBe("hours");
    if (intent.kind === "hours") {
      expect(intent.quantity).toBe(30);
      expect(intent.artists.length).toBeGreaterThanOrEqual(3);
      const names = intent.artists.map((a) => a.toLowerCase());
      for (const expected of ["shakira", "feid", "bad bunny"]) {
        expect(names.some((n) => n.includes(expected))).toBe(true);
      }
    }
  });

  it("una hora con un solo artista sigue siendo sesión de artista", () => {
    const intent = parseDjRequest("ponme una hora de morat");
    expect(intent.kind).toBe("hours");
    if (intent.kind === "hours") {
      expect(intent.quantity).toBe(15);
      expect(intent.artists).toContain("morat");
    }
  });

  it("«pon 8 horas» pide las 120 canciones necesarias con 1 o varios artistas", () => {
    const single = parseDjRequest("pon 8 horas de shakira");
    expect(single.kind).toBe("hours");
    if (single.kind === "hours") expect(single.quantity).toBe(120);
    const mix = parseDjRequest("pon 8 horas de canciones de shakira, feid y bad bunny");
    expect(mix.kind).toBe("hours");
    if (mix.kind === "hours") {
      expect(mix.quantity).toBe(120);
      expect(mix.artists.length).toBeGreaterThanOrEqual(3);
    }
  });
});
