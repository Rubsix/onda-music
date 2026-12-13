"use client";

/**
 * Cuenta regresiva de lanzamientos (como el «presave» de Spotify): los álbumes
 * anunciados con fecha futura se pueden marcar «Guardar al salir»; el día del
 * estreno ONDA los guarda en tu biblioteca y te avisa.
 */

import { useSyncExternalStore } from "react";
import { announceMusicDataChanged } from "@/lib/music-data-events";
import type { SpAlbumLite, SpArtist } from "@/lib/types";

const KEY = "onda.presaves.v1";
const EVENT = "onda:presaves";

export interface Presave {
  albumId: string;
  uri: string;
  name: string;
  artist: string;
  image: string | null;
  /** Fecha de lanzamiento (AAAA-MM-DD). */
  releaseDate: string;
}

export interface UpcomingRelease {
  artist: SpArtist;
  album: SpAlbumLite;
  releaseAt: number;
}

/** Medianoche local del día del lanzamiento. */
export function releaseMoment(releaseDate: string): number {
  const [y, m, d] = releaseDate.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

/** Lanzamientos con fecha completa en el futuro, del más cercano al más lejano. */
export function upcomingReleases(candidates: readonly { artist: SpArtist; album: SpAlbumLite }[], now: number): UpcomingRelease[] {
  const seen = new Set<string>();
  return candidates
    .filter(({ album }) => /^\d{4}-\d{2}-\d{2}$/.test(album.release_date ?? ""))
    .map(({ artist, album }) => ({ artist, album, releaseAt: releaseMoment(album.release_date!) }))
    .filter(({ album, releaseAt }) => {
      if (!album.id || seen.has(album.id) || releaseAt <= now) return false;
      seen.add(album.id);
      return true;
    })
    .sort((a, b) => a.releaseAt - b.releaseAt);
}

/** «3 d 4 h», «5 h 12 min» o «12 min». */
export function countdownLabel(releaseAt: number, now: number): string {
  const ms = Math.max(0, releaseAt - now);
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  if (days > 0) return `${days} d ${hours} h`;
  if (hours > 0) return `${hours} h ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}

export function readPresaves(): Presave[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((item): item is Presave => typeof item?.albumId === "string" && typeof item?.releaseDate === "string") : [];
  } catch {
    return [];
  }
}

function write(list: Presave[], announce = true): void {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* sin espacio */ }
  window.dispatchEvent(new Event(EVENT));
  if (announce) announceMusicDataChanged();
}

/** Sustituye la lista (al aplicar la copia de la nube). */
export function replacePresaves(list: readonly Presave[]): void {
  write([...list], false);
}

export function isPresaved(albumId: string): boolean {
  return readPresaves().some((item) => item.albumId === albumId);
}

export function togglePresave(release: Presave): boolean {
  const list = readPresaves();
  const exists = list.some((item) => item.albumId === release.albumId);
  write(exists ? list.filter((item) => item.albumId !== release.albumId) : [...list, release]);
  return !exists;
}

let version = 0;
function subscribe(listener: () => void): () => void {
  const wrapped = () => { version++; listener(); };
  window.addEventListener(EVENT, wrapped);
  return () => window.removeEventListener(EVENT, wrapped);
}
export function usePresavesVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => 0);
}

/**
 * Guarda los que ya salieron. `save` recibe la URI y debe lanzar si falla:
 * así el presave queda pendiente y se reintenta en la próxima apertura.
 */
export async function processDuePresaves(save: (uri: string) => Promise<unknown>, now = Date.now()): Promise<Presave[]> {
  const list = readPresaves();
  const due = list.filter((item) => releaseMoment(item.releaseDate) <= now);
  if (due.length === 0) return [];
  const saved: Presave[] = [];
  for (const item of due) {
    try {
      await save(item.uri);
      saved.push(item);
    } catch { /* se reintenta luego */ }
  }
  if (saved.length > 0) write(readPresaves().filter((item) => !saved.some((done) => done.albumId === item.albumId)));
  return saved;
}
