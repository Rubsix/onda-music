/**
 * Wrapped Party: un quiz con TU Wrapped para que tus amigos adivinen qué
 * escuchaste. Cada quien juega a su ritmo durante 24 horas y aparece en la tabla.
 * Este módulo es puro (sirve en el cliente y en el servidor).
 */

export interface PartyQuestion {
  id: string;
  prompt: string;
  options: string[];
}
/** Pregunta con su respuesta: solo la conoce el servidor. */
export interface PartyQuestionWithAnswer extends PartyQuestion {
  answer: number;
}
export interface PartyResult { name: string; score: number; total: number; at: number }
export interface PartyPublic {
  code: string;
  hostName: string;
  periodLabel: string;
  questions: PartyQuestion[];
  results: PartyResult[];
  expiresAt: number;
}

export const PARTY_TTL_MS = 24 * 60 * 60 * 1000;
export const PARTY_MAX_PLAYERS = 60;

export interface PartySourceStats {
  periodLabel: string;
  totalMinutes: number;
  topArtists: string[];
  topTracks: { title: string; artist: string }[];
  topGenre?: string | null;
  soundStatus?: string | null;
  firstTrack?: string | null;
}

/** Barajado determinista (la misma fiesta siempre muestra el mismo orden). */
function seededShuffle<T>(items: T[], seed: string): T[] {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822519) >>> 0;
    const swap = hash % (index + 1);
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

const DECOY_ARTISTS = ["Bad Bunny", "Taylor Swift", "Karol G", "The Weeknd", "Feid", "Peso Pluma", "Shakira", "Drake", "Rosalía", "Billie Eilish", "Quevedo", "Dua Lipa"];
const DECOY_STATUSES = ["Casado", "En una relación estable", "Es complicado", "Relación abierta", "Soltero y explorando", "Relación a distancia"];

function question(id: string, prompt: string, correct: string, decoys: string[], seed: string): PartyQuestionWithAnswer | null {
  const unique = Array.from(new Set(decoys.filter((decoy) => decoy && decoy.toLocaleLowerCase("es") !== correct.toLocaleLowerCase("es"))));
  if (!correct || unique.length < 2) return null;
  const options = seededShuffle([correct, ...unique.slice(0, 3)], `${seed}:${id}`);
  return { id, prompt, options, answer: options.indexOf(correct) };
}

function minuteBuckets(minutes: number): { correct: string; decoys: string[] } {
  const ranges: [number, number][] = [[0, 500], [500, 2_000], [2_000, 5_000], [5_000, 15_000], [15_000, 40_000], [40_000, Infinity]];
  const label = ([from, to]: [number, number]) => to === Infinity ? `Más de ${from.toLocaleString("es-CO")}` : `${from.toLocaleString("es-CO")} – ${to.toLocaleString("es-CO")}`;
  const index = Math.max(0, ranges.findIndex(([from, to]) => minutes >= from && minutes < to));
  const neighbours = ranges.map((range, at) => ({ range, distance: Math.abs(at - index) })).filter((item) => item.distance > 0)
    .sort((a, b) => a.distance - b.distance).slice(0, 3).map((item) => label(item.range));
  return { correct: label(ranges[index]), decoys: neighbours };
}

export function buildPartyQuestions(stats: PartySourceStats, seed: string): PartyQuestionWithAnswer[] {
  const questions: (PartyQuestionWithAnswer | null)[] = [];
  const [topArtist, ...otherArtists] = stats.topArtists;
  if (topArtist) {
    questions.push(question("artist", `¿Cuál fue mi artista n.º 1 de ${stats.periodLabel}?`, topArtist, [...otherArtists, ...DECOY_ARTISTS], seed));
  }
  const [topTrack, ...otherTracks] = stats.topTracks;
  if (topTrack) {
    questions.push(question("track", "¿Cuál fue la canción que más repetí?", `${topTrack.title} — ${topTrack.artist}`,
      otherTracks.map((track) => `${track.title} — ${track.artist}`), seed));
  }
  const minutes = minuteBuckets(stats.totalMinutes);
  questions.push(question("minutes", "¿Cuántos minutos de música escuché?", minutes.correct, minutes.decoys, seed));
  if (stats.soundStatus) {
    questions.push(question("status", "¿Cuál es mi estado sentimental musical?", stats.soundStatus, DECOY_STATUSES, seed));
  }
  if (stats.firstTrack && otherTracks.length >= 2) {
    questions.push(question("first", "¿Con qué canción empecé?", stats.firstTrack,
      [topTrack ? `${topTrack.title} — ${topTrack.artist}` : "", ...otherTracks.map((track) => `${track.title} — ${track.artist}`)], seed));
  }
  if (otherArtists.length >= 3) {
    questions.push(question("artist-2", "¿Quién fue mi artista n.º 2?", otherArtists[0], [...otherArtists.slice(1), ...DECOY_ARTISTS], seed));
  }
  return questions.filter((item): item is PartyQuestionWithAnswer => Boolean(item)).slice(0, 6);
}

export function scorePartyAnswers(questions: readonly PartyQuestionWithAnswer[], answers: readonly unknown[]): number {
  let score = 0;
  questions.forEach((item, index) => { if (answers[index] === item.answer) score++; });
  return score;
}

export function partyVerdict(score: number, total: number): string {
  const ratio = total > 0 ? score / total : 0;
  if (ratio === 1) return "¡Te sabes mi año de memoria! 🏆";
  if (ratio >= 0.6) return "Me conoces bastante bien 🎧";
  if (ratio >= 0.3) return "Algo sabes… pero nos falta escuchar juntos 😅";
  return "¿Seguro que somos amigos? 🙈";
}
