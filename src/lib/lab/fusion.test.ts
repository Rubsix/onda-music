import { describe, expect, it } from "vitest";
import { buildFusion, tasteAffinity, topArtists, type TasteSample } from "@/lib/lab/fusion";

const t = (title: string, artist: string) => ({ key: `${title}-${artist}`, spotifyId: null, videoId: "abcdefghijk", title, artist, image: null, durationMs: 1 });
const sample = (tracks: ReturnType<typeof t>[]): TasteSample => ({ tracks, artists: topArtists(tracks), updatedAt: 1 });

describe("playlist fusión", () => {
  const mine = sample([t("Tití Me Preguntó", "Bad Bunny"), t("Provenza", "Karol G"), t("Yellow", "Coldplay"), t("Monaco", "Bad Bunny")]);
  const theirs = sample([t("Titi me pregunto", "Bad Bunny"), t("Bzrp 53", "Bizarrap"), t("Callaita", "Bad Bunny")]);

  it("pone primero lo de los dos, luego los artistas en común y después se turnan", () => {
    const result = buildFusion(mine, theirs);
    expect(result.shared).toBe(1);
    expect(result.tracks[0]).toMatchObject({ title: "Tití Me Preguntó", from: "both" });
    expect(result.tracks.slice(1, 3).map((x) => x.title)).toEqual(["Monaco", "Callaita"]);
    expect(result.tracks.map((x) => x.title)).toContain("Bzrp 53");
    expect(result.tracks).toHaveLength(6);
    expect(result.sharedArtists).toEqual(["Bad Bunny"]);
  });

  it("la afinidad sube con lo que comparten", () => {
    expect(tasteAffinity(mine, mine)).toBe(100);
    expect(tasteAffinity(mine, sample([t("Otra", "Nadie")]))).toBe(0);
    const middle = tasteAffinity(mine, theirs);
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(100);
  });
});
