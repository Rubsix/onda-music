"use client";

/**
 * Controles de escucha al estilo Spotify:
 * - Ocultar una canción en una playlist: sigue en la lista (atenuada) pero se salta.
 * - Posponer (snooze) una canción 30 días: no suena en ningún lado hasta esa fecha.
 * - Excluir una playlist del perfil de gustos: lo que suene desde ella no cuenta
 *   para recomendaciones, estadísticas ni Wrapped.
 *
 * Se guarda en localStorage y se envía al servicio nativo, que salta lo oculto o
 * pospuesto aunque la app esté en segundo plano.
 */

import { useEffect, useState } from "react";
import type { Track } from "@/lib/types";
import { announceMusicDataChanged } from "@/lib/music-data-events";

export const SNOOZE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const LS_KEY = "onda.listening-controls.v1";

export interface SnoozedTrack { until: number; title: string; artist: string; image: string | null }

export interface ListeningControls {
  /** playlistId → claves ocultas en esa playlist. */
  hidden: Record<string, string[]>;
  /** clave → hasta cuándo está pospuesta. */
  snoozed: Record<string, SnoozedTrack>;
  /** Playlists cuya escucha no alimenta el perfil de gustos. */
  tasteExcluded: string[];
  /** «Permitir contenido explícito» (como en Spotify). Sin definir = permitido. */
  allowExplicit?: boolean;
}

const EMPTY: ListeningControls = { hidden: {}, snoozed: {}, tasteExcluded: [] };

let cache: { raw: string | null; value: ListeningControls } | null = null;

export function readListeningControls(): ListeningControls {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try { raw = localStorage.getItem(LS_KEY); } catch { return EMPTY; }
  if (cache && cache.raw === raw) return cache.value;
  let value = EMPTY;
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<ListeningControls>) : {};
    value = {
      hidden: parsed.hidden && typeof parsed.hidden === "object" ? parsed.hidden : {},
      snoozed: parsed.snoozed && typeof parsed.snoozed === "object" ? parsed.snoozed : {},
      tasteExcluded: Array.isArray(parsed.tasteExcluded) ? parsed.tasteExcluded.filter((id) => typeof id === "string") : [],
      ...(parsed.allowExplicit === false ? { allowExplicit: false } : {}),
    };
  } catch { /* datos corruptos: empezar de cero */ }
  cache = { raw, value };
  return value;
}

type Listener = (controls: ListeningControls) => void;
const listeners = new Set<Listener>();
let nativeSink: ((controls: ListeningControls) => void) | null = null;

/** El reproductor nativo recibe ocultas y pospuestas para saltarlas en segundo plano. */
export function registerListeningControlsSink(sink: ((controls: ListeningControls) => void) | null): void {
  nativeSink = sink;
  if (sink) sink(pruneExpired(readListeningControls()));
}

export function subscribeListeningControls(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function write(next: ListeningControls, updatedAt = Date.now()): void {
  const value: ListeningControls = {
    hidden: next.hidden,
    snoozed: next.snoozed,
    tasteExcluded: next.tasteExcluded,
    ...(next.allowExplicit === false ? { allowExplicit: false } : {}),
  };
  const raw = JSON.stringify({ ...value, updatedAt });
  try { localStorage.setItem(LS_KEY, raw); } catch { /* almacenamiento lleno */ }
  cache = { raw, value };
  nativeSink?.(value);
  for (const listener of listeners) listener(value);
  announceMusicDataChanged();
}

/** Fecha del último cambio guardado (para «gana el más reciente» al sincronizar). */
function storedUpdatedAt(key: string): number {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}") as { updatedAt?: unknown };
    return typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;
  } catch {
    return 0;
  }
}

export function getListeningControlsSync(): { updatedAt: number; value: ListeningControls } {
  return { updatedAt: storedUpdatedAt(LS_KEY), value: readListeningControls() };
}

/** Aplica la copia de la nube si es más reciente que la local. */
export function applySyncedListeningControls(remote: { updatedAt: number; value: ListeningControls }): boolean {
  if (typeof window === "undefined" || remote.updatedAt <= storedUpdatedAt(LS_KEY)) return false;
  write(remote.value, remote.updatedAt);
  return true;
}

