"use client";

import { applySyncedExtras, getExtrasSync } from "@/lib/extras-sync";
import { useSyncExternalStore } from "react";
import { sessionHeaders } from "@/lib/api";
import { getArtistNotificationState, mergeArtistNotificationState } from "@/lib/artist-notification-state";
import {
  getArtistNotificationPreferences,
  mergeArtistNotificationPreferences,
} from "@/lib/artist-notification-preferences";
import {
  applySyncedListeningHistory,
  getListeningHistory,
  getListeningHistoryDeletionState,
  mergeListeningHistoryDeletionState,
} from "@/lib/listening-history";
import { mergeSavedQueues, getSavedQueues, getSavedQueueDeletionIds, mergeSavedQueueDeletionIds } from "@/lib/saved-queues";
import { getClientSession } from "@/lib/session-client";
import { EMPTY_MUSIC_SYNC_STATE, parseMusicSyncState, type MusicSyncState } from "@/lib/music-sync-contract";
import { addMusicDataChangedListener } from "@/lib/music-data-events";
import { apiFetch } from "@/lib/backend";
import { applySyncedListeningControls, getListeningControlsSync } from "@/lib/listening-controls";
import { applySyncedLibraryOrganization, getLibraryOrganizationSync } from "@/lib/library-organization";
import { applySyncedMixConfig, getMixConfigSync } from "@/lib/transitions";
import { applySyncedLocalPlaylists, getLocalPlaylistsSync } from "@/hooks/useLocalPlaylists";

const ENABLED_PREFIX = "onda.music_cloud_sync.v1:";
const IDLE_STATUS: MusicCloudSyncStatus = { state: "idle", message: "", lastSyncedAt: null };

export interface MusicCloudSyncStatus {
  state: "idle" | "syncing" | "synced" | "error";
  message: string;
  lastSyncedAt: number | null;
}

export interface MusicCloudSyncAvailability {
  available: boolean;
  authenticated: boolean;
}

const statusListeners = new Set<() => void>();
const enabledListeners = new Set<() => void>();
let status = IDLE_STATUS;
let statusScope = accountScope();
let applyingRemoteState = false;
const inFlightByAccount = new Map<string, Promise<MusicSyncState>>();
let syncTimer: number | null = null;

function accountScope(): string {
  const session = getClientSession();
  if (session?.userId) return `user:${session.userId}`;
  if (session?.userName) return `${session.mode}:${session.userName.trim().toLowerCase()}`;
  return session?.mode ?? "anonymous";
}

function enabledKey(): string {
  return `${ENABLED_PREFIX}${encodeURIComponent(accountScope())}`;
}

function eligibleSession(): boolean {
  const mode = getClientSession()?.mode;
  return mode === "oauth" || mode === "sp_dc";
}

function emitStatus() {
  statusListeners.forEach((listener) => listener());
}

function getStatus(): MusicCloudSyncStatus {
  return statusScope === accountScope() ? status : IDLE_STATUS;
}

