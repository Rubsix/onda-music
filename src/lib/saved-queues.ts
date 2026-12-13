"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import { announceMusicDataChanged } from "@/lib/music-data-events";
import type { Track } from "@/lib/types";

const STORAGE_PREFIX = "onda.saved_queues.v1:";
const DELETED_PREFIX = "onda.saved_queues_deleted.v1:";
const MAX_DELETED_QUEUES = 5_000;
const MAX_SAVED_QUEUES = 12;
const MAX_TRACKS_PER_QUEUE = 500;

export interface SavedQueue {
  id: string;
  name: string;
  savedAt: number;
  contextId: string | null;
  tracks: Track[];
}

const listeners = new Set<() => void>();
const snapshots = new Map<string, { raw: string | null; queues: SavedQueue[] }>();
let revision = 0;
let storageListenerInstalled = false;

function emit() {
  revision++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  installStorageListener();
  return () => listeners.delete(listener);
}

function scopeId(): string {
  const session = getClientSession();
  if (session?.userId) return `user:${session.userId}`;
  if (session?.userName) return `${session.mode}:${session.userName.trim().toLowerCase()}`;
  return session?.mode ?? "anonymous";
}

function storageKey(scope = scopeId()): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function deletedStorageKey(scope = scopeId()): string {
  return `${DELETED_PREFIX}${encodeURIComponent(scope)}`;
}

function readDeletedIds(): string[] {
  try {
    const raw = localStorage.getItem(deletedStorageKey());
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(-MAX_DELETED_QUEUES) : [];
  } catch {
    return [];
  }
}

function persistDeletedIds(ids: string[]): void {
  try {
    localStorage.setItem(deletedStorageKey(), JSON.stringify(ids.slice(-MAX_DELETED_QUEUES)));
  } catch {
    // Local playlist recovery remains available when storage is full.
  }
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const track = value as Partial<Track>;
  const nullableString = (item: unknown) => item === null || typeof item === "string";
  const artistsValid = Array.isArray(track.artists) && track.artists.every((artist) =>
    Boolean(artist && typeof artist === "object" && typeof artist.name === "string" && nullableString(artist.id)),
  );
  const albumValid = track.album === null || Boolean(
    track.album && typeof track.album === "object" && typeof track.album.name === "string" && nullableString(track.album.id),
  );
  return typeof track.key === "string" && track.key.length > 0 &&
    typeof track.title === "string" && track.title.length > 0 &&
    nullableString(track.spotifyId) && nullableString(track.uri) && artistsValid && albumValid &&
    nullableString(track.image) && typeof track.durationMs === "number" && Number.isFinite(track.durationMs) &&
    typeof track.explicit === "boolean" &&
    (track.videoId === undefined || typeof track.videoId === "string") &&
    (track.isRecommended === undefined || typeof track.isRecommended === "boolean") &&
    (track.recommendBadge === undefined || typeof track.recommendBadge === "string") &&
    (track.themeTag === undefined || typeof track.themeTag === "string");
}

function sanitize(value: unknown): SavedQueue[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is SavedQueue => {
    if (!item || typeof item !== "object") return false;
    const queue = item as Partial<SavedQueue>;
    return typeof queue.id === "string" && queue.id.length > 0 &&
      typeof queue.name === "string" && queue.name.length > 0 &&
      typeof queue.savedAt === "number" && Number.isFinite(queue.savedAt) &&
      Array.isArray(queue.tracks) && queue.tracks.length > 0 && queue.tracks.every(isTrack);
  }).map((queue) => ({
    id: queue.id,
    name: queue.name,
    savedAt: queue.savedAt,
    contextId: typeof queue.contextId === "string" ? queue.contextId : null,
    tracks: queue.tracks.slice(0, MAX_TRACKS_PER_QUEUE),
  })).slice(0, MAX_SAVED_QUEUES);
}

