import type { Track } from "@/lib/types";

export type Random = () => number;

/** Un gajo de la ruleta: nombre, color y las búsquedas que llenan la lista. */
export interface RouletteGenre {
  id: string;
  label: string;
  color: string;
  queries: readonly string[];
}

export const GENRES: readonly RouletteGenre[] = [
  { id: "reggaeton", label: "Reggaetón", color: "#e11d48", queries: ['genre:"reggaeton"', "reggaeton éxitos", "perreo"] },
  { id: "pop", label: "Pop", color: "#db2777", queries: ['genre:"pop"', "pop hits", "pop en español"] },
  { id: "rock", label: "Rock", color: "#9333ea", queries: ['genre:"rock"', "rock clásico", "rock en español"] },
  { id: "hiphop", label: "Hip hop", color: "#4f46e5", queries: ['genre:"hip hop"', "rap", "hip hop clásico"] },
  { id: "salsa", label: "Salsa", color: "#2563eb", queries: ['genre:"salsa"', "salsa clásica", "salsa romántica"] },
  { id: "bachata", label: "Bachata", color: "#0891b2", queries: ['genre:"bachata"', "bachata romántica", "bachata éxitos"] },
  { id: "electronica", label: "Electrónica", color: "#059669", queries: ['genre:"edm"', 'genre:"house"', "electrónica"] },
  { id: "indie", label: "Indie", color: "#65a30d", queries: ['genre:"indie"', "indie pop", "indie en español"] },
  { id: "rnb", label: "R&B", color: "#ca8a04", queries: ['genre:"r&b"', "r&b soul", "rnb"] },
  { id: "cumbia", label: "Cumbia", color: "#ea580c", queries: ['genre:"cumbia"', "cumbia", "cumbia sonidera"] },
  { id: "regional", label: "Regional mexicano", color: "#dc2626", queries: ['genre:"regional mexican"', "corridos", "banda"] },
  { id: "rock-latino", label: "Rock latino", color: "#7c3aed", queries: ['genre:"rock en espanol"', "rock latino", "rock nacional"] },
] as const;

export const TURN_SIZE = 10;
/** Saltos por turno: puedes pasar alguna canción, pero no vaciar el turno. */
export const TURN_SKIPS = 3;
export const SPIN_MS = 4_800;

/** Elige un gajo al azar; `avoid` evita que salga dos veces seguidas el mismo. */
export function pickGenre(count: number, random: Random = Math.random, avoid?: number): number {
  if (count <= 1) return 0;
  let index = Math.min(count - 1, Math.floor(random() * count));
  if (index === avoid) index = (index + 1 + Math.floor(random() * (count - 1))) % count;
  return index;
}

/**
 * Giro final (en grados, acumulado) para que el puntero de arriba quede en el centro del gajo
 * `index`. Siempre gira hacia delante y da al menos 5 vueltas; el `jitter` mueve el punto
 * dentro del gajo para que no pare siempre en el centro exacto.
 */
export function wheelTarget(currentDeg: number, index: number, count: number, random: Random = Math.random): number {
  const slice = 360 / count;
  const jitter = (random() - 0.5) * slice * 0.6;
  // El gajo i ocupa [i·slice, (i+1)·slice) medido desde arriba en el sentido del reloj; girar la
  // rueda R grados deja arriba el ángulo (360 − R mod 360).
  const wanted = (360 - (index * slice + slice / 2 + jitter)) % 360;
  const base = currentDeg - (((currentDeg % 360) + 360) % 360);
  let target = base + wanted;
  while (target < currentDeg + 5 * 360) target += 360;
  return target;
}

/** El gajo que queda bajo el puntero con la rueda girada `deg` grados. */
export function genreAt(deg: number, count: number): number {
  const top = (360 - (((deg % 360) + 360) % 360)) % 360;
  return Math.floor(top / (360 / count)) % count;
}

/** Diez canciones del género, sin repetir las de turnos anteriores, en orden al azar. */
export function pickTurnTracks(found: readonly Track[], played: ReadonlySet<string>, random: Random = Math.random, size = TURN_SIZE): Track[] {
  const fresh = found.filter((track) => !played.has(track.key));
  const pool = fresh.length >= size ? [...fresh] : [...fresh, ...found.filter((track) => played.has(track.key))];
  for (let index = pool.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  return pool.slice(0, size);
}

/** Retirarse se ofrece desde el segundo giro: el primero no tiene vuelta atrás. */
export function canRetire(turnsDone: number): boolean {
  return turnsDone >= 1;
}

/**
 * ¿Terminó el turno? La cola del turno va en orden y sin repetir (también en Android con la app
 * en segundo plano), así que termina cuando la última canción llegó al final: el reproductor se
 * para ahí. Pausar a mitad de canción no cuenta. Funciona igual al volver del segundo plano,
 * porque mira dónde está el reproductor y no qué canciones vio pasar la pantalla.
 */
export function turnFinished(state: {
  contextId: string | null;
  turnContext: string;
  queueIndex: number;
  queueLength: number;
  paused: boolean;
  buffering: boolean;
  positionMs: number;
  durationMs: number;
}): boolean {
  if (state.contextId !== state.turnContext || state.queueLength <= 0) return false;
  if (state.queueIndex < state.queueLength - 1) return false;
  if (!state.paused || state.buffering) return false;
  return state.durationMs <= 0 || state.positionMs >= state.durationMs - 3_000;
}

/** Canción del turno que suena (1…N), según la posición del reproductor en la cola del turno. */
export function turnProgress(queueIndex: number, queueLength: number): number {
  if (queueLength <= 0) return 0;
  return Math.min(queueLength, Math.max(1, queueIndex + 1));
}
