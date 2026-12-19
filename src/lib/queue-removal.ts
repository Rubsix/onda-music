/**
 * Quitar canciones de la cola (por ejemplo, al borrar descargas) sin perder el
 * hilo: si la que suena sigue en la cola, sigue sonando en su nueva posición;
 * si se quitó, pasa a la siguiente que quede.
 */
export interface QueueRemoval<T> {
  /** La cola sin esas canciones, en el mismo orden. */
  queue: T[];
  /** Posición de la canción que sigue sonando, o de la que debe sonar ahora. */
  index: number;
  /** Entradas quitadas (una canción repetida en la cola cuenta cada vez). */
  removed: number;
  /** Se quitó la que sonaba: hay que pasar a `queue[index]`. */
  currentRemoved: boolean;
  /** Se quitó la que sonaba y no queda nada después: la cola terminó. */
  ended: boolean;
}

/**
 * Quita de `queue` toda canción cuya clave esté en `keys`.
 * Con `wrap` (repetir toda la cola), al quitar la última que sonaba se vuelve
 * a la primera que quede en vez de terminar.
 */
export function removeKeysFromQueue<T extends { key: string }>(
  queue: readonly T[],
  index: number,
  keys: Iterable<string>,
  wrap = false,
): QueueRemoval<T> {
  const gone = new Set(keys);
  const safe = Math.max(0, Math.min(queue.length - 1, Math.trunc(index) || 0));
  const kept: T[] = [];
  let next = -1;
  for (let i = 0; i < queue.length; i++) {
    if (gone.has(queue[i].key)) continue;
    // La actual si sigue; si no, la primera que quede después de ella.
    if (next < 0 && i >= safe) next = kept.length;
    kept.push(queue[i]);
  }
  const removed = queue.length - kept.length;
  const currentRemoved = removed > 0 && gone.has(queue[safe].key);
  let ended = false;
  if (next < 0) {
    if (kept.length && wrap) next = 0;
    else {
      next = Math.max(0, kept.length - 1);
      ended = currentRemoved;
    }
  }
  return { queue: kept, index: removed ? next : safe, removed, currentRemoved, ended };
}
