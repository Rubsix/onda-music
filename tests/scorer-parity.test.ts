import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scoreYoutubeCandidate } from "@/lib/youtube-server";

const web = readFileSync("src/lib/youtube-server.ts", "utf8");
const android = readFileSync("android/app/src/main/java/app/onda/music/SongScorer.java", "utf8");

const words = (source: string, start: string, end: string) => {
  const from = source.indexOf(start);
  expect(from, `no se encontró «${start}»`).toBeGreaterThanOrEqual(0);
  const body = source.slice(from, source.indexOf(end, from));
  const found = [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  expect(found.length).toBeGreaterThan(0);
  return [...new Set(found)].sort();
};
const score = (title: string, byline: string, album: string | null = null) => scoreYoutubeCandidate(
  { videoId: "abcdefghijk", title, byline, seconds: 213, fromMusic: false, album },
  "Inevitable", "Shakira", 213_000, album ?? "",
);

describe("la web y Android eligen el mismo video", () => {
  // Si cambias una lista en un lado, cámbiala en el otro: si no, la misma canción suena distinta.
  it.each([
    ["VERSION_MARKERS", "HARD_VERSION_WORDS"],
    ["PENALIZED_MARKERS", "VERSION_WORDS"],
    ["LIVE_MARKERS", "LIVE_WORDS"],
    ["ACOUSTIC_MARKERS", "ACOUSTIC_WORDS"],
    ["TITLE_NOISE", "TITLE_NOISE"],
  ])("%s coincide con SongScorer.%s", (webName, androidName) => {
    expect(words(web, `const ${webName} = new Set([`, "])"))
      .toEqual(words(android, `Set<String> ${androidName} = `, "));"));
  });

  it("una reacción, un tutorial o una letra quedan por debajo de la canción", () => {
    const song = score("Inevitable", "Shakira");
    for (const title of ["Inevitable Reaction", "Inevitable Guitar Tutorial", "Inevitable (Bass Boosted)", "Inevitable (Letra)"]) {
      expect(score(title, "Shakira"), title).toBeLessThanOrEqual(song - 20);
    }
  });

  it("en un disco homónimo no acepta otra de sus canciones", () => {
    const album = "After Hours";
    const points = (title: string) => scoreYoutubeCandidate(
      { videoId: "abcdefghijk", title, byline: `The Weeknd • ${album}`, seconds: 0, fromMusic: true, album },
      "After Hours", "The Weeknd", 361_000, album,
    );
    expect(points("After Hours")).toBeGreaterThanOrEqual(60);
    expect(points("Faith")).toBe(Number.NEGATIVE_INFINITY);
  });

  it("no castiga un álbum oficial por llamarse «Deluxe Version»", () => {
    const album = "Oral Fixation (Deluxe Version)";
    expect(score("Inevitable", `Shakira • ${album}`, album)).toBe(score("Inevitable", "Shakira", album));
  });
});
