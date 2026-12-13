"use client";

/**
 * Organización de «Tu biblioteca» al estilo Spotify: hasta 4 elementos fijados
 * arriba y carpetas para agrupar playlists y álbumes. Se guarda por dispositivo.
 */

import { useEffect, useState } from "react";
import { announceMusicDataChanged } from "@/lib/music-data-events";

export const MAX_PINS = 4;
const LS_KEY = "onda.library.v1";

export interface LibraryFolder { id: string; name: string; items: string[] }
export interface LibraryOrganization { pins: string[]; folders: LibraryFolder[] }

const EMPTY: LibraryOrganization = { pins: [], folders: [] };

export function readLibraryOrganization(): LibraryOrganization {
  if (typeof window === "undefined") return EMPTY;
  try {
    const parsed = JSON.parse(localStorage.getItem(LS_KEY) ?? "{}") as Partial<LibraryOrganization>;
    return {
      pins: Array.isArray(parsed.pins) ? parsed.pins.filter((id) => typeof id === "string").slice(0, MAX_PINS) : [],
      folders: Array.isArray(parsed.folders)
        ? parsed.folders.filter((f) => f && typeof f.id === "string" && typeof f.name === "string" && Array.isArray(f.items))
        : [],
    };
  } catch {
    return EMPTY;
  }
}

const listeners = new Set<(value: LibraryOrganization) => void>();

function write(next: LibraryOrganization, updatedAt = Date.now()): void {
  const value: LibraryOrganization = { pins: next.pins, folders: next.folders };
  try { localStorage.setItem(LS_KEY, JSON.stringify({ ...value, updatedAt })); } catch { /* almacenamiento lleno */ }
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

export function getLibraryOrganizationSync(): { updatedAt: number; value: LibraryOrganization } {
  return { updatedAt: storedUpdatedAt(LS_KEY), value: readLibraryOrganization() };
}

/** Aplica la copia de la nube si es más reciente que la local. */
export function applySyncedLibraryOrganization(remote: { updatedAt: number; value: LibraryOrganization }): boolean {
  if (typeof window === "undefined" || remote.updatedAt <= storedUpdatedAt(LS_KEY)) return false;
  write(remote.value, remote.updatedAt);
  return true;
}

export function useLibraryOrganization(): LibraryOrganization {
  const [value, setValue] = useState<LibraryOrganization>(() => readLibraryOrganization());
  useEffect(() => {
    listeners.add(setValue);
    return () => { listeners.delete(setValue); };
  }, []);
  return value;
}

/** Fija o desfija. Devuelve false si ya hay 4 fijados (como en Spotify). */
export function togglePin(itemId: string): boolean {
  const org = readLibraryOrganization();
  if (org.pins.includes(itemId)) {
    write({ ...org, pins: org.pins.filter((id) => id !== itemId) });
    return true;
  }
  if (org.pins.length >= MAX_PINS) return false;
  write({ ...org, pins: [itemId, ...org.pins] });
  return true;
}

export function createFolder(name: string, firstItem?: string): string {
  const org = readLibraryOrganization();
  const id = `folder_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const folders = org.folders.map((f) => ({ ...f, items: firstItem ? f.items.filter((i) => i !== firstItem) : f.items }));
  write({ ...org, folders: [...folders, { id, name: name.trim() || "Nueva carpeta", items: firstItem ? [firstItem] : [] }] });
  return id;
}

export function renameFolder(folderId: string, name: string): void {
  const org = readLibraryOrganization();
  write({ ...org, folders: org.folders.map((f) => (f.id === folderId ? { ...f, name: name.trim() || f.name } : f)) });
}

/** Borra la carpeta; su contenido vuelve a la biblioteca (no se borra nada). */
export function deleteFolder(folderId: string): void {
  const org = readLibraryOrganization();
  write({ pins: org.pins.filter((id) => id !== folderId), folders: org.folders.filter((f) => f.id !== folderId) });
}

/** Mueve un elemento a una carpeta (null = fuera de cualquier carpeta). */
export function moveToFolder(itemId: string, folderId: string | null): void {
  const org = readLibraryOrganization();
  write({
    ...org,
    folders: org.folders.map((f) => {
      const items = f.items.filter((i) => i !== itemId);
      return f.id === folderId ? { ...f, items: [...items, itemId] } : { ...f, items };
    }),
  });
}

export function folderOf(org: LibraryOrganization, itemId: string): LibraryFolder | null {
  return org.folders.find((f) => f.items.includes(itemId)) ?? null;
}

/**
 * Orden de la biblioteca: fijados arriba (en su orden), luego carpetas y luego
 * lo que no está en ninguna carpeta. Pura: se prueba sin DOM.
 */
export function arrangeLibrary<T extends { id: string }>(
  items: T[],
  org: LibraryOrganization,
): { pinned: (T | LibraryFolder)[]; folders: { folder: LibraryFolder; items: T[] }[]; loose: T[] } {
  const byId = new Map(items.map((item) => [item.id, item]));
  const inFolder = new Set(org.folders.flatMap((f) => f.items));
  const pinned: (T | LibraryFolder)[] = [];
  for (const id of org.pins) {
    const folder = org.folders.find((f) => f.id === id);
    const item = byId.get(id);
    if (folder) pinned.push(folder);
    else if (item) pinned.push(item);
  }
  const pinnedIds = new Set(org.pins);
  const folders = org.folders
    .filter((f) => !pinnedIds.has(f.id))
    .map((folder) => ({ folder, items: folder.items.map((id) => byId.get(id)).filter((x): x is T => Boolean(x)) }));
  const loose = items.filter((item) => !pinnedIds.has(item.id) && !inFolder.has(item.id));
  return { pinned, folders, loose };
}
