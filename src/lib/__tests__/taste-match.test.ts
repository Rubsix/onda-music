import { describe, expect, it } from "vitest";
import { compareTasteProfiles, decodeTasteMatchCode, encodeTasteMatchCode, type TasteMatchProfile } from "@/lib/taste-match";

const profile: TasteMatchProfile = {
  artists: ["Bomba Estéreo", "Shakira", "Juanes"],
  tracks: [
    { title: "To My Love", artist: "Bomba Estéreo" },
    { title: "Antología", artist: "Shakira" },
  ],
};

describe("códigos de match musical", () => {
  it("exporta solo artistas y canciones para compartir y preserva tildes", () => {
    expect(decodeTasteMatchCode(encodeTasteMatchCode(profile))).toEqual(profile);
  });

  it("rechaza códigos ajenos o dañados con errores claros", () => {
    expect(() => decodeTasteMatchCode("código cualquiera")).toThrow("Ese código de ONDA no parece válido");
    expect(() => decodeTasteMatchCode("ONDA-MATCH1:%%%bad")).toThrow("No pudimos leer el código");
  });

  it("compara sin distinguir mayúsculas ni tildes y explica coincidencias", () => {
    const result = compareTasteProfiles(profile, {
      artists: ["shakira", "Carlos Vives"],
      tracks: [{ title: "ANTologia", artist: "SHAKIRA" }],
    });
    expect(result.sharedArtists).toEqual(["Shakira"]);
    expect(result.sharedTracks).toEqual([{ title: "Antología", artist: "Shakira" }]);
    expect(result.score).toBe(34);
  });

  it("no inventa compatibilidad cuando no hay datos comparables", () => {
    expect(compareTasteProfiles({ artists: [], tracks: [] }, { artists: [], tracks: [] }).score).toBe(0);
  });
});
