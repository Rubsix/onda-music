/**
 * «Adivina la canción»: fragmentos de tus canciones sin ver el título y 4 opciones. Todo se arma
 * en el dispositivo con lo que ya escuchaste.
 */
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export interface GuessRound {
  track: Track;
  options: string[];
  answer: number;
  /** Desde dónde suena el fragmento (ms). */
  startMs: number;
}

export const GUESS_CLIP_MS = 15_000;
export const GUESS_ROUNDS = 8;
export const GUESS_CONTEXT = "lab:guess";

type Random = () => number;

function shuffle<T>(items: readonly T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function normalized(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/\s*[([].*$/, "").replace(/\s+-\s+.*$/, "").trim();
}

export function guessLabel(track: Track): string {
  const artist = track.artists[0]?.name;
  return artist ? `${track.title} · ${artist}` : track.title;
}

/**
 * Canciones candidatas: las que más escuchaste (máx. 60), sin repetir título (dos versiones de la
 * misma canción harían la respuesta ambigua) y de al menos 1 min para que haya un fragmento útil.
 */
export function guessPool(entries: readonly ListeningEntry[], limit = 60): Track[] {
  const plays = new Map<string, { track: Track; plays: number }>();
  for (const entry of entries) {
    const track = entry.track;
    if (!track?.key || !track.title || track.durationMs < 60_000) continue;
    const current = plays.get(track.key) ?? { track, plays: 0 };
    current.plays++;
    plays.set(track.key, current);
  }
  const titles = new Set<string>();
  const out: Track[] = [];
  for (const { track } of [...plays.values()].sort((a, b) => b.plays - a.plays)) {
    const title = normalized(track.title);
    if (!title || titles.has(title)) continue;
    titles.add(title);
    out.push(track);
    if (out.length >= limit) break;
  }
  return out;
}

/** Desde dónde suena: entre el 25 % y el 55 % (normalmente el coro), lejos del final. */
export function clipStart(durationMs: number, random: Random): number {
  const latest = Math.max(0, durationMs - GUESS_CLIP_MS - 5_000);
  const from = Math.min(latest, durationMs * 0.25);
  const to = Math.min(latest, durationMs * 0.55);
  return Math.round((from + (to - from) * random()) / 1000) * 1000;
}

/** Hasta `count` rondas con 4 opciones distintas cada una (hace falta al menos 4 canciones). */
/**
 * Las rondas salen primero de `ready` (canciones que ya están en el teléfono: el fragmento suena al
 * instante y aunque YouTube esté rechazando la red); las opciones falsas, de todo el historial.
 */
export function buildGuessRounds(pool: readonly Track[], count = GUESS_ROUNDS, random: Random = Math.random, ready: ReadonlySet<string> = new Set()): GuessRound[] {
  if (pool.length < 4) return [];
  const mixed = shuffle(pool, random);
  const picked = [...mixed.filter((track) => ready.has(track.key)), ...mixed.filter((track) => !ready.has(track.key))].slice(0, count);
  return picked.map((track) => {
    const title = normalized(track.title);
    const wrong = shuffle(pool.filter((other) => other.key !== track.key && normalized(other.title) !== title), random)
      .slice(0, 3).map(guessLabel);
    const options = shuffle([guessLabel(track), ...wrong], random);
    return { track, options, answer: options.indexOf(guessLabel(track)), startMs: clipStart(track.durationMs, random) };
  });
}

/** Más puntos cuanto antes aciertes: 100 al instante, 10 como mínimo si aciertas. */
export function guessPoints(correct: boolean, elapsedMs: number): number {
  if (!correct) return 0;
  return Math.max(10, Math.round(100 - Math.max(0, elapsedMs) / 150));
}

export function guessShareText(points: number, hits: number, rounds: number): string {
  return `Adiviné ${hits} de ${rounds} canciones por un fragmento en ONDA (${points} puntos). ¿Me ganas?`;
}
