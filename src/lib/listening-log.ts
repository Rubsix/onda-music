"use client";

/**
 * Registro ampliado de escuchas (hasta 50.000) para las estadísticas.
 *
 * El historial "reciente" sigue en localStorage (5.000, rápido y síncrono, y es
 * lo que se sincroniza con la nube). Ese almacenamiento ronda los 5 MB, así que
 * no da para más. Este registro vive en IndexedDB, que admite mucho más, y
 * guarda una versión ligera de cada canción.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ListeningEntry, ListeningHistoryDeletionState } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export const LISTENING_LOG_LIMIT = 50_000;
const DB_PREFIX = "onda-listening-log:";
const STORE = "plays";

/** Canción sin marcas de reproducción ni campos efímeros: ocupa menos y no arrastra brillos. */
export function compactTrack(track: Track): Track {
  return {
    key: track.key,
    spotifyId: track.spotifyId ?? null,
    uri: track.uri ?? null,
    title: track.title,
    artists: (track.artists ?? []).map((artist) => ({ id: artist.id ?? null, name: artist.name })),
    album: track.album ? { id: track.album.id ?? null, name: track.album.name } : null,
    image: track.image ?? null,
    durationMs: track.durationMs,
    explicit: Boolean(track.explicit),
    ...(track.videoId ? { videoId: track.videoId } : {}),
    ...(track.source ? { source: track.source } : {}),
  };
}

export function compactEntry(entry: ListeningEntry): ListeningEntry {
  return {
    id: entry.id,
    playedAt: entry.playedAt,
    track: compactTrack(entry.track),
    ...(entry.playlist ? { playlist: entry.playlist } : {}),
  };
}

/**
 * Une el registro ampliado con el historial reciente: sin duplicados, respeta
 * lo borrado (ids eliminados y "borrar todo") y conserva las más recientes.
 */
export function mergeListeningLog(
  log: readonly ListeningEntry[],
  recent: readonly ListeningEntry[],
  deletions: ListeningHistoryDeletionState,
  limit = LISTENING_LOG_LIMIT,
): ListeningEntry[] {
  const deleted = new Set(deletions.deletedIds);
  const byId = new Map<string, ListeningEntry>();
  for (const entry of [...recent, ...log]) {
    if (byId.has(entry.id) || deleted.has(entry.id)) continue;
    if (deletions.clearedAt > 0 && entry.playedAt <= deletions.clearedAt) continue;
    byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => b.playedAt - a.playedAt).slice(0, limit);
}

/** Entradas del historial reciente que aún no están en el registro. */
export function missingFromLog(log: readonly ListeningEntry[], recent: readonly ListeningEntry[]): ListeningEntry[] {
  const ids = new Set(log.map((entry) => entry.id));
  return recent.filter((entry) => !ids.has(entry.id));
}

/* ───────────── IndexedDB ───────────── */

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDb(scope: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_PREFIX + scope, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("playedAt", "playedAt");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function readAll(scope: string): Promise<ListeningEntry[]> {
  const db = await openDb(scope);
  try {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
    const rows = await new Promise<ListeningEntry[]>((resolve, reject) => {
      request.onsuccess = () => resolve((request.result as ListeningEntry[]) ?? []);
      request.onerror = () => reject(request.error);
    });
    return rows.filter((row) => row && typeof row.id === "string" && row.track?.key);
  } finally {
    db.close();
  }
}

async function writeEntries(scope: string, entries: readonly ListeningEntry[]): Promise<void> {
  if (!entries.length) return;
  const db = await openDb(scope);
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    for (const entry of entries) store.put(compactEntry(entry));
    await done(tx);
  } finally {
    db.close();
  }
}

async function deleteEntries(scope: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const db = await openDb(scope);
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    for (const id of ids) store.delete(id);
    await done(tx);
  } finally {
    db.close();
  }
}

async function clearAll(scope: string): Promise<void> {
  const db = await openDb(scope);
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await done(tx);
  } finally {
    db.close();
  }
}

