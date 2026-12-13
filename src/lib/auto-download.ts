"use client";

/**
 * Descarga automática por playlist (como Spotify): las playlists marcadas se
 * mantienen descargadas —incluidas las que ONDA renueva sola, como
 * Descubrimientos diarios, Descubrimiento semanal o el Radar— y solo se
 * descarga con Wi-Fi.
 */

import { useSyncExternalStore } from "react";

const KEY = "onda.auto-download.v1";
const EVENT = "onda:auto-download";

export function readAutoDownloads(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function isAutoDownload(playlistId: string): boolean {
  return readAutoDownloads().includes(playlistId);
}

export function setAutoDownload(playlistId: string, on: boolean): void {
  const list = readAutoDownloads().filter((id) => id !== playlistId);
  if (on) list.push(playlistId);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(EVENT));
}

let snapshot = "";
function subscribe(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
export function useAutoDownloads(): string[] {
  const raw = useSyncExternalStore(subscribe, () => {
    const next = JSON.stringify(readAutoDownloads());
    if (next !== snapshot) snapshot = next;
    return snapshot;
  }, () => "[]");
  return JSON.parse(raw || "[]") as string[];
}

/** ¿Hay que esperar al Wi-Fi? (Network Information API; sin ella, se asume que no). */
export function onCellular(connection: { type?: string } | undefined = (typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { type?: string } }).connection : undefined)): boolean {
  return connection?.type === "cellular";
}
