"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import type { ArtistReleaseUpdate } from "@/lib/artist-notifications";
import { announceMusicDataChanged } from "@/lib/music-data-events";

const STORAGE_PREFIX = "onda.artist_notifications.v1:";
const MAX_KNOWN_RELEASES = 5_000;
const MAX_UNREAD_RELEASES = 1_000;

export interface ArtistNotificationState {
  knownIds: string[];
  unreadIds: string[];
  readIds: string[];
}

const listeners = new Set<() => void>();
const emptyState: ArtistNotificationState = { knownIds: [], unreadIds: [], readIds: [] };
let storageListenerInstalled = false;

function emit() {
  listeners.forEach((listener) => listener());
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

function readState(): ArtistNotificationState {
  if (typeof window === "undefined") return emptyState;
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return emptyState;
    const parsed = JSON.parse(raw) as Partial<ArtistNotificationState>;
    return {
      knownIds: Array.isArray(parsed.knownIds) ? parsed.knownIds.filter((id): id is string => typeof id === "string").slice(-MAX_KNOWN_RELEASES) : [],
      unreadIds: Array.isArray(parsed.unreadIds) ? parsed.unreadIds.filter((id): id is string => typeof id === "string").slice(-MAX_UNREAD_RELEASES) : [],
      readIds: Array.isArray(parsed.readIds) ? parsed.readIds.filter((id): id is string => typeof id === "string").slice(-MAX_KNOWN_RELEASES) : [],
    };
  } catch {
    return emptyState;
  }
}

function persistState(state: ArtistNotificationState): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify(state));
  } catch {
    // La lista puede seguir usándose aunque el navegador no permita persistir el badge.
  }
}

function installStorageListener() {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) emit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  installStorageListener();
  return () => listeners.delete(listener);
}

export function getArtistNotificationState(): ArtistNotificationState {
  const state = readState();
  return { knownIds: [...state.knownIds], unreadIds: [...state.unreadIds], readIds: [...state.readIds] };
}

export function artistReleaseNotificationId(artistId: string, albumId: string): string {
  return `${artistId}:${albumId}`;
}

export function isArtistReleaseUnread(artistId: string, albumId: string): boolean {
  return readState().unreadIds.includes(artistReleaseNotificationId(artistId, albumId));
}

export function getUnreadArtistNotificationCount(): number {
  return readState().unreadIds.length;
}

export function useUnreadArtistNotificationCount(): number {
  return useSyncExternalStore(subscribe, getUnreadArtistNotificationCount, () => 0);
}

/** Newly discovered releases become unread once per account; read ones never reappear on refresh. */
export function registerNewArtistReleases(updates: ArtistReleaseUpdate[]): void {
  if (typeof window === "undefined" || updates.length === 0) return;
  const state = readState();
  const known = new Set(state.knownIds);
  const unread = new Set(state.unreadIds);
  const read = new Set(state.readIds);
  let changed = false;

  for (const { artist, album } of updates) {
    if (!artist.id || !album.id) continue;
    const id = artistReleaseNotificationId(artist.id, album.id);
    if (known.has(id) || read.has(id)) continue;
    known.add(id);
    unread.add(id);
    changed = true;
  }

  if (!changed) return;
  persistState({
    knownIds: Array.from(known).slice(-MAX_KNOWN_RELEASES),
    unreadIds: Array.from(unread).slice(-MAX_UNREAD_RELEASES),
    readIds: Array.from(read).slice(-MAX_KNOWN_RELEASES),
  });
  emit();
  announceMusicDataChanged();
}

export function markArtistNotificationRead(releaseId: string): boolean {
  const state = readState();
  if (!state.unreadIds.includes(releaseId)) return false;
  persistState({
    knownIds: state.knownIds,
    unreadIds: state.unreadIds.filter((id) => id !== releaseId),
    readIds: Array.from(new Set([...state.readIds, releaseId])).slice(-MAX_KNOWN_RELEASES),
  });
  emit();
  announceMusicDataChanged();
  return true;
}

export function markAllArtistNotificationsRead(): number {
  const state = readState();
  const markedCount = state.unreadIds.length;
  if (markedCount === 0) return 0;
  persistState({
    knownIds: state.knownIds,
    unreadIds: [],
    readIds: Array.from(new Set([...state.readIds, ...state.unreadIds])).slice(-MAX_KNOWN_RELEASES),
  });
  emit();
  announceMusicDataChanged();
  return markedCount;
}

export function mergeArtistNotificationState(incoming: unknown): ArtistNotificationState {
  const current = readState();
  if (!incoming || typeof incoming !== "object") return current;
  const value = incoming as Partial<ArtistNotificationState>;
  const validIds = (ids: unknown) => Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  const known = new Set([...current.knownIds, ...validIds(value.knownIds)]);
  const read = new Set([...current.readIds, ...validIds(value.readIds)]);
  const unread = new Set([...current.unreadIds, ...validIds(value.unreadIds)]);
  for (const id of read) unread.delete(id);
  const next: ArtistNotificationState = {
    knownIds: Array.from(known).slice(-MAX_KNOWN_RELEASES),
    unreadIds: Array.from(unread).slice(-MAX_UNREAD_RELEASES),
    readIds: Array.from(read).slice(-MAX_KNOWN_RELEASES),
  };
  if (JSON.stringify(current) === JSON.stringify(next)) return current;
  persistState(next);
  emit();
  announceMusicDataChanged();
  return next;
}

subscribeClientSession(emit);
