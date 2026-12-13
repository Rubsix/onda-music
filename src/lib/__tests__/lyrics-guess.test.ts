import { describe, expect, it } from "vitest";
import { chooseLyricsClue, isLyricsGuessCorrect, normalizeLyricsGuess } from "@/lib/lyrics-guess";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "track-1",
  spotifyId: "track-1",
  uri: "spotify:track:track-1",
  title: "Corazón de papel (feat. Lila)",
  artists: [{ id: "artist-1", name: "José Luz" }, { id: "artist-2", name: "Lila" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
};

describe("juego de adivinar por la letra", () => {
  it("normaliza tildes, signos y espacios", () => {
    expect(normalizeLyricsGuess("  ¿JOSÉ   LUZ!? ")).toBe("jose luz");
  });

  it("acepta título, título base o artista sin exigir mayúsculas ni tildes", () => {
    expect(isLyricsGuessCorrect("corazon de papel", track)).toBe(true);
    expect(isLyricsGuessCorrect("JOSE LUZ", track)).toBe(true);
    expect(isLyricsGuessCorrect("Corazón de papel - José Luz", track)).toBe(true);
  });

  it("elige líneas de letra aunque repitan el título y descarta fragmentos inútiles", () => {
    const clue = chooseLyricsClue([
      { words: "♪" },
      { words: "Corazón de papel, vuelve a latir conmigo" },
      { words: "[Instrumental]" },
    ], () => 0.5);
    expect(clue).toBe("Corazón de papel, vuelve a latir conmigo");
  });

  it("no acepta respuestas vacías o aleatorias", () => {
    expect(isLyricsGuessCorrect("", track)).toBe(false);
    expect(isLyricsGuessCorrect("otra canción", track)).toBe(false);
  });
});
