import type { Track } from "@/lib/types";

/** Las dos canciones del duelo: las dos siguientes de la cola, o las dos peticiones más votadas. */
export function duelCandidates(queue: readonly Track[], index: number): [Track, Track] | null {
  const upcoming: Track[] = [];
  for (const track of queue.slice(index + 1)) {
    if (!upcoming.some((item) => item.key === track.key)) upcoming.push(track);
    if (upcoming.length === 2) return [upcoming[0], upcoming[1]];
  }
  return null;
}

/** Cola con `winner` justo después de la actual (y sin repetirla más adelante). */
export function queueWithNext(queue: readonly Track[], index: number, winner: Track): Track[] {
  const head = queue.slice(0, index + 1);
  const tail = queue.slice(index + 1).filter((track) => track.key !== winner.key);
  return [...head, winner, ...tail];
}

/** Segundos que faltan para cerrar la votación (nunca negativos). */
export function duelSecondsLeft(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}
