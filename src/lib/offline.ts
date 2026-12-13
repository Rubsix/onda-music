"use client";

import { useSyncExternalStore } from "react";
import type { DownloadPlaylistRef } from "@/lib/download-collections";
import { mergeDownloadPlaylists, removeDownloadPlaylist } from "@/lib/download-collections";
import type { Track } from "@/lib/types";
import { isAndroid, Onda, type NativeDownload } from "@/lib/native";
import { isAudioMime } from "@/lib/audio-source";
export { useOnline } from "@/lib/connectivity";

export interface OfflineEntry {
  key: string;
  track: Track;
  videoId: string;
  url: string;
  opaque: boolean;
  bytes: number;
  at: number;
  storage?: "web" | "android";
  mime?: string;
  /** Legacy entries without an origin are treated as manual downloads. */
  origin?: "manual" | "automatic";
  playlists?: DownloadPlaylistRef[];
}
const LS_KEY = "onda.offline.v1";
const LS_SNAPSHOT_KEY = "onda.offline.snapshot";
const SNAPSHOT_CAP = 1000;
export const MEDIA_CACHE = "onda-media-v1";
const MAX_BYTES = 200 * 1024 * 1024;
const EMPTY: OfflineEntry[] = [];
let index: OfflineEntry[] | null = null;
const subscribers = new Set<() => void>();

export function getOfflineEntries(): OfflineEntry[] {
  if (index) return index;
  index = EMPTY;
  if (typeof window !== "undefined" && isAndroid()) {
    // En Android el índice vivo lo sincroniza el servicio nativo; en el arranque
    // en frío sin internet usamos la última foto guardada para entrar al modo
    // offline aunque el puente nativo aún no responda.
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(LS_SNAPSHOT_KEY) || "[]");
      if (Array.isArray(raw)) index = raw.filter((entry): entry is OfflineEntry =>
        entry && typeof entry.key === "string" && typeof entry.videoId === "string" &&
        typeof entry.url === "string" && entry.track?.key === entry.key);
    } catch { /* foto vacía */ }
    return index;
  }
  if (typeof window === "undefined") return index;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_KEY) || "[]");
    if (Array.isArray(raw)) index = raw.filter((entry): entry is OfflineEntry =>
      entry && typeof entry.key === "string" && typeof entry.videoId === "string" &&
      typeof entry.url === "string" && entry.track?.key === entry.key);
  } catch { /* índice vacío */ }
  return index;
}
function publish(next: OfflineEntry[]): void {
  if (isAndroid()) {
    try {
      localStorage.setItem(LS_SNAPSHOT_KEY, JSON.stringify(next.slice(0, SNAPSHOT_CAP).map((entry) => ({
        key: entry.key, track: entry.track, videoId: entry.videoId, url: entry.url,
        bytes: entry.bytes, at: entry.at, mime: entry.mime, opaque: entry.opaque,
        storage: entry.storage, origin: entry.origin ?? "manual", playlists: entry.playlists,
      }))));
    } catch { /* si no cabe, el índice en memoria basta */ }
  } else localStorage.setItem(LS_KEY, JSON.stringify(next));
  index = next;
  subscribers.forEach((notify) => notify());
}
export function replaceNativeOffline(downloads: NativeDownload[]): void {
  publish(downloads.filter((job) => job.status === "completed" && job.url && job.videoId).map((job) => ({
    key: job.key, track: { ...job.track, videoId: job.videoId }, videoId: job.videoId!, url: job.url!,
    opaque: false, bytes: job.bytes, at: job.at, storage: "android", mime: job.mime,
    origin: job.origin === "automatic" ? "automatic" : "manual", playlists: job.playlists ?? [],
  })));
}
export function useOfflineIndex(): OfflineEntry[] {
  return useSyncExternalStore((notify) => {
    subscribers.add(notify);
    const sync = () => { index = null; notify(); };
    window.addEventListener("storage", sync);
    return () => { subscribers.delete(notify); window.removeEventListener("storage", sync); };
  }, getOfflineEntries, () => EMPTY);
}
export function getOfflineTrack(key: string): OfflineEntry | undefined {
  return getOfflineEntries().find((entry) => entry.key === key);
}
/** Promotes a previously automatic file when the user explicitly downloads it. */
export function setOfflineTrackOrigin(key: string, origin: "manual" | "automatic"): void {
  const entry = getOfflineTrack(key);
  if (!entry) return;
  const merged = entry.origin !== "automatic" || origin === "manual" ? "manual" : "automatic";
  if (entry.origin === merged) return;
  publish(getOfflineEntries().map((item) => item.key === key ? { ...item, origin: merged } : item));
}
export function addOfflinePlaylistMembership(key: string, playlist: DownloadPlaylistRef): void {
  const entries = getOfflineEntries();
  if (!entries.some((entry) => entry.key === key)) return;
  publish(entries.map((entry) => entry.key === key
    ? { ...entry, playlists: mergeDownloadPlaylists(entry.playlists, playlist) }
    : entry));
}
export function removeOfflinePlaylistMembership(key: string, playlistId: string): void {
  const entries = getOfflineEntries();
  if (!entries.some((entry) => entry.key === key)) return;
  publish(entries.map((entry) => entry.key === key
    ? { ...entry, playlists: removeDownloadPlaylist(entry.playlists, playlistId) }
    : entry));
}
export function humanBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
export function offlineMediaUrl(key: string): string {
  return `${window.location.origin}/offline-media/${encodeURIComponent(key)}`;
}