function read(): SavedQueue[] {
  if (typeof window === "undefined") return [];
  const scope = scopeId();
  const key = storageKey(scope);
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return [];
  }
  const cached = snapshots.get(scope);
  if (cached?.raw === raw) {
    const deleted = new Set(readDeletedIds());
    const queues = cached.queues.filter((queue) => !deleted.has(queue.id));
    if (queues.length !== cached.queues.length) snapshots.set(scope, { raw, queues });
    return queues;
  }
  let queues: SavedQueue[] = [];
  try {
    const deleted = new Set(readDeletedIds());
    queues = sanitize(JSON.parse(raw ?? "[]")).filter((queue) => !deleted.has(queue.id));
  } catch {
    queues = [];
  }
  snapshots.set(scope, { raw, queues });
  return queues;
}

function write(queues: SavedQueue[]): boolean {
  const scope = scopeId();
  const next = sanitize(queues).sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_SAVED_QUEUES);
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(storageKey(scope), raw);
  } catch {
    return false;
  }
  snapshots.set(scope, { raw, queues: next });
  emit();
  announceMusicDataChanged();
  return true;
}

function installStorageListener() {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) {
      try {
        snapshots.delete(decodeURIComponent(event.key.slice(STORAGE_PREFIX.length)));
      } catch {
        // Ignore malformed keys from another tab.
      }
      emit();
    } else if (event.key?.startsWith(DELETED_PREFIX)) {
      emit();
    }
  });
}

export function getSavedQueues(): SavedQueue[] {
  return read();
}

export function useSavedQueues(): SavedQueue[] {
  useSyncExternalStore(subscribe, () => revision, () => 0);
  return read();
}

export function getSavedQueueDeletionIds(): string[] {
  return readDeletedIds();
}

export function mergeSavedQueueDeletionIds(incoming: unknown): string[] {
  const current = readDeletedIds();
  const merged = Array.from(new Set([
    ...current,
    ...(Array.isArray(incoming) ? incoming.filter((id): id is string => typeof id === "string") : []),
  ])).slice(-MAX_DELETED_QUEUES);
  if (JSON.stringify(current) !== JSON.stringify(merged)) {
    persistDeletedIds(merged);
    const queues = read().filter((queue) => !merged.includes(queue.id));
    if (queues.length !== read().length) write(queues);
    else announceMusicDataChanged();
  }
  return merged;
}

export function saveQueueForLater(
  tracks: Track[],
  contextId: string | null,
  name?: string,
): SavedQueue {
  const playableTracks = tracks.filter(isTrack).slice(0, MAX_TRACKS_PER_QUEUE);
  if (playableTracks.length === 0) throw new Error("No hay canciones en la cola para guardar.");
  const existing = read();
  const savedAt = Date.now();
  const queue: SavedQueue = {
    id: `${savedAt.toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
    name: name?.trim() || `Cola · ${new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(savedAt)}`,
    savedAt,
    contextId,
    tracks: playableTracks,
  };
  if (!write([queue, ...existing])) throw new Error("No se pudo guardar la cola en este navegador.");
  return queue;
}

export function removeSavedQueue(id: string): void {
  const existing = read();
  if (!existing.some((queue) => queue.id === id)) return;
  persistDeletedIds(Array.from(new Set([...readDeletedIds(), id])));
  write(existing.filter((queue) => queue.id !== id));
}

export function mergeSavedQueues(incoming: unknown): SavedQueue[] {
  const deleted = new Set(readDeletedIds());
  const current = read().filter((queue) => !deleted.has(queue.id));
  const candidates = sanitize(incoming).filter((queue) => !deleted.has(queue.id));
  const byId = new Map(current.map((queue) => [queue.id, queue]));
  for (const queue of candidates) {
    const existing = byId.get(queue.id);
    if (!existing || queue.savedAt > existing.savedAt) byId.set(queue.id, queue);
  }
  const merged = Array.from(byId.values()).sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_SAVED_QUEUES);
  if (JSON.stringify(current) !== JSON.stringify(merged)) write(merged);
  return merged;
}

export function clearSavedQueues(): void {
  const scope = scopeId();
  const deletedIds = [...readDeletedIds(), ...read().map((queue) => queue.id)];
  persistDeletedIds(Array.from(new Set(deletedIds)));
  try {
    localStorage.removeItem(storageKey(scope));
  } catch {
    return;
  }
  snapshots.set(scope, { raw: null, queues: [] });
  emit();
  announceMusicDataChanged();
}

subscribeClientSession(emit);
