"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import type { Track } from "@/lib/types";
import type { ListeningPlaylistContext } from "@/lib/listening-playlists";
import {
  clearListeningArchive,
  ensureListeningArchive,
  exportListeningArchiveSnapshot,
  mergeListeningArchiveSnapshot,
  recordListeningArchiveEntries,
  removeListeningArchiveEntry,
} from "@/lib/listening-archive";
import { announceMusicDataChanged } from "@/lib/music-data-events";
import { LISTENING_HISTORY_LIMIT } from "@/lib/listening-constants";
import { clearLoggedHistory, forgetLoggedEntry, logListeningEntries, useExtendedListeningHistory } from "@/lib/listening-log";
export { LISTENING_HISTORY_LIMIT } from "@/lib/listening-constants";

const STORAGE_PREFIX = "onda.listening_history.v1:";
const TOMBSTONE_PREFIX = "onda.listening_history_deletions.v1:";
const MAX_TOMBSTONES = 5_000;
const BACKUP_FORMAT = "onda-listening-history";
const BACKUP_VERSION = 1;
const DUPLICATE_PLAY_WINDOW_MS = 20_000;

export interface ListeningEntry {
  id: string;
  track: Track;
  playedAt: number;
  /** Playlist context is captured only when ONDA can identify the source list. */
  playlist?: ListeningPlaylistContext;
}

export interface ListeningHistoryImportResult {
  added: number;
  total: number;
  duplicates: number;
  droppedByLimit: number;
}

export interface ListeningHistoryBackupPreview extends ListeningHistoryImportResult {
  incoming: number;
  archiveDaysUpdated: number;
}

export interface ListeningHistoryDeletionState {
  deletedIds: string[];
  clearedAt: number;
}

const listeners = new Set<() => void>();
const snapshots = new Map<string, { raw: string | null; entries: ListeningEntry[] }>();
const deletionSnapshots = new Map<string, { raw: string | null; state: ListeningHistoryDeletionState }>();
const emptySnapshot: ListeningEntry[] = [];
let storageListenerInstalled = false;

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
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

function deletionStorageKey(scope = scopeId()): string {
  return `${TOMBSTONE_PREFIX}${encodeURIComponent(scope)}`;
}

export function getListeningHistoryDeletionState(): ListeningHistoryDeletionState {
  if (typeof window === "undefined") return { deletedIds: [], clearedAt: 0 };
  const scope = scopeId();
  let raw: string | null;
  try {
    raw = localStorage.getItem(deletionStorageKey(scope));
  } catch {
    return { deletedIds: [], clearedAt: 0 };
  }
  const cached = deletionSnapshots.get(scope);
  if (cached?.raw === raw) return cached.state;
  let state: ListeningHistoryDeletionState = { deletedIds: [], clearedAt: 0 };
  try {
    const parsed = JSON.parse(raw ?? "{}") as Partial<ListeningHistoryDeletionState>;
    state = {
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds.filter((id): id is string => typeof id === "string").slice(-MAX_TOMBSTONES) : [],
      clearedAt: typeof parsed.clearedAt === "number" && Number.isFinite(parsed.clearedAt) ? parsed.clearedAt : 0,
    };
  } catch {
    // Invalid tombstones are ignored; the local history remains available.
  }
  deletionSnapshots.set(scope, { raw, state });
  return state;
}

function persistDeletionState(state: ListeningHistoryDeletionState): void {
  const scope = scopeId();
  const normalized = { ...state, deletedIds: state.deletedIds.slice(-MAX_TOMBSTONES) };
  const raw = JSON.stringify(normalized);
  try {
    localStorage.setItem(deletionStorageKey(scope), raw);
    deletionSnapshots.set(scope, { raw, state: normalized });
  } catch {
    deletionSnapshots.set(scope, { raw: null, state: normalized });
  }
}

function addHistoryDeletion(id: string): void {
  const state = getListeningHistoryDeletionState();
  if (state.deletedIds.includes(id)) return;
  persistDeletionState({ ...state, deletedIds: [...state.deletedIds, id] });
}

export function mergeListeningHistoryDeletionState(incoming: unknown): boolean {
  if (!incoming || typeof incoming !== "object") return false;
  const value = incoming as Partial<ListeningHistoryDeletionState>;
  const current = getListeningHistoryDeletionState();
  const deletedIds = Array.from(new Set([
    ...current.deletedIds,
    ...(Array.isArray(value.deletedIds) ? value.deletedIds.filter((id): id is string => typeof id === "string") : []),
  ])).slice(-MAX_TOMBSTONES);
  const clearedAt = typeof value.clearedAt === "number" && Number.isFinite(value.clearedAt)
    ? Math.max(current.clearedAt, value.clearedAt)
    : current.clearedAt;
  const changed = clearedAt !== current.clearedAt || deletedIds.length !== current.deletedIds.length || deletedIds.some((id, index) => id !== current.deletedIds[index]);
  if (!changed) return false;
  persistDeletionState({ deletedIds, clearedAt });
  if (clearedAt > current.clearedAt) clearListeningArchive();
  return clearedAt > current.clearedAt;
}