/** Guarda solo respuestas legibles, completas y de audio. Nunca respuestas opacas. */
export async function saveTrackOffline(
  track: Track, videoId: string, url: string,
  options: {
    signal?: AbortSignal;
    mime?: string;
    playlists?: DownloadPlaylistRef[];
    origin?: "manual" | "automatic";
    onProgress?: (bytes: number, total: number) => void;
  } = {},
): Promise<{ ok: boolean; msg: string }> {
  if (typeof window === "undefined" || !("caches" in window) || isAndroid()) {
    return { ok: false, msg: "El guardado web requiere Cache Storage; Android usa su gestor nativo." };
  }
  const existingOffline = getOfflineTrack(track.key);
  if (existingOffline) {
    const incomingOrigin = options.origin ?? "manual";
    const mergedOrigin = existingOffline.origin !== "automatic" || incomingOrigin === "manual"
      ? "manual"
      : "automatic";
    const playlists = (options.playlists ?? []).reduce(
      (current, playlist) => mergeDownloadPlaylists(current, playlist),
      existingOffline.playlists ?? [],
    );
    if (mergedOrigin !== existingOffline.origin || playlists !== existingOffline.playlists) {
      publish(getOfflineEntries().map((entry) => entry.key === track.key
        ? { ...entry, origin: mergedOrigin, playlists }
        : entry));
    }
    return { ok: true, msg: "Ya estaba descargada." };
  }
  const stableUrl = offlineMediaUrl(track.key);
  try {
    if (!navigator.serviceWorker?.controller) {
      return { ok: false, msg: "Instala/activa la app web y recarga una vez para habilitar el audio sin conexión." };
    }
    await navigator.storage?.persist?.().catch(() => false);
    const response = await fetch(url, { mode: "cors", credentials: "omit", signal: options.signal, cache: "no-store" });
    if (!response.ok || response.type === "opaque") throw new Error("No se pudo descargar un archivo de audio legible (CORS/proveedor).");
    const mime = response.headers.get("content-type") || options.mime || "";
    if (!isAudioMime(mime)) throw new Error("La respuesta no es un archivo de audio.");
    const total = Number(response.headers.get("content-length")) || 0;
    if (total > MAX_BYTES) throw new Error("El archivo supera el límite de 200 MB por canción.");
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0;
    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          options.signal?.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > MAX_BYTES) throw new Error("El archivo supera el límite de 200 MB.");
          chunks.push(new Uint8Array(value));
          options.onProgress?.(bytes, total);
        }
      } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
    } else {
      const buffer = await response.arrayBuffer();
      bytes = buffer.byteLength;
      chunks.push(new Uint8Array(buffer));
    }
    options.signal?.throwIfAborted();
    if (!bytes || (total > 0 && bytes !== total)) throw new Error("La descarga está vacía o incompleta.");
    const media = await caches.open(MEDIA_CACHE);
    await media.put(stableUrl, new Response(new Blob(chunks, { type: mime }), {
      headers: { "Content-Type": mime, "Content-Length": String(bytes), "Accept-Ranges": "bytes" },
    }));
    try {
      options.signal?.throwIfAborted();
      publish([{
        key: track.key, track: { ...track, videoId }, videoId, url: stableUrl, opaque: false,
        bytes, at: Date.now(), mime, storage: "web", origin: options.origin ?? "manual",
        playlists: options.playlists ?? [],
      }, ...getOfflineEntries()]);
    } catch (error) { await media.delete(stableUrl); throw error; }
    return { ok: true, msg: "Descargada para escuchar sin conexión." };
  } catch (error) {
    if (options.signal?.aborted) return { ok: false, msg: "Descarga cancelada." };
    if (error instanceof DOMException && error.name === "QuotaExceededError") return { ok: false, msg: "Almacenamiento lleno: libera espacio." };
    return { ok: false, msg: error instanceof Error ? error.message : "No se pudo descargar el audio." };
  }
}

export async function removeTrackOffline(key: string): Promise<void> {
  if (isAndroid()) {
    await Onda.removeDownload({ key });
    replaceNativeOffline((await Onda.listDownloads()).downloads);
    return;
  }
  const hit = getOfflineTrack(key);
  if (!hit) return;
  await (await caches.open(MEDIA_CACHE)).delete(hit.url);
  publish(getOfflineEntries().filter((entry) => entry.key !== key));
}
export async function exportTrackOffline(key: string): Promise<void> {
  if (isAndroid()) { await Onda.exportDownload({ key }); return; }
  const entry = getOfflineTrack(key);
  if (!entry) throw new Error("La canción no está descargada.");
  const response = await (await caches.open(MEDIA_CACHE)).match(entry.url);
  if (!response || response.type === "opaque") throw new Error("Este archivo no se puede exportar; vuelve a descargarlo.");
  const url = URL.createObjectURL(await response.blob());
  const mime = entry.mime || "";
  const extension = /mp4/.test(mime) ? "m4a" : /aac/.test(mime) ? "aac" : /webm/.test(mime) ? "webm" : /ogg|opus/.test(mime) ? "ogg" : /flac/.test(mime) ? "flac" : /wav/.test(mime) ? "wav" : "mp3";
  const link = document.createElement("a");
  link.href = url;
  link.download = `${entry.track.title.replace(/[\\/:*?"<>|]/g, "_")}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
