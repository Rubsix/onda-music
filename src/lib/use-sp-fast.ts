"use client";

/* Carga progresiva de endpoints paginados de Spotify (useSpAllFast).
   Cache de modulo por key (mismo patron que lib/offline.ts):
   - la primera pagina se pinta en ~1 request (~100 items);
   - el resto sigue llegando en segundo plano y la lista crece;
   - reabrir la vista en la misma sesion de pagina es instantaneo
     (no hay re-fetch, a diferencia de SWR con dedupingInterval). */
import { useEffect, useState } from "react";

type Store<T, R> = {
  items: T[];
  done: boolean;
  error: Error | null;
  result: R | null;
  started: boolean;
  failedAt: number;
  /** Cuándo quedó completada la última carga (0 = nunca). */
  loadedAt: number;
  gen: number;
  /** Loader y plazo registrados por el consumidor activo (permite refreshSpFast). */
  loader: ((push: (items: T[]) => void) => Promise<R>) | null;
  refreshAfterMs: number;
  subs: Set<() => void>;
};

const stores = new Map<string, Store<unknown, unknown>>();

function getStore<T, R>(key: string): Store<T, R> {
  let s = stores.get(key);
  if (!s) {
    s = {
      items: [],
      done: false,
      error: null,
      result: null,
      started: false,
      failedAt: 0,
      loadedAt: 0,
      gen: 0,
      loader: null,
      refreshAfterMs: 0,
      subs: new Set(),
    };
    stores.set(key, s);
  }
  return s as Store<T, R>;
}

function emit<T, R>(s: Store<T, R>) {
  s.subs.forEach((f) => f());
}

export type SpFastSnap<T, R> = {
  items: T[];
  done: boolean;
  error: Error | null;
  result: R | null;
};

/** Tiempo de frescura por defecto: pasado este plazo la lista se revalida sola. */
export const SP_FAST_REFRESH_MS = 5 * 60_000;

/**
 * Lanza `loader` una vez por key; reintenta si falló hace mas de 30s; y si la
 * carga completada supera `refreshAfterMs`, REVALIDA en segundo plano (los
 * datos viejos quedan en pantalla hasta que llega la nueva primera página).
 * Un tick minutal cubre la app de Android, cuyo WebView puede vivir días.
 * `push` se llama con el acumulado ordenado en cada ronda de paginas.
 * El resultado final (si el loader devuelve algo) queda en `result`.
 */
/** Ejecuta el loader del store si toca (vacío, caducado o retryligero tras fallo). */
function runStore<T, R>(s: Store<T, R>): void {
  if (s.started || !s.loader) return;
  if (s.error && Date.now() - s.failedAt < 30_000) return;
  if (!s.done) {
    if (s.error) {
      s.error = null;
      s.items = [];
    }
  } else if (s.refreshAfterMs <= 0 || Date.now() - s.loadedAt < s.refreshAfterMs) {
    return; // Aún fresca: volver a la vista sigue siendo instantáneo.
  }
  s.started = true;
  const gen = ++s.gen;
  const push = (items: T[]) => {
    if (gen !== s.gen) return;
    s.items = items;
    emit(s);
  };
  Promise.resolve(s.loader(push))
    .then((r) => {
      if (gen !== s.gen) return;
      s.result = r;
      s.done = true;
      s.loadedAt = Date.now();
      s.started = false;
      emit(s);
    })
    .catch((e) => {
      if (gen !== s.gen) return;
      s.error = e instanceof Error ? e : new Error(String(e));
      s.failedAt = Date.now();
      s.started = false;
      emit(s);
    });
}

export function useSpAllFast<T, R = unknown>(
  key: string | null,
  loader: (push: (items: T[]) => void) => Promise<R>,
  refreshAfterMs = SP_FAST_REFRESH_MS,
): SpFastSnap<T, R> {
  const [snap, setSnap] = useState<SpFastSnap<T, R>>({
    items: [],
    done: false,
    error: null,
    result: null,
  });
  useEffect(() => {
    if (!key) return;
    const s = getStore<T, R>(key);
    s.loader = loader;
    s.refreshAfterMs = refreshAfterMs;
    const start = () => runStore(s);
    start();
    const tick = setInterval(start, 60_000);
    const sync = () =>
      setSnap({ items: s.items, done: s.done, error: s.error, result: s.result });
    s.subs.add(sync);
    sync();
    return () => {
      clearInterval(tick);
      s.subs.delete(sync);
    };
    // `loader` se recrea en cada render de la vista; la peticion va por key
    // (mismo contrato que SWR), asi que no entra en deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return snap;
}

/** Descarta la cache de una key: el siguiente consumidor re-hace la carga. */
export function invalidateSpFast(key: string): void {
  const s = stores.get(key);
  if (!s) return;
  s.items = [];
  s.done = false;
  s.error = null;
  s.result = null;
  s.started = false;
  s.failedAt = 0;
  s.loadedAt = 0;
  s.gen += 1;
  emit(s as Store<unknown, unknown>);
}

/**
 * Descarta y VUELVE a pedir al momento (aunque el consumidor siga montado):
 * lo usa el botón de actualizar. Si nadie está mirando la lista, queda como
 * invalidada y su próxima apertura carga sola.
 */
export function refreshSpFast(key: string): void {
  const s = stores.get(key) as Store<unknown, unknown> | undefined;
  if (!s) return;
  invalidateSpFast(key);
  runStore(s);
}

/** «Arrastrar para actualizar»: vuelve a pedir las listas que alguien está mirando. */
export function refreshWatchedSpFast(): number {
  let count = 0;
  for (const [key, store] of stores) {
    if (store.subs.size > 0 && store.loader) { refreshSpFast(key); count++; }
  }
  return count;
}

/** Parchea los items acumulados sin re-pedir (actualizacion optimista). */
export function transformSpFast<T, R = unknown>(
  key: string,
  fn: (items: T[]) => T[],
): void {
  const s = stores.get(key) as Store<T, R> | undefined;
  if (!s) return;
  s.items = fn(s.items);
  emit(s);
}