function isEntry(value: unknown): value is ListeningEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ListeningEntry>;
  const playlist = entry.playlist;
  const validPlaylist = playlist === undefined || Boolean(
    playlist && typeof playlist === "object" &&
    typeof playlist.id === "string" && playlist.id.length > 0 &&
    typeof playlist.name === "string" && playlist.name.trim().length > 0 &&
    (playlist.image === null || typeof playlist.image === "string"),
  );
  return typeof entry.id === "string" &&
    typeof entry.playedAt === "number" && Number.isFinite(entry.playedAt) &&
    validPlaylist &&
    Boolean(entry.track && typeof entry.track === "object" && typeof entry.track.key === "string" && entry.track.key.length > 0);
}


export function isValidBackupTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const track = value as Partial<Track>;
  const isNullableString = (item: unknown) => item === null || typeof item === "string";
  const validArtists = Array.isArray(track.artists) && track.artists.every((artist) =>
    Boolean(artist && typeof artist === "object" && typeof artist.name === "string" && isNullableString(artist.id)),
  );
  const validAlbum = track.album === null || Boolean(
    track.album && typeof track.album === "object" && typeof track.album.name === "string" && isNullableString(track.album.id),
  );
  return typeof track.key === "string" && track.key.length > 0 &&
    typeof track.title === "string" && track.title.length > 0 &&
    isNullableString(track.spotifyId) && isNullableString(track.uri) &&
    validArtists && validAlbum && isNullableString(track.image) &&
    typeof track.durationMs === "number" && Number.isFinite(track.durationMs) &&
    typeof track.explicit === "boolean" &&
    (track.videoId === undefined || typeof track.videoId === "string") &&
    (track.isRecommended === undefined || typeof track.isRecommended === "boolean") &&
    (track.recommendBadge === undefined || typeof track.recommendBadge === "string") &&
    (track.themeTag === undefined || typeof track.themeTag === "string");
}

function isBackupEntry(value: unknown): value is ListeningEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ListeningEntry>;
  const playlist = entry.playlist;
  const validPlaylist = playlist === undefined || Boolean(
    playlist && typeof playlist === "object" &&
    typeof playlist.id === "string" && playlist.id.length > 0 &&
    typeof playlist.name === "string" && playlist.name.trim().length > 0 &&
    (playlist.image === null || typeof playlist.image === "string"),
  );
  return typeof entry.id === "string" && entry.id.length > 0 &&
    typeof entry.playedAt === "number" && Number.isFinite(entry.playedAt) &&
    validPlaylist && isValidBackupTrack(entry.track);
}

export function listeningEntryIdentity(entry: ListeningEntry): string {
  return `${entry.track.key}\u0000${entry.playedAt}`;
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
    } else if (event.key?.startsWith(TOMBSTONE_PREFIX)) {
      try {
        deletionSnapshots.delete(decodeURIComponent(event.key.slice(TOMBSTONE_PREFIX.length)));
      } catch {
        // Ignore malformed keys from another tab.
      }
      emit();
    }
  });
}

export function getListeningHistory(): ListeningEntry[] {
  if (typeof window === "undefined") return emptySnapshot;
  installStorageListener();
  const scope = scopeId();
  const key = storageKey(scope);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return emptySnapshot;
  }
  const cached = snapshots.get(scope);
  if (cached?.raw === raw) return cached.entries;

  let entries: ListeningEntry[] = [];
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) entries = parsed.filter(isEntry).slice(0, LISTENING_HISTORY_LIMIT);
  } catch {
    entries = [];
  }
  snapshots.set(scope, { raw, entries });
  return entries;
}

/** Registra una escucha una sola vez aunque el reproductor emita PLAYING varias veces. */
export function recordListeningTrack(
  track: Track,
  playedAt = Date.now(),
  playlist?: ListeningPlaylistContext | null,
): void {
  if (typeof window === "undefined" || !track?.key || !track.title) return;
  const current = getListeningHistory();
  ensureListeningArchive(current);
  const validPlaylist = playlist?.id && playlist.name.trim()
    ? { id: playlist.id, name: playlist.name.trim(), image: playlist.image || null }
    : undefined;
  const latest = current[0];
  const samePlaylist = (latest?.playlist?.id ?? null) === (validPlaylist?.id ?? null);
  if (latest?.track.key === track.key && samePlaylist && playedAt - latest.playedAt < DUPLICATE_PLAY_WINDOW_MS) return;
  const entry: ListeningEntry = {
    id: `${playedAt.toString(36)}-${Math.random().toString(36).slice(2, 9)}`,
    track,
    playedAt,
    ...(validPlaylist ? { playlist: validPlaylist } : {}),
  };
  const next = [entry, ...current].slice(0, LISTENING_HISTORY_LIMIT);
  const key = storageKey();
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(key, raw);
    snapshots.set(scopeId(), { raw, entries: next });
  } catch {
    // El historial es privado y opcional: no debe interrumpir la reproducción.
    snapshots.set(scopeId(), { raw: null, entries: current });
    return;
  }
  emit();
  recordListeningArchiveEntries([entry], current);
  logListeningEntries(scopeId(), [entry]);
  announceMusicDataChanged();
}

