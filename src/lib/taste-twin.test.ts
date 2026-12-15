import { describe, expect, it } from "vitest";
import { decodeTaste, encodeTaste, tasteCodeFromInput, tasteMatch, tasteProfile } from "@/lib/taste-twin";
import type { ListeningEntry } from "@/lib/listening-history";

const entry = (artist: string, index: number): ListeningEntry => ({
  id: `${artist}-${index}`, playedAt: Date.now() - index * 1000,
  track: { key: `${artist}${index}`, spotifyId: null, uri: null, title: "x", artists: [{ id: null, name: artist }], album: null, image: null, durationMs: 1, explicit: false },
});

describe("artista gemelo", () => {
  it("resume tus artistas y viaja en un enlace con acentos", () => {
    const profile = tasteProfile([entry("Rosalía", 1), entry("Rosalía", 2), entry("Feid", 3)], "Rubén");
    expect(profile.artists[0]).toEqual({ name: "Rosalía", weight: 100 });
    const code = encodeTaste(profile);
    expect(decodeTaste(code)).toEqual(profile);
    expect(tasteCodeFromInput(`https://spotv3.vercel.app/?gemelo=${code}`)).toBe(code);
    expect(decodeTaste("no-valido!!")).toBeNull();
  });

  it("da un porcentaje alto a gustos iguales y bajo a gustos distintos", () => {
    const a = { name: "A", artists: [{ name: "Bad Bunny", weight: 100 }, { name: "Feid", weight: 60 }] };
    const same = tasteMatch(a, { name: "B", artists: [{ name: "bad bunny", weight: 90 }, { name: "Feid", weight: 70 }] });
    expect(same.percent).toBeGreaterThanOrEqual(85);
    expect(same.twinArtist).toBe("Bad Bunny");
    const different = tasteMatch(a, { name: "C", artists: [{ name: "Metallica", weight: 100 }] });
    expect(different.percent).toBe(0);
    expect(different.label).toBe("Polos opuestos");
  });
});
