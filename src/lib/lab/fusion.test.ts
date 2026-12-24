import { describe, expect, it } from "vitest";
import { buildGroupFusion, tasteAffinity, topArtists, type TasteSample } from "@/lib/lab/fusion";

const t = (title: string, artist: string) => ({ key: `${title}-${artist}`, spotifyId: null, videoId: "abcdefghijk", title, artist, image: null, durationMs: 1 });
const sample = (tracks: ReturnType<typeof t>[]): TasteSample => ({ tracks, artists: topArtists(tracks), updatedAt: 1 });

describe("afinidad de gustos", () => {
  const mine = sample([t("Tití Me Preguntó", "Bad Bunny"), t("Provenza", "Karol G"), t("Yellow", "Coldplay"), t("Monaco", "Bad Bunny")]);
  const theirs = sample([t("Titi me pregunto", "Bad Bunny"), t("Bzrp 53", "Bizarrap"), t("Callaita", "Bad Bunny")]);

  it("la afinidad sube con lo que comparten", () => {
    expect(tasteAffinity(mine, mine)).toBe(100);
    expect(tasteAffinity(mine, sample([t("Otra", "Nadie")]))).toBe(0);
    const middle = tasteAffinity(mine, theirs);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(100);
  });
});

describe("fusión en grupo", () => {
  it("con tres personas, lo que les gusta a más va primero y dice a quién", () => {
    const yo = sample([t("Provenza", "Karol G"), t("Monaco", "Bad Bunny"), t("Yellow", "Coldplay")]);
    const ana = sample([t("Provenza", "Karol G"), t("Monaco", "Bad Bunny"), t("Lalala", "Y2K")]);
    const leo = sample([t("Provenza", "Karol G"), t("Fix You", "Coldplay")]);
    const result = buildGroupFusion([
      { id: "yo", name: "Tú", sample: yo }, { id: "ana", name: "Ana", sample: ana }, { id: "leo", name: "Leo", sample: leo },
    ]);
    expect(result.tracks[0]).toMatchObject({ title: "Provenza", by: ["Tú", "Ana", "Leo"] });
    expect(result.tracks[1]).toMatchObject({ title: "Monaco", by: ["Tú", "Ana"] });
    expect(result.shared).toBe(2);
    expect(result.tracks.map((x) => x.title).sort()).toEqual(["Fix You", "Lalala", "Monaco", "Provenza", "Yellow"]);
    // Coldplay lo escuchan dos: sus canciones van antes que las de Y2K.
    const titles = result.tracks.map((x) => x.title);
    expect(titles.indexOf("Yellow")).toBeLessThan(titles.indexOf("Lalala"));
    expect(result.sharedArtists).toContain("Karol G");
    expect(result.affinity).toBeGreaterThan(0);
  });
});

describe("nombre de la fusión", () => {
  it("lista a todos con comas y «y»", async () => {
    const { fusionTitle } = await import("@/lib/lab/fusion-playlist");
    expect(fusionTitle([{ id: "a", name: "Mapu" }])).toBe("Fusión: tú y Mapu");
    expect(fusionTitle([{ id: "a", name: "Mapu" }, { id: "b", name: "Leo" }])).toBe("Fusión: tú, Mapu y Leo");
  });
});
