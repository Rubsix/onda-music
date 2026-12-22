import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export type Random = () => number;

/** Canciones distintas del historial con cuántas veces sonaron. */
export function roulettePool(entries: readonly ListeningEntry[]): { track: Track; plays: number }[] {
  const map = new Map<string, { track: Track; plays: number }>();
  for (const entry of entries) {
    const current = map.get(entry.track.key) ?? { track: entry.track, plays: 0 };
    current.plays++;
    map.set(entry.track.key, current);
  }
  return [...map.values()];
}

/**
 * Gira la ruleta: favorece lo que menos suena (peso 1/√veces), para que no salga siempre
 * tu canción más repetida. `avoid` evita repetir la última que salió.
 */
export function spinRoulette(pool: readonly { track: Track; plays: number }[], random: Random = Math.random, avoid?: string): Track | null {
  const options = pool.filter((item) => item.track.key !== avoid);
  if (!options.length) return pool[0]?.track ?? null;
  const weights = options.map((item) => 1 / Math.sqrt(Math.max(1, item.plays)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let target = random() * total;
  for (let index = 0; index < options.length; index++) {
    target -= weights[index];
    if (target <= 0) return options[index].track;
  }
  return options[options.length - 1].track;
}

/** Tras la elegida, más canciones del mismo artista y luego otras al azar, sin repetir. */
export function rouletteQueue(winner: Track, pool: readonly { track: Track; plays: number }[], random: Random = Math.random, size = 25): Track[] {
  const artist = winner.artists[0]?.name.toLowerCase();
  const rest = pool.map((item) => item.track).filter((track) => track.key !== winner.key);
  const same = rest.filter((track) => track.artists.some((item) => item.name.toLowerCase() === artist)).slice(0, 4);
  const others = rest.filter((track) => !same.includes(track));
  for (let index = others.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [others[index], others[swap]] = [others[swap], others[index]];
  }
  return [winner, ...same, ...others].slice(0, size);
}