function pruneExpired(controls: ListeningControls, now = Date.now()): ListeningControls {
  const snoozed = Object.fromEntries(Object.entries(controls.snoozed).filter(([, s]) => s.until > now));
  return Object.keys(snoozed).length === Object.keys(controls.snoozed).length ? controls : { ...controls, snoozed };
}

export function useListeningControls(): ListeningControls {
  const [controls, setControls] = useState<ListeningControls>(() => readListeningControls());
  useEffect(() => subscribeListeningControls(setControls), []);
  return controls;
}

/* ------------------------------- Ocultar ------------------------------- */

export function isHiddenIn(controls: ListeningControls, playlistId: string | null | undefined, key: string): boolean {
  return Boolean(playlistId && controls.hidden[playlistId]?.includes(key));
}

export function setHiddenIn(playlistId: string, track: Pick<Track, "key">, hidden: boolean): void {
  const controls = readListeningControls();
  const current = new Set(controls.hidden[playlistId] ?? []);
  if (hidden) current.add(track.key);
  else current.delete(track.key);
  const nextHidden = { ...controls.hidden };
  if (current.size > 0) nextHidden[playlistId] = [...current];
  else delete nextHidden[playlistId];
  write({ ...controls, hidden: nextHidden });
}

/* ------------------------------- Posponer ------------------------------- */

export function isSnoozed(controls: ListeningControls, key: string, now = Date.now()): boolean {
  const entry = controls.snoozed[key];
  return Boolean(entry && entry.until > now);
}

export function snoozeTrack(track: Track, days = SNOOZE_DAYS, now = Date.now()): void {
  const controls = pruneExpired(readListeningControls(), now);
  write({
    ...controls,
    snoozed: {
      ...controls.snoozed,
      [track.key]: { until: now + days * DAY_MS, title: track.title, artist: track.artists[0]?.name ?? "", image: track.image },
    },
  });
}

export function unsnoozeTrack(key: string): void {
  const controls = readListeningControls();
  const snoozed = { ...controls.snoozed };
  delete snoozed[key];
  write({ ...controls, snoozed });
}

/* --------------------- Excluir del perfil de gustos --------------------- */

export function isTasteExcluded(contextId: string | null | undefined, controls = readListeningControls()): boolean {
  return Boolean(contextId && controls.tasteExcluded.includes(contextId));
}

export function setTasteExcluded(playlistId: string, excluded: boolean): void {
  const controls = readListeningControls();
  const set = new Set(controls.tasteExcluded);
  if (excluded) set.add(playlistId);
  else set.delete(playlistId);
  write({ ...controls, tasteExcluded: [...set] });
}

/* -------------------------- Contenido explícito -------------------------- */

export function allowsExplicit(controls: ListeningControls = readListeningControls()): boolean {
  return controls.allowExplicit !== false;
}

export function setAllowExplicit(allow: boolean): void {
  write({ ...readListeningControls(), allowExplicit: allow });
}

/** ¿Se salta al reproducir? Explícita (si no se permite), oculta aquí o pospuesta. */
export function isBlocked(controls: ListeningControls, playlistId: string | null | undefined, track: Pick<Track, "key" | "explicit">, now = Date.now()): boolean {
  return (!allowsExplicit(controls) && track.explicit) || isHiddenIn(controls, playlistId, track.key) || isSnoozed(controls, track.key, now);
}

/* ------------------------------ Reproducción ------------------------------ */

/**
 * Cola de una playlist sin lo oculto ni lo pospuesto. La canción tocada se
 * respeta siempre (tocarla a propósito es pedir escucharla).
 */
export function playableQueue(
  tracks: Track[],
  index: number,
  playlistId: string | null,
  controls: ListeningControls,
  now = Date.now(),
): { tracks: Track[]; index: number } {
  const chosen = tracks[index];
  const out: Track[] = [];
  let nextIndex = 0;
  tracks.forEach((track, i) => {
    if (i === index) { nextIndex = out.length; out.push(track); return; }
    if (isBlocked(controls, playlistId, track, now)) return;
    out.push(track);
  });
  return chosen ? { tracks: out, index: nextIndex } : { tracks, index };
}