/* ───────────── Memoria compartida ───────────── */

const memory = new Map<string, ListeningEntry[]>();
const loading = new Map<string, Promise<ListeningEntry[]>>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  listeners.forEach((listener) => listener());
}

function loadScope(scope: string): Promise<ListeningEntry[]> {
  const cached = memory.get(scope);
  if (cached) return Promise.resolve(cached);
  const pending = loading.get(scope);
  if (pending) return pending;
  const promise = (hasIndexedDb() ? readAll(scope) : Promise.resolve([]))
    .catch(() => [] as ListeningEntry[])
    .then((rows) => {
      memory.set(scope, rows);
      loading.delete(scope);
      emit();
      return rows;
    });
  loading.set(scope, promise);
  return promise;
}

/** Recorta lo más antiguo cuando se pasa del límite. */
async function trim(scope: string): Promise<void> {
  const rows = memory.get(scope);
  if (!rows || rows.length <= LISTENING_LOG_LIMIT) return;
  const sorted = [...rows].sort((a, b) => b.playedAt - a.playedAt);
  const kept = sorted.slice(0, LISTENING_LOG_LIMIT);
  const dropped = sorted.slice(LISTENING_LOG_LIMIT).map((entry) => entry.id);
  memory.set(scope, kept);
  if (hasIndexedDb()) await deleteEntries(scope, dropped).catch(() => undefined);
}

/** Guarda escuchas en el registro ampliado (sin bloquear la reproducción). */
export function logListeningEntries(scope: string, entries: readonly ListeningEntry[]): void {
  if (typeof window === "undefined" || !entries.length) return;
  void loadScope(scope).then(async (rows) => {
    const fresh = missingFromLog(rows, entries);
    if (!fresh.length) return;
    memory.set(scope, [...fresh.map(compactEntry), ...rows]);
    emit();
    if (hasIndexedDb()) await writeEntries(scope, fresh).catch(() => undefined);
    await trim(scope);
  });
}

export function forgetLoggedEntry(scope: string, id: string): void {
  if (typeof window === "undefined") return;
  const rows = memory.get(scope);
  if (rows) {
    memory.set(scope, rows.filter((entry) => entry.id !== id));
    emit();
  }
  if (hasIndexedDb()) void deleteEntries(scope, [id]).catch(() => undefined);
}

export function clearLoggedHistory(scope: string): void {
  if (typeof window === "undefined") return;
  memory.set(scope, []);
  emit();
  if (hasIndexedDb()) void clearAll(scope).catch(() => undefined);
}

/** Solo para tests. */
export function resetListeningLogMemory(): void {
  memory.clear();
  loading.clear();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Historial ampliado (hasta 50.000 escuchas) para las estadísticas. Mientras
 * carga devuelve el reciente, así la vista nunca queda vacía.
 */
export function useExtendedListeningHistory(
  scope: string,
  recent: ListeningEntry[],
  deletions: ListeningHistoryDeletionState,
): { entries: ListeningEntry[]; loaded: boolean } {
  const tick = useSyncExternalStore(subscribe, () => version, () => 0);
  const [ready, setReady] = useState(() => memory.has(scope));

  useEffect(() => {
    let cancelled = false;
    void loadScope(scope).then(() => { if (!cancelled) setReady(true); });
    return () => { cancelled = true; };
  }, [scope]);

  // Lo reciente que aún no está en el registro (p. ej. escuchas de antes de esta versión).
  useEffect(() => {
    if (!ready) return;
    const rows = memory.get(scope) ?? [];
    const missing = missingFromLog(rows, recent);
    if (missing.length) logListeningEntries(scope, missing);
  }, [ready, scope, recent]);

  const entries = useMemo(() => {
    void tick;
    const rows = memory.get(scope) ?? [];
    return mergeListeningLog(rows, recent, deletions);
  }, [tick, scope, recent, deletions]);

  return { entries, loaded: ready };
}