export function removeListeningEntry(id: string): void {
  const current = getListeningHistory();
  ensureListeningArchive(current);
  const removedEntry = current.find((entry) => entry.id === id);
  const next = current.filter((entry) => entry.id !== id);
  if (next.length === current.length || !removedEntry) return;
  const key = storageKey();
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(key, raw);
    snapshots.set(scopeId(), { raw, entries: next });
  } catch {
    return;
  }
  addHistoryDeletion(removedEntry.id);
  forgetLoggedEntry(scopeId(), removedEntry.id);
  emit();
  removeListeningArchiveEntry(removedEntry, current);
  announceMusicDataChanged();
}

export function clearListeningHistory(): void {
  const scope = scopeId();
  try {
    localStorage.removeItem(storageKey(scope));
  } catch {
    return;
  }
  snapshots.set(scope, { raw: null, entries: emptySnapshot });
  persistDeletionState({ deletedIds: [], clearedAt: Date.now() });
  clearLoggedHistory(scope);
  emit();
  clearListeningArchive();
  announceMusicDataChanged();
}

/** Aplica el historial canónico de la nube, respetando eliminaciones sincronizadas. */
export function applySyncedListeningHistory(entries: unknown[]): void {
  if (!entries.every(isBackupEntry)) return;
  const current = getListeningHistory();
  const deletions = getListeningHistoryDeletionState();
  const deleted = new Set(deletions.deletedIds);
  const candidates = [...current, ...entries].filter((entry) => !deleted.has(entry.id) && entry.playedAt > deletions.clearedAt);
  const unique = new Map<string, ListeningEntry>();
  const plays = new Set<string>();
  for (const entry of candidates) {
    const identity = listeningEntryIdentity(entry);
    if (unique.has(entry.id) || plays.has(identity)) continue;
    unique.set(entry.id, entry);
    plays.add(identity);
  }
  const next = Array.from(unique.values()).sort((a, b) => b.playedAt - a.playedAt).slice(0, LISTENING_HISTORY_LIMIT);
  const oldById = new Map(current.map((entry) => [entry.id, entry]));
  const nextIds = new Set(next.map((entry) => entry.id));
  const removed = current.filter((entry) => !nextIds.has(entry.id));
  const added = next.filter((entry) => !oldById.has(entry.id));
  if (removed.length === 0 && added.length === 0 && current.length === next.length) return;

  ensureListeningArchive(next);
  const scope = scopeId();
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(storageKey(scope), raw);
  } catch {
    return;
  }
  snapshots.set(scope, { raw, entries: next });
  const explicitlyDeleted = new Set(deletions.deletedIds);
  for (const entry of removed) {
    if (explicitlyDeleted.has(entry.id)) removeListeningArchiveEntry(entry, current);
  }
  recordListeningArchiveEntries(added, current);
  emit();
  announceMusicDataChanged();
}

/** Serializa el historial de la cuenta actual en un respaldo JSON portable. */
export function exportListeningHistoryBackup(): string {
  const entries = getListeningHistory();
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    entries,
    archive: exportListeningArchiveSnapshot(entries),
  }, null, 2);
}

interface ParsedListeningHistoryBackup {
  entries: ListeningEntry[];
  archive?: unknown;
}

function parseListeningHistoryBackup(json: string): ParsedListeningHistoryBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("El archivo no contiene un JSON válido.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("El archivo no es un respaldo de historial de ONDA.");
  }
  const backup = parsed as { format?: unknown; version?: unknown; entries?: unknown; archive?: unknown };
  if (backup.format !== BACKUP_FORMAT || backup.version !== BACKUP_VERSION || !Array.isArray(backup.entries)) {
    throw new Error("No reconocemos el formato o la versión de este respaldo.");
  }
  if (!backup.entries.every(isBackupEntry)) {
    throw new Error("El respaldo contiene escuchas incompletas o dañadas; no se importó ningún cambio.");
  }
  return { entries: backup.entries, archive: backup.archive };
}

