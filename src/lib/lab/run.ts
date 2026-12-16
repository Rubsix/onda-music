/** Modo correr: la música sigue tu paso. */

/** Pasos por minuto → tempo objetivo (múltiplo de 5, entre 120 y 185). null si no estás corriendo. */
export function cadenceBucket(stepsPerMinute: number): number | null {
  if (!(stepsPerMinute >= 110)) return null;
  return Math.max(120, Math.min(185, Math.round(stepsPerMinute / 5) * 5));
}

/** Búsquedas para un tempo (en español e inglés, las dos dan buenos resultados). */
export function runQueries(bpm: number): string[] {
  return [`running ${bpm} bpm`, `${bpm} bpm workout`, `música para correr ${bpm} bpm`];
}

/**
 * Decide si cambiar la música: el tempo nuevo debe diferir ≥ 10 del actual y
 * mantenerse estable 20 s (para que un semáforo no cambie la lista).
 */
export function shouldRetune(current: number | null, candidate: number | null, stableSinceMs: number, now: number): boolean {
  if (candidate === null) return false;
  if (current !== null && Math.abs(candidate - current) < 10) return false;
  return now - stableSinceMs >= 20_000;
}