function setStatus(next: MusicCloudSyncStatus) {
  statusScope = accountScope();
  status = next;
  emitStatus();
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function subscribeEnabled(listener: () => void) {
  enabledListeners.add(listener);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    enabledListeners.delete(listener);
    if (enabledListeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

function onStorage(event: StorageEvent) {
  if (event.key?.startsWith(ENABLED_PREFIX)) enabledListeners.forEach((listener) => listener());
}

export function isMusicCloudSyncEnabled(): boolean {
  if (typeof window === "undefined" || !eligibleSession()) return false;
  try {
    return localStorage.getItem(enabledKey()) === "1";
  } catch {
    return false;
  }
}

export function useMusicCloudSyncEnabled(): boolean {
  return useSyncExternalStore(subscribeEnabled, isMusicCloudSyncEnabled, () => false);
}

export function useMusicCloudSyncStatus(): MusicCloudSyncStatus {
  return useSyncExternalStore(subscribeStatus, getStatus, () => IDLE_STATUS);
}

export function setMusicCloudSyncEnabled(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(enabledKey(), "1");
    else localStorage.removeItem(enabledKey());
  } catch {
    if (enabled) throw new Error("No se pudo guardar la preferencia de sincronización en este navegador.");
  }
  enabledListeners.forEach((listener) => listener());
  if (!enabled) setStatus({ state: "idle", message: "Sincronización desactivada", lastSyncedAt: getStatus().lastSyncedAt });
}

export async function checkMusicCloudSyncAvailability(): Promise<MusicCloudSyncAvailability> {
  const response = await apiFetch("/api/music-sync", { headers: { ...sessionHeaders() }, cache: "no-store" });
  const data = await response.json().catch(() => ({})) as Partial<MusicCloudSyncAvailability>;
  if (!response.ok) throw new Error("No se pudo comprobar la sincronización en la nube.");
  return { available: data.available === true, authenticated: data.authenticated === true };
}

/** El servidor acepta hasta 5 MB: si las playlists no caben, van las más recientes (el resto sigue aquí). */
const PLAYLISTS_BUDGET_CHARS = 3_500_000;
function fitPlaylistsInBudget(value: MusicSyncState["localPlaylists"]): MusicSyncState["localPlaylists"] {
  let used = 0;
  const playlists = [...value.playlists].sort((a, b) => b.updatedAt - a.updatedAt).filter((playlist) => {
    const size = JSON.stringify(playlist).length;
    if (used + size > PLAYLISTS_BUDGET_CHARS) return false;
    used += size;
    return true;
  });
  return { playlists, deleted: value.deleted };
}

function buildLocalState(): MusicSyncState {
  return {
    ...EMPTY_MUSIC_SYNC_STATE,
    history: getListeningHistory(),
    historyClearAt: getListeningHistoryDeletionState().clearedAt,
    deletedHistoryIds: getListeningHistoryDeletionState().deletedIds,
    notifications: getArtistNotificationState(),
    notificationPreferences: getArtistNotificationPreferences(),
    savedQueues: getSavedQueues(),
    deletedQueueIds: getSavedQueueDeletionIds(),
    listeningControls: getListeningControlsSync(),
    libraryOrganization: getLibraryOrganizationSync(),
    mixConfig: getMixConfigSync(),
    localPlaylists: fitPlaylistsInBudget(getLocalPlaylistsSync()),
    extras: getExtrasSync(),
  };
}

function applyRemoteState(remote: MusicSyncState): void {
  applyingRemoteState = true;
  try {
    mergeListeningHistoryDeletionState({
      deletedIds: remote.deletedHistoryIds,
      clearedAt: remote.historyClearAt,
    });
    applySyncedListeningHistory(remote.history);
    mergeArtistNotificationState(remote.notifications);
    mergeArtistNotificationPreferences(remote.notificationPreferences);
    mergeSavedQueueDeletionIds(remote.deletedQueueIds);
    mergeSavedQueues(remote.savedQueues);
    // Ajustes completos: solo se aplican si la nube tiene una versión más reciente.
    applySyncedListeningControls(remote.listeningControls);
    applySyncedLibraryOrganization(remote.libraryOrganization);
    applySyncedMixConfig(remote.mixConfig);
    applySyncedLocalPlaylists(remote.localPlaylists);
    applySyncedExtras(remote.extras);
  } finally {
    applyingRemoteState = false;
  }
}

export async function syncMusicCloudNow(): Promise<MusicSyncState> {
  if (!eligibleSession()) throw new Error("Conecta una cuenta completa de Spotify para sincronizar tus datos.");
  if (!isMusicCloudSyncEnabled()) throw new Error("Activa la sincronización en la nube primero.");
  const scope = accountScope();
  const existing = inFlightByAccount.get(scope);
  if (existing) return existing;

  setStatus({ state: "syncing", message: "Sincronizando tus datos…", lastSyncedAt: getStatus().lastSyncedAt });
  const task = (async () => {
    const response = await apiFetch("/api/music-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sessionHeaders() },
      body: JSON.stringify({ state: buildLocalState() }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({})) as { state?: unknown; error?: string; syncedAt?: number };
    if (!response.ok) throw new Error(data.error || "No se pudo sincronizar con la nube.");
    const remote = parseMusicSyncState(data.state);
    if (!remote) throw new Error("La nube devolvió datos de sincronización incompatibles.");
    if (scope !== accountScope()) throw new Error("La cuenta cambió durante la sincronización. Vuelve a intentarlo.");
    applyRemoteState(remote);
    const syncedAt = typeof data.syncedAt === "number" ? data.syncedAt : Date.now();
    setStatus({ state: "synced", message: `Sincronizado ${new Intl.DateTimeFormat("es-CO", { hour: "2-digit", minute: "2-digit" }).format(syncedAt)}`, lastSyncedAt: syncedAt });
    return remote;
  })();
  inFlightByAccount.set(scope, task);
  try {
    return await task;
  } catch (error) {
    if (scope === accountScope()) {
      const lastSyncedAt = getStatus().lastSyncedAt;
      setStatus({ state: "error", message: (error as Error).message || "Falló la sincronización.", lastSyncedAt });
    }
    throw error;
  } finally {
    if (inFlightByAccount.get(scope) === task) inFlightByAccount.delete(scope);
  }
}

export async function enableMusicCloudSync(): Promise<void> {
  const scope = accountScope();
  setMusicCloudSyncEnabled(true);
  try {
    await syncMusicCloudNow();
  } catch (error) {
    if (scope === accountScope()) setMusicCloudSyncEnabled(false);
    throw error;
  }
}

export async function deleteMusicCloudCopy(): Promise<void> {
  const scope = accountScope();
  const response = await apiFetch("/api/music-sync", {
    method: "DELETE",
    headers: { ...sessionHeaders() },
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || "No se pudo borrar la copia de la nube.");
  if (scope !== accountScope()) throw new Error("La cuenta cambió durante la operación. Vuelve a comprobar la copia remota.");
  setMusicCloudSyncEnabled(false);
  setStatus({ state: "idle", message: "Copia en la nube borrada", lastSyncedAt: null });
}

function scheduleSync(): void {
  if (applyingRemoteState || !isMusicCloudSyncEnabled() || typeof window === "undefined") return;
  if (syncTimer !== null) window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => {
    syncTimer = null;
    void syncMusicCloudNow().catch(() => undefined);
  }, 1_200);
}

/** Mount once in the app shell: changes to history/settings replicate across signed-in devices. */
export function startMusicCloudAutoSync(): () => void {
  if (typeof window === "undefined") return () => {};
  const onDataChanged = () => scheduleSync();
  const removeDataListener = addMusicDataChangedListener(onDataChanged);
  window.addEventListener("online", onDataChanged);
  if (isMusicCloudSyncEnabled()) scheduleSync();
  return () => {
    removeDataListener();
    window.removeEventListener("online", onDataChanged);
    if (syncTimer !== null) window.clearTimeout(syncTimer);
    syncTimer = null;
  };
}