function countArchiveDayUpdates(incoming: unknown): number {
  if (!incoming || typeof incoming !== "object") return 0;
  const archive = incoming as { version?: unknown; days?: unknown };
  if (archive.version !== 1 || !archive.days || typeof archive.days !== "object") return 0;
  const current = exportListeningArchiveSnapshot();
  const currentDays = current.days as Record<string, number>;
  return Object.entries(archive.days as Record<string, unknown>).filter(([date, plays]) =>
    /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof plays === "number" && Number.isFinite(plays) && plays > (currentDays[date] ?? 0),
  ).length;
}

function planHistoryMerge(incoming: ListeningEntry[]): {
  merged: ListeningEntry[];
  addedEntries: ListeningEntry[];
  uniqueImported: ListeningEntry[];
  added: number;
  duplicates: number;
  droppedByLimit: number;
} {
  const current = getListeningHistory();
  const ids = new Set(current.map((entry) => entry.id));
  const plays = new Set(current.map(listeningEntryIdentity));
  const uniqueImported: ListeningEntry[] = [];
  for (const entry of incoming) {
    const identity = listeningEntryIdentity(entry);
    if (ids.has(entry.id) || plays.has(identity)) continue;
    ids.add(entry.id);
    plays.add(identity);
    uniqueImported.push(entry);
  }

  const merged = [...current, ...uniqueImported]
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, LISTENING_HISTORY_LIMIT);
  const retainedIds = new Set(merged.map((entry) => entry.id));
  const addedEntries = uniqueImported.filter((entry) => retainedIds.has(entry.id));
  const added = addedEntries.length;
  return {
    merged,
    addedEntries,
    uniqueImported,
    added,
    duplicates: incoming.length - uniqueImported.length,
    droppedByLimit: uniqueImported.length - added,
  };
}

/** Calcula los cambios que produciría un respaldo sin tocar el historial. */
export function previewListeningHistoryBackup(json: string): ListeningHistoryBackupPreview {
  const incoming = parseListeningHistoryBackup(json);
  const plan = planHistoryMerge(incoming.entries);
  return {
    incoming: incoming.entries.length,
    added: plan.added,
    duplicates: plan.duplicates,
    droppedByLimit: plan.droppedByLimit,
    total: plan.merged.length,
    archiveDaysUpdated: countArchiveDayUpdates(incoming.archive),
  };
}

/** Combina escuchas verificadas con las actuales: 5.000 recientes aquí y hasta 50.000 para estadísticas. */
export function importListeningHistoryEntries(entries: unknown[]): ListeningHistoryImportResult {
  if (!entries.every(isBackupEntry)) {
    throw new Error("El respaldo contiene escuchas incompletas o dañadas; no se importó ningún cambio.");
  }
  const current = getListeningHistory();
  ensureListeningArchive(current);
  const plan = planHistoryMerge(entries);
  // Las estadísticas guardan hasta 50.000: lo que no cabe en las 5.000 recientes también cuenta.
  logListeningEntries(scopeId(), plan.uniqueImported);
  if (plan.added === 0) {
    return {
      added: 0,
      total: plan.merged.length,
      duplicates: plan.duplicates,
      droppedByLimit: plan.droppedByLimit,
    };
  }

  const scope = scopeId();
  const raw = JSON.stringify(plan.merged);
  try {
    localStorage.setItem(storageKey(scope), raw);
  } catch {
    throw new Error("No se pudo guardar el respaldo en este navegador. Revisa el espacio disponible e inténtalo de nuevo.");
  }
  snapshots.set(scope, { raw, entries: plan.merged });
  emit();
  recordListeningArchiveEntries(plan.addedEntries, current);
  announceMusicDataChanged();
  return {
    added: plan.added,
    total: plan.merged.length,
    duplicates: plan.duplicates,
    droppedByLimit: plan.droppedByLimit,
  };
}

/** Combina un respaldo compatible con el historial actual. */
export function importListeningHistoryBackup(json: string): ListeningHistoryImportResult {
  const backup = parseListeningHistoryBackup(json);
  const result = importListeningHistoryEntries(backup.entries);
  if (backup.archive) mergeListeningArchiveSnapshot(backup.archive);
  return result;
}

subscribeClientSession(emit);

export function useListeningHistory(): ListeningEntry[] {
  return useSyncExternalStore(subscribe, getListeningHistory, () => emptySnapshot);
}

const emptyDeletions: ListeningHistoryDeletionState = { deletedIds: [], clearedAt: 0 };

/**
 * Historial para estadísticas: hasta 50.000 escuchas (registro ampliado en
 * IndexedDB) en vez de las 5.000 recientes.
 */
export function useStatsListeningHistory(): { entries: ListeningEntry[]; loaded: boolean } {
  const recent = useListeningHistory();
  const deletions = useSyncExternalStore(subscribe, getListeningHistoryDeletionState, () => emptyDeletions);
  return useExtendedListeningHistory(typeof window === "undefined" ? "anonymous" : scopeId(), recent, deletions);
}
