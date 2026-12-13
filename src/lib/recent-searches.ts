"use client";

import { useSyncExternalStore } from "react";
import type { Track } from "@/lib/types";

/**
 * «Recientes» de Buscar, estilo Spotify: entidades tocadas desde la búsqueda
 * (canciones, artistas, álbumes y playlists) con su portada, para mostrarlas
 * en una lista vertical cuando la caja está vacía. Distinto del historial de
 * TEXTOS de búsqueda (search-history), que alimenta las sugerencias.
 */

export type RecentSearchEntry =
  | { kind: "track"; key: string; track: Track }
  | { kind: "query"; key: string; query: string }
  | {
      kind: "artist" | "album" | "playlist";
      key: string;
      id: string;
      title: string;
      subtitle: string;
      image: string | null;
    };

const KEY = "onda.recent_searches_v1";
const MAX = 12;

const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/* Snapshot ESTABLE por identidad (mismo patrón que search-history): si cada
   llamada devolviera un array nuevo, useSyncExternalStore entraría en bucle. */
const EMPTY: RecentSearchEntry[] = [];
let cacheRaw: string | null | undefined;
let cacheList: RecentSearchEntry[] = EMPTY;

function isEntry(x: unknown): x is RecentSearchEntry {
  if (!x || typeof x !== "object") return false;
  const e = x as Record<string, unknown>;
  if (typeof e.key !== "string" || !e.key) return false;
  if (e.kind === "track") return Boolean(e.track && typeof e.track === "object");
  if (e.kind === "query") return typeof e.query === "string" && e.query.length > 0;
  return (
    (e.kind === "artist" || e.kind === "album" || e.kind === "playlist") &&
    typeof e.id === "string" &&
    typeof e.title === "string"
  );
}

export function getRecentSearches(): RecentSearchEntry[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === cacheRaw) return cacheList;
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    cacheList = Array.isArray(list) ? list.filter(isEntry) : EMPTY;
    cacheRaw = raw;
    return cacheList;
  } catch {
    return EMPTY;
  }
}

function persist(next: RecentSearchEntry[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* sin espacio: se conserva lo previo */
  }
  emit();
}

/** Registra una entidad tocada desde la búsqueda (dedupe por key, al frente). */
export function recordRecentSearch(entry: RecentSearchEntry): void {
  if (typeof window === "undefined") return;
  const next = [entry, ...getRecentSearches().filter((x) => x.key !== entry.key)].slice(0, MAX);
  persist(next);
}

/** Quita una entrada concreta (botón «✕» de la fila). */
export function removeRecentSearch(key: string): void {
  if (typeof window === "undefined") return;
  persist(getRecentSearches().filter((x) => x.key !== key));
}

export function clearRecentSearches(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* noop */
  }
  emit();
}

/** Entrada de texto buscado (fila con lupa, como Spotify). */
export function queryEntry(query: string): RecentSearchEntry {
  return { kind: "query", key: `query:${query.trim().toLocaleLowerCase()}`, query: query.trim() };
}

const MIGRATED_KEY = "onda.recent_searches_migrated_v1";

/**
 * Siembra ÚNICA desde el historial de textos viejo (onda.search_history_v1):
 * sin esto, tras actualizar la app «Recientes» saldría vacío aunque el
 * usuario lleve meses buscando. Corre una sola vez (flag en localStorage).
 */
export function migrateFromSearchHistory(history: string[]): void {
  if (typeof window === "undefined") return;
  try {
    if (localStorage.getItem(MIGRATED_KEY)) return;
    localStorage.setItem(MIGRATED_KEY, "1");
  } catch {
    return;
  }
  if (getRecentSearches().length > 0 || history.length === 0) return;
  const seeded = history.slice(0, MAX).map((q) => queryEntry(q));
  persist(seeded);
}

/** Hook reactivo (snapshot server = [] para hidratación). */
export function useRecentSearches(): RecentSearchEntry[] {
  return useSyncExternalStore(subscribe, getRecentSearches, () => EMPTY);
}
