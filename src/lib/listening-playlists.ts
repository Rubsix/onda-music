"use client";

import { getClientSession } from "@/lib/session-client";

/** Lightweight metadata for a playlist used as the current playback context. */
export interface ListeningPlaylistContext {
  id: string;
  name: string;
  image: string | null;
}

const STORAGE_PREFIX = "onda.listening_playlists.v1:";
const MAX_PLAYLISTS = 500;
const memory = new Map<string, Map<string, ListeningPlaylistContext>>();

function scopeId(): string {
  const session = getClientSession();
  if (session?.userId) return `user:${session.userId}`;
  if (session?.userName) return `${session.mode}:${session.userName.trim().toLowerCase()}`;
  return session?.mode ?? "anonymous";
}

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function read(): Map<string, ListeningPlaylistContext> {
  const scope = scopeId();
  const cached = memory.get(scope);
  if (cached) return cached;
  const result = new Map<string, ListeningPlaylistContext>();
  try {
    const raw = localStorage.getItem(storageKey(scope));
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const value = item as Partial<ListeningPlaylistContext>;
        if (typeof value.id !== "string" || !value.id || typeof value.name !== "string" || !value.name.trim()) continue;
        result.set(value.id, {
          id: value.id,
          name: value.name.trim(),
          image: typeof value.image === "string" ? value.image : null,
        });
      }
    }
  } catch {
    // Metadata is optional; listening history still works if storage is blocked.
  }
  memory.set(scope, result);
  return result;
}

function persist(playlists: Map<string, ListeningPlaylistContext>): void {
  const scope = scopeId();
  const values = [...playlists.values()].slice(-MAX_PLAYLISTS);
  memory.set(scope, new Map(values.map((item) => [item.id, item])));
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(values));
  } catch {
    // This is only a display-name cache; do not interrupt playback.
  }
}

/** Registers playlist labels so future listening entries can keep their source. */
export function registerListeningPlaylistContexts(items: readonly ListeningPlaylistContext[]): void {
  if (items.length === 0) return;
  const playlists = read();
  let changed = false;
  for (const item of items) {
    const id = item?.id?.trim();
    const name = item?.name?.trim();
    if (!id || !name) continue;
    const next = { id, name, image: item.image || null };
    const previous = playlists.get(id);
    if (!previous || previous.name !== next.name || previous.image !== next.image) {
      playlists.delete(id);
      playlists.set(id, next);
      changed = true;
    }
  }
  if (playlists.size > MAX_PLAYLISTS) {
    const keep = [...playlists.entries()].slice(-MAX_PLAYLISTS);
    playlists.clear();
    keep.forEach(([id, playlist]) => playlists.set(id, playlist));
    changed = true;
  }
  if (changed) persist(playlists);
}

export function getListeningPlaylistContext(id: string | null | undefined): ListeningPlaylistContext | null {
  if (!id) return null;
  return read().get(id) ?? null;
}

/** Test helper: clear in-memory caches without touching persisted user data. */
export function resetListeningPlaylistContextCache(): void {
  memory.clear();
}
