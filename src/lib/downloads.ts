"use client";

import { useSyncExternalStore } from "react";
import { App } from "@capacitor/app";
import { mergeDownloadPlaylists, removeDownloadPlaylist, type DownloadPlaylist, type DownloadPlaylistRef } from "@/lib/download-collections";
import { getBackendUrl } from "@/lib/backend";
import { resolveDownloadSource } from "@/lib/audio-source";
import { addOfflinePlaylistMembership, getOfflineEntries, getOfflineTrack, removeOfflinePlaylistMembership, replaceNativeOffline, saveTrackOffline, setOfflineTrackOrigin } from "@/lib/offline";
import { isAndroid, Onda, type NativeDownload, type DownloadStatus } from "@/lib/native";
import { isOnline } from "@/lib/connectivity";
import { ensureDownloadBackground } from "@/lib/download-background";
import type { Track } from "@/lib/types";
import { getDownloadQuality } from "@/lib/download-quality";

export interface DownloadJob extends NativeDownload { status: DownloadStatus }
const KEY = "onda.downloads.v1";
const EMPTY: DownloadJob[] = [];
let jobs: DownloadJob[] = EMPTY;
let hydrated = false;
let running = 0;
const active = new Map<string, AbortController>();
const subscribers = new Set<() => void>();
let initialization: Promise<void> | null = null;
export function getDownloadJobs(): DownloadJob[] {
  if (!hydrated && typeof window !== "undefined" && !isAndroid()) {
    hydrated = true;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]") as DownloadJob[];
      jobs = Array.isArray(saved) ? saved.filter((job) => job.track?.key === job.key).map((job) => ({
        ...job, status: ["resolving", "downloading"].includes(job.status) ? "queued" : job.status,
      })) : EMPTY;
    } catch { jobs = EMPTY; }
  }
  return jobs;
}
function publish(next: DownloadJob[]): void {
  jobs = next;
  if (!isAndroid()) {
    try { localStorage.setItem(KEY, JSON.stringify(jobs)); } catch { /* progreso local; los archivos guardados tienen su índice propio */ }
  }
  subscribers.forEach((notify) => notify());
}
function update(key: string, values: Partial<DownloadJob>) {
  publish(getDownloadJobs().map((job) => job.key === key ? { ...job, ...values } : job));
}
export function useDownloads(): DownloadJob[] {
  return useSyncExternalStore((notify) => {
    subscribers.add(notify);
    return () => { subscribers.delete(notify); };
  }, getDownloadJobs, () => EMPTY);
}
export function getWifiOnly(): boolean {
  try { return localStorage.getItem("onda.downloadWifiOnly") === "1"; } catch { return false; }
}
/** Android: las descargas nuevas esperan a que el teléfono esté cargando. */
export function getChargingOnly(): boolean {
  try { return localStorage.getItem("onda.downloadChargingOnly") === "1"; } catch { return false; }
}
export function setChargingOnly(value: boolean): void {
  try { localStorage.setItem("onda.downloadChargingOnly", value ? "1" : "0"); } catch { /* almacenamiento lleno o bloqueado */ }
}
export function setWifiOnly(value: boolean): void {
  localStorage.setItem("onda.downloadWifiOnly", value ? "1" : "0");
}
function syncNative(data: { downloads: NativeDownload[] }): void {
  publish(data.downloads);
  replaceNativeOffline(data.downloads);
}
export function initializeDownloads(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    if (!isAndroid()) {
      getDownloadJobs();
      window.addEventListener("online", pump);
      pump();
      return;
    }
    await Onda.addListener("downloadsChanged", syncNative);
    syncNative(await Onda.listDownloads());
    await App.addListener("appStateChange", ({ isActive }) => {
      if (isActive) void Onda.listDownloads().then(syncNative).catch(() => undefined);
    });
  })().catch((error: unknown) => {
    initialization = null;
    throw error;
  });
  return initialization;
}
export async function refreshDownloadSnapshot(): Promise<DownloadJob[]> {
  if (!isAndroid()) return getDownloadJobs();
  const data = await Onda.listDownloads();
  syncNative(data);
  return data.downloads;
}

