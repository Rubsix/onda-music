import type { Track } from "@/lib/types";

export interface LyricsGuessLine {
  words?: unknown;
}

export function normalizeLyricsGuess(value: string): string {
  return value
    .toLocaleLowerCase("es-CO")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Pick a useful lyric line without discarding songs whose title appears in the chorus. */
export function chooseLyricsClue(lines: LyricsGuessLine[], random = Math.random): string | null {
  const cleaned = lines
    .map((line) => typeof line.words === "string" ? line.words.replace(/\s+/g, " ").trim() : "")
    .filter((line) => line.length >= 12 && line.length <= 180 && !/^\[?(?:instrumental|music|intro|outro)\]?$/i.test(line));
  if (cleaned.length === 0) return null;
  return cleaned[Math.min(cleaned.length - 1, Math.floor(random() * cleaned.length))];
}

export function isLyricsGuessCorrect(answer: string, track: Track): boolean {
  const guess = normalizeLyricsGuess(answer);
  if (!guess) return false;

  const title = track.title.replace(/\s*(?:\(|\[)?\s*(?:feat\.?|ft\.?|with)\b.*$/i, "").trim();
  const candidates = [
    track.title,
    title,
    ...track.artists.map((artist) => artist.name),
    ...track.artists.flatMap((artist) => [`${track.title} ${artist.name}`, `${title} ${artist.name}`]),
    `${track.title} ${track.artists.map((artist) => artist.name).join(" ")}`,
    `${title} ${track.artists.map((artist) => artist.name).join(" ")}`,
  ].map(normalizeLyricsGuess).filter(Boolean);

  return candidates.includes(guess);
}
