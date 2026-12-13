"use client";

/**
 * «Mejorar» playlist, al estilo de Spotify: intercala canciones recomendadas
 * entre las tuyas (1 cada 3), marcadas para que se vean. Puedes añadirlas a la
 * playlist con «+» o descartarlas; al apagarlo la playlist vuelve a ser la tuya.
 * El estado (encendido/apagado) se recuerda por playlist en este dispositivo.
 */

import { announceMusicDataChanged } from "@/lib/music-data-events";
import { useEffect, useState } from "react";
import type { Track } from "@/lib/types";

export const ENHANCE_EVERY = 3;
export const ENHANCE_MAX = 30;
export const ENHANCE_BADGE = "Mejorada";
const LS_KEY = "onda.enhance.v1";

/** Cuántas sugerencias pedir para una playlist de `count` canciones. */
export function enhanceCount(count: number): number {
  return Math.max(0, Math.min(ENHANCE_MAX, Math.ceil(count / ENHANCE_EVERY)));
}

/** Intercala: después de cada `every` canciones propias va una sugerencia. */
export function enhanceInterleave(base: readonly Track[], suggestions: readonly Track[], every = ENHANCE_EVERY): Track[] {
  const marked = suggestions.map((t) => ({ ...t, isRecommended: true, recommendBadge: ENHANCE_BADGE }));
  const out: Track[] = [];
  let s = 0;
  base.forEach((track, i) => {
    out.push(track);
    if ((i + 1) % every === 0 && s < marked.length) out.push(marked[s++]);
  });
  // Playlists muy cortas: lo que sobre va al final.
  while (s < marked.length && out.length < base.length + Math.ceil(base.length / every)) out.push(marked[s++]);
  return out;
}

function readAll(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(LS_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

const listeners = new Set<() => void>();

export function isEnhanced(playlistId: string): boolean {
  return readAll()[playlistId] === true;
}

/** Playlists con «Mejorar» encendido (para la nube). */
export function getEnhancedIds(): string[] {
  return Object.keys(readAll()).filter((id) => readAll()[id] === true);
}

/** Sustituye la lista entera (al aplicar la copia de la nube). */
export function replaceEnhancedIds(ids: readonly string[]): void {
  const all = Object.fromEntries(ids.map((id) => [id, true]));
  try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch { /* almacenamiento lleno */ }
  listeners.forEach((listener) => listener());
}

export function setEnhanced(playlistId: string, on: boolean): void {
  const all = readAll();
  if (on) all[playlistId] = true;
  else delete all[playlistId];
  try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch { /* almacenamiento lleno */ }
  listeners.forEach((listener) => listener());
  announceMusicDataChanged();
}

export function useEnhanced(playlistId: string): boolean {
  const [on, setOn] = useState(() => isEnhanced(playlistId));
  useEffect(() => {
    setOn(isEnhanced(playlistId));
    const listener = () => setOn(isEnhanced(playlistId));
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, [playlistId]);
  return on;
}