export async function queueDownloads(
  tracks: Track[],
  playlist?: DownloadPlaylist,
  options: { origin?: "manual" | "automatic"; priority?: "normal" | "collection" | "automatic" } = {},
): Promise<number> {
  const quality = getDownloadQuality();
  const origin = options.origin === "automatic" ? "automatic" : "manual";
  const requestedPriority = options.priority ?? (origin === "automatic" ? "automatic" : playlist ? "collection" : "normal");
  const seen = new Set<string>();
  let added = 0;
  let firstError: unknown;
  for (const [position, track] of tracks.entries()) {
    if (!track?.key || seen.has(track.key)) continue;
    seen.add(track.key);
    const membership: DownloadPlaylistRef | undefined = playlist
      ? { ...playlist, position }
      : undefined;
    const offline = getOfflineTrack(track.key);
    const currentJob = getDownloadJobs().find((job) => job.key === track.key);
    const activeJob = currentJob && ["queued", "resolving", "downloading"].includes(currentJob.status);
    const mergedOrigin: "manual" | "automatic" =
      (currentJob && (currentJob.origin ?? "manual") !== "automatic") || origin === "manual"
        ? "manual"
        : "automatic";
    const existingPriority = currentJob?.priority ?? (currentJob?.playlists?.length ? "collection" : "normal");
    const mergedPriority: "normal" | "collection" | "automatic" =
      existingPriority === "collection" || requestedPriority === "collection"
        ? "collection"
        : currentJob && (currentJob.origin ?? "manual") !== "automatic" && origin === "automatic"
          ? existingPriority
          : requestedPriority;

    try {
      if (isAndroid()) {
        // El plugin fusiona membresía y procedencia en una descarga existente
        // sin duplicar el archivo ni volver a encolarlo.
        await Onda.enqueueDownload({
          track,
          backend: getBackendUrl(),
          wifiOnly: getWifiOnly(),
          chargingOnly: getChargingOnly(),
          quality,
          origin,
          priority: mergedPriority,
          ...(membership ? { playlist: membership } : {}),
        });
        if (offline || activeJob) continue;
      } else {
        if (membership && offline) addOfflinePlaylistMembership(track.key, membership);
        if (offline) setOfflineTrackOrigin(track.key, origin);
        if (currentJob) {
          const playlists = mergeDownloadPlaylists(currentJob.playlists, membership);
          const nextJob = { ...currentJob, origin: mergedOrigin, priority: mergedPriority, ...(playlists.length ? { playlists } : {}) };
          publish(getDownloadJobs().map((job) => job.key === track.key ? nextJob : job));
        }
        if (offline || activeJob) continue;
        const playlists = mergeDownloadPlaylists(currentJob?.playlists, membership);
        publish([{
          key: track.key, track, status: "queued", progress: 0, bytes: 0, totalBytes: 0, at: Date.now(), quality,
          origin: mergedOrigin,
          priority: mergedPriority,
          ...(playlists.length ? { playlists } : {}),
        }, ...getDownloadJobs().filter((job) => job.key !== track.key)]);
      }
      added++;
      // Las letras son metadatos pequeños; guardarlas no bloquea la cola de audio.
      void import("@/lib/lyrics").then(({ cacheDownloadLyrics }) => cacheDownloadLyrics(track)).catch(() => undefined);
    } catch (error) {
      firstError ??= error;
    }
  }
  if (isAndroid()) {
    try {
      syncNative(await Onda.listDownloads());
      // Sin exención de batería, Android pausa las descargas al apagar la
      // pantalla: ofrecerla una vez por semana a lo sumo, sin bloquear la cola.
      if (added > 0) void ensureDownloadBackground();
    } catch (error) { firstError ??= error; }
  } else pump();
  if (firstError) throw firstError;
  return added;
}
function pump(): void {
  if (!isOnline() || isAndroid()) return;
  // Concurrencia acotada para no saturar la API ni el almacenamiento.
  const pendingJobs = getDownloadJobs()
    .filter((job) => job.status === "queued" && !active.has(job.key))
    .sort((left, right) => {
      const rank = (job: DownloadJob) => job.priority === "collection" ? 0 : job.priority === "automatic" ? 2 : 1;
      const priorityDifference = rank(left) - rank(right);
      if (priorityDifference) return priorityDifference;
      if (left.priority === "collection" && right.priority === "collection") {
        const leftPosition = Math.min(...(left.playlists ?? []).map((item) => item.position), Number.MAX_SAFE_INTEGER);
        const rightPosition = Math.min(...(right.playlists ?? []).map((item) => item.position), Number.MAX_SAFE_INTEGER);
        if (leftPosition !== rightPosition) return leftPosition - rightPosition;
      }
      return left.at - right.at;
    });
  for (const job of pendingJobs) {
    if (running >= 2) break;
    running++;
    const controller = new AbortController();
    active.set(job.key, controller);
    update(job.key, { status: "resolving", error: undefined });
    void (async () => {
      try {
        const source = await resolveDownloadSource(job.track, controller.signal, job.quality ?? "high");
        controller.signal.throwIfAborted();
        update(job.key, { status: "downloading", videoId: source.videoId });
        const result = await saveTrackOffline(job.track, source.videoId, source.url, {
          signal: controller.signal, mime: source.mime, playlists: job.playlists ?? [], origin: job.origin ?? "manual",
          onProgress: (bytes, totalBytes) => update(job.key, { bytes, totalBytes, progress: totalBytes ? Math.min(99, Math.round(bytes * 100 / totalBytes)) : 0 }),
        });
        if (!result.ok) throw new Error(result.msg);
        const entry = getOfflineTrack(job.key);
        update(job.key, { status: "completed", progress: 100, bytes: entry?.bytes || 0 });
      } catch (error) {
        update(job.key, { status: controller.signal.aborted ? "cancelled" : "failed", error: error instanceof Error ? error.message : "Falló la descarga." });
      } finally {
        active.delete(job.key);
        running--;
        pump();
      }
    })();
  }
}
export async function cancelDownload(key: string): Promise<void> {
  if (isAndroid()) {
    await Onda.cancelDownload({ key });
    syncNative(await Onda.listDownloads());
  } else {
    active.get(key)?.abort();
    update(key, { status: "cancelled", error: undefined });
  }
}
export async function dismissDownload(key: string): Promise<void> {
  if (isAndroid()) { await Onda.removeDownload({ key }); syncNative(await Onda.listDownloads()); }
  else publish(getDownloadJobs().filter((job) => job.key !== key));
}
export async function removeDownloadFromPlaylist(key: string, playlistId: string): Promise<void> {
  if (isAndroid()) {
    await Onda.removeDownloadFromPlaylist({ key, playlistId });
    syncNative(await Onda.listDownloads());
    return;
  }
  publish(getDownloadJobs().map((job) => job.key === key
    ? { ...job, playlists: removeDownloadPlaylist(job.playlists, playlistId) }
    : job));
  removeOfflinePlaylistMembership(key, playlistId);
}
export function downloadSummary(): { saved: number; active: number; failed: number } {
  return {
    saved: getOfflineEntries().length,
    active: getDownloadJobs().filter((job) => ["queued", "resolving", "downloading"].includes(job.status)).length,
    failed: getDownloadJobs().filter((job) => job.status === "failed").length,
  };
}
