/** Trivia con tu propia música: preguntas armadas solo con tu historial (nada sale del teléfono). */
import type { ListeningEntry } from "@/lib/listening-history";
import { artistLine, type Track } from "@/lib/types";

export interface TriviaQuestion {
  id: string;
  kind: "topTrack" | "whoSings" | "topArtist" | "lyric" | "firstPlay";
  prompt: string;
  options: string[];
  answer: number;
  /** Canción de la que trata (para mostrar la portada o reproducir un fragmento). */
  track?: Track;
  detail?: string;
}

type Random = () => number;

function shuffle<T>(items: T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Arma 4 opciones (la correcta + 3 distintas) en orden aleatorio. */
function withOptions(correct: string, pool: string[], random: Random): { options: string[]; answer: number } | null {
  const wrong = shuffle([...new Set(pool.filter((value) => value && value !== correct))], random).slice(0, 3);
  if (wrong.length < 3) return null;
  const options = shuffle([correct, ...wrong], random);
  return { options, answer: options.indexOf(correct) };
}

const MONTH_MS = 30 * 86_400_000;

/** Genera hasta `count` preguntas variadas. Necesita algo de historial (≥ 8 canciones distintas). */
export function buildTrivia(entries: readonly ListeningEntry[], now = Date.now(), count = 8, random: Random = Math.random): TriviaQuestion[] {
  const recent = entries.filter((entry) => now - entry.playedAt <= MONTH_MS);
  const source = recent.length >= 20 ? recent : [...entries];
  const plays = new Map<string, { track: Track; plays: number; first: number }>();
  const artists = new Map<string, number>();
  for (const entry of source) {
    const current = plays.get(entry.track.key) ?? { track: entry.track, plays: 0, first: entry.playedAt };
    current.plays++;
    current.first = Math.min(current.first, entry.playedAt);
    plays.set(entry.track.key, current);
    const artist = entry.track.artists[0]?.name;
    if (artist) artists.set(artist, (artists.get(artist) ?? 0) + 1);
  }
  const ranked = [...plays.values()].sort((a, b) => b.plays - a.plays);
  if (ranked.length < 8) return [];
  const titles = ranked.map((item) => item.track.title);
  const artistNames = [...artists.keys()];
  const period = recent.length >= 20 ? "este mes" : "en tu historial";
  const questions: TriviaQuestion[] = [];

  // 1) La más escuchada (solo si hay un claro ganador).
  if (ranked[0].plays > ranked[1].plays) {
    const options = withOptions(ranked[0].track.title, ranked.slice(1, 10).map((item) => item.track.title), random);
    if (options) questions.push({ id: "top-track", kind: "topTrack", prompt: `¿Cuál fue tu canción más escuchada ${period}?`, ...options, track: ranked[0].track, detail: `La pusiste ${ranked[0].plays} veces.` });
  }
  // 2) El artista que más sonó.
  const topArtists = [...artists.entries()].sort((a, b) => b[1] - a[1]);
  if (topArtists.length >= 4 && topArtists[0][1] > topArtists[1][1]) {
    const options = withOptions(topArtists[0][0], topArtists.slice(1, 10).map(([name]) => name), random);
    if (options) questions.push({ id: "top-artist", kind: "topArtist", prompt: `¿Qué artista sonó más ${period}?`, ...options, detail: `${topArtists[0][1]} reproducciones.` });
  }
  // 3) ¿Quién canta…? con varias canciones distintas.
  for (const item of shuffle(ranked.slice(0, 30), random)) {
    if (questions.filter((question) => question.kind === "whoSings").length >= 3) break;
    const correct = item.track.artists[0]?.name;
    if (!correct) continue;
    const options = withOptions(correct, artistNames, random);
    if (options) questions.push({ id: `who-${item.track.key}`, kind: "whoSings", prompt: `¿Quién canta «${item.track.title}»?`, ...options, track: item.track, detail: artistLine(item.track) });
  }
  // 4) ¿Cuál escuchaste primero?
  const pair = shuffle(ranked.slice(0, 20), random).slice(0, 4);
  if (pair.length === 4 && new Set(pair.map((item) => item.track.title)).size === 4) {
    const first = [...pair].sort((a, b) => a.first - b.first)[0];
    const options = shuffle(pair.map((item) => item.track.title), random);
    questions.push({ id: "first-play", kind: "firstPlay", prompt: `¿Cuál de estas escuchaste primero ${period}?`, options, answer: options.indexOf(first.track.title), track: first.track, detail: new Date(first.first).toLocaleDateString("es", { day: "numeric", month: "long" }) });
  }
  return shuffle(questions, random).slice(0, count).map((question) => ({ ...question, options: question.options.map((option) => option.slice(0, 80)) }));
}

/** Pregunta de «completa la letra» a partir de un verso: oculta una palabra larga. */
export function lyricQuestion(track: Track, lines: readonly string[], random: Random = Math.random): TriviaQuestion | null {
  const candidates = lines.map((line) => line.trim()).filter((line) => line.split(/\s+/).length >= 5 && line.length <= 90);
  if (candidates.length < 2) return null;
  const line = candidates[Math.floor(random() * candidates.length)];
  const words = line.split(/\s+/);
  const clean = (word: string) => word.replace(/[^\p{L}\p{N}']/gu, "");
  const index = words.map((word, i) => ({ i, word: clean(word) })).filter(({ word }) => word.length >= 4).sort((a, b) => b.word.length - a.word.length)[0]?.i;
  if (index === undefined) return null;
  const correct = clean(words[index]);
  const pool = candidates.flatMap((other) => other.split(/\s+/).map(clean)).filter((word) => word.length >= 4 && word.toLowerCase() !== correct.toLowerCase());
  const options = withOptions(correct.toLowerCase(), pool.map((word) => word.toLowerCase()), random);
  if (!options) return null;
  const masked = words.map((word, i) => (i === index ? "____" : word)).join(" ");
  return { id: `lyric-${track.key}`, kind: "lyric", prompt: `Completa la letra de «${track.title}»: “${masked}”`, ...options, track, detail: line };
}

export function triviaShareText(score: number, total: number): string {
  const stars = "★".repeat(score) + "☆".repeat(Math.max(0, total - score));
  return `Saqué ${score}/${total} en la trivia de mi música en ONDA ${stars}\n¿Cuánto conoces lo que escuchas?`;
}
