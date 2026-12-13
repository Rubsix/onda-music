/** Secure random integer in the half-open range [0, max). */
export function randomInt(max: number): number {
  if (!Number.isFinite(max) || max <= 1) return 0;
  const upper = Math.floor(max);
  const range = 0x1_0000_0000;
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;

  if (upper <= range && cryptoApi?.getRandomValues) {
    const limit = range - (range % upper);
    const buffer = new Uint32Array(1);
    do {
      cryptoApi.getRandomValues(buffer);
    } while (buffer[0] >= limit);
    return buffer[0] % upper;
  }

  return Math.floor(Math.random() * upper);
}

/** Fisher–Yates shuffle. Accepting an index picker keeps the algorithm testable. */
export function fisherYatesShuffle<T>(
  items: readonly T[],
  pickIndex: (max: number) => number = randomInt,
): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const picked = Math.max(0, Math.min(index, Math.floor(pickIndex(index + 1))));
    [shuffled[index], shuffled[picked]] = [shuffled[picked], shuffled[index]];
  }
  return shuffled;
}
