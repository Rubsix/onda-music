"use client";

import { useSyncExternalStore } from "react";

/** Historial de búsquedas recientes (máx. 10, deduplicado por texto
    normalizado). Vive en localStorage; se muestra en la vista de
    exploración cuando la caja de búsqueda está vacía. */

const KEY = "onda.search_history_v1";
const MAX = 10;

let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/*
 * El snapshot de useSyncExternalStore debe ser ESTABLE por identidad:
 * si getSearchHistory() devolviera un array nuevo en cada llamada, React
 * entraria en un bucle de re-renders infinito ("This page couldn't load"
 * en producción). Caché con la cadena cruda de localStorage como clave.
 */
const EMPTY: string[] = [];
let cacheRaw: string | null | undefined;
let cacheList: string[] = EMPTY;

export function getSearchHistory(): string[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cacheRaw) return cacheList;
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    cacheList = Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : EMPTY;
    cacheRaw = raw;
    return cacheList;
  } catch {
    return EMPTY;
  }
}

/** Registra una búsqueda. El historial re-renderiza solo (store). */
export function recordSearch(query: string): void {
  const q = query.trim();
  if (q.length < 3 || typeof window === "undefined") return;
  const norm = q.toLowerCase();
  const next = [q, ...getSearchHistory().filter((x) => x.toLowerCase() !== norm)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sin espacio: se muestra el historial previo */
  }
  emit();
}

export function clearSearchHistory(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* noop */
  }
  emit();
}

/** Hook reactivo del historial (snapshot server = [] para hidratación). */
export function useSearchHistory(): string[] {
  return useSyncExternalStore(subscribe, getSearchHistory, () => []);
}
