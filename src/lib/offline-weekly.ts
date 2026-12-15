"use client";

import { cancelDownload, dismissDownload, getDownloadJobs, queueDownloads, refreshDownloadSnapshot, removeDownloadFromPlaylist } from "@/lib/downloads";
import { getOfflineEntries, getOfflineTrack, removeTrackOffline } from "@/lib/offline";
import { downloadPlaylistFor, mergeDownloadPlaylists, type DownloadPlaylistRef } from "@/lib/download-collections";
import { isAndroid } from "@/lib/native";
import { isOnline } from "@/lib/connectivity";
import { sp } from "@/lib/api";
import { fetchSmartRecommendations, normTrackSignature } from "@/lib/shuffle-modes";
import { toTrack, type Paging, type SpArtist, type SpTrack, type Track } from "@/lib/types";

export const WEEKLY_OFFLINE_PLAYLIST = {
  id: "onda:weekly-offline",
  name: "Sin conexión",
  image: null,
} as const;
export const WEEKLY_OFFLINE_TRACK_COUNT = 30;
export const WEEKLY_OFFLINE_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = "onda.weeklyOffline.v1:";
const AUTO_DOWNLOAD_KEY = "onda.weeklyOffline.autoDownload";

/** true (por defecto): «Sin conexión» se descarga sola cada semana; false: ONDA pregunta antes. */
export function getWeeklyOfflineAutoDownload(): boolean {
  if (typeof window === "undefined") return true;
  try { return localStorage.getItem(AUTO_DOWNLOAD_KEY) !== "0"; } catch { return true; }
}

export function setWeeklyOfflineAutoDownload(on: boolean): void {
  try { localStorage.setItem(AUTO_DOWNLOAD_KEY, on ? "1" : "0"); } catch { /* sin almacenamiento */ }
}

export type WeeklyOfflineRefreshResult =
  | { status: "updated"; tracks: Track[]; added: number }
  | { status: "not-due" | "offline" | "insufficient" | "declined"; tracks?: Track[]; available?: number };

const inFlight = new Map<string, Promise<WeeklyOfflineRefreshResult>>();

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(userId)}`;
}

export function getWeeklyOfflineLastRefresh(userId: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const saved = Number(localStorage.getItem(storageKey(userId)) || 0);
    return Number.isFinite(saved) && saved > 0 ? saved : 0;
  } catch { return 0; }
}

export function isWeeklyOfflineRefreshDue(userId: string, now = Date.now()): boolean {
  const last = getWeeklyOfflineLastRefresh(userId);
  return !last || now - last >= WEEKLY_OFFLINE_REFRESH_MS;
}

/** Picks a personalized order and returns exactly 30 unique tracks, or fewer if the catalog has too few. */
export function selectWeeklyOfflineTracks(
  recommended: readonly Track[],
  fallback: readonly Track[],
  count = WEEKLY_OFFLINE_TRACK_COUNT,
): Track[] {
  const seen = new Set<string>();
  const selected: Track[] = [];
  for (const track of [...recommended, ...fallback]) {
    if (!track?.key || !track.title || !Array.isArray(track.artists)) continue;
    const signature = normTrackSignature(track);
    const identities = [track.key, track.spotifyId ?? "", signature].filter(Boolean);
    if (identities.some((identity) => seen.has(identity))) continue;
    identities.forEach((identity) => seen.add(identity));
    selected.push({
      ...track,
      isRecommended: true,
      recommendBadge: "Sin conexión",
      recommendationReason: track.recommendationReason ?? "Elegida a partir de tus artistas afines y tu historial de escucha.",
      themeTag: undefined,
    });
    if (selected.length >= count) break;
  }
  return selected;
}

async function artistTopTracks(artists: SpArtist[]): Promise<Track[]> {
  const selected = artists.filter((artist) => artist.id).slice(0, 6);
  const lists = await Promise.all(selected.map((artist) =>
    sp<{ tracks?: SpTrack[] }>(`artists/${encodeURIComponent(artist.id)}/top-tracks?market=from_token`)
      .then((response) => (response.tracks ?? []).map((track) => toTrack(track)))
      .catch(() => [] as Track[]),
  ));
  return lists.flat();
}

async function generateWeeklyTracks(seedTracks: Track[], topArtists: SpArtist[]): Promise<Track[]> {
  const seeds = seedTracks.filter((track) => Boolean(track?.key && track?.title));
  const artistNames = Array.from(new Set(topArtists.map((artist) => artist.name.trim()).filter(Boolean)));
  let recommended: Track[] = [];
  try {
    recommended = await fetchSmartRecommendations(seeds, 60, artistNames);
  } catch { /* conserva semillas y top tracks como respaldo si falla una radio */ }

  let artistTracks: Track[] = [];
  if (recommended.length < WEEKLY_OFFLINE_TRACK_COUNT) {
    artistTracks = await artistTopTracks(topArtists);
  }
  return selectWeeklyOfflineTracks(recommended, [...artistTracks, ...seeds]);
}

interface ExistingOfflineTrack {
  key: string;
  origin: "manual" | "automatic";
  status: string;
  playlists: DownloadPlaylistRef[];
}

async function removeStaleAutomaticTrack(key: string, status: string): Promise<void> {
  if (isAndroid()) {
    // El plugin cancela WorkManager y elimina el archivo y su registro en una operación.
    await dismissDownload(key);
    return;
  }
  if (["queued", "resolving", "downloading"].includes(status)) await cancelDownload(key);
  await dismissDownload(key);
  if (getOfflineTrack(key)) await removeTrackOffline(key);
}

async function retirePreviousWeek(selectedKeys: Set<string>): Promise<void> {
  const records = new Map<string, ExistingOfflineTrack>();
  for (const entry of getOfflineEntries()) {
    records.set(entry.key, {
      key: entry.key,
      // Old unmarked files were saved by explicit user actions and must survive.
      origin: entry.origin === "automatic" ? "automatic" : "manual",
      status: "completed",
      playlists: entry.playlists ?? [],
    });
  }
  for (const job of getDownloadJobs()) {
    const previous = records.get(job.key);
    records.set(job.key, {
      key: job.key,
      origin: previous?.origin === "manual" || job.origin !== "automatic" ? "manual" : "automatic",
      status: job.status,
      playlists: (job.playlists ?? []).reduce(
        (current, playlist) => mergeDownloadPlaylists(current, playlist),
        previous?.playlists ?? [],
      ),
    });
  }

  for (const record of records.values()) {
    if (selectedKeys.has(record.key)) continue;
    const hasWeeklyMembership = Boolean(downloadPlaylistFor(record.playlists, WEEKLY_OFFLINE_PLAYLIST.id));
    if (record.origin === "automatic") {
      await removeStaleAutomaticTrack(record.key, record.status);
    } else if (hasWeeklyMembership) {
      // La descarga manual se conserva; solo sale de la playlist semanal.
      await removeDownloadFromPlaylist(record.key, WEEKLY_OFFLINE_PLAYLIST.id);
    }
  }
}

/**
 * Refreshes only while ONDA is open and online. No worker or periodic job runs
 * while the app is closed. Legacy downloads with no origin marker are manual.
 */
export function refreshWeeklyOfflinePlaylist({
  userId,
  seedTracks,
  topArtists,
  online = isOnline(),
  now = Date.now(),
  confirm,
}: {
  userId: string;
  seedTracks: Track[];
  topArtists: SpArtist[];
  online?: boolean;
  now?: number;
  /** Si la descarga automática está apagada, se pregunta antes de descargar. */
  confirm?: (count: number) => Promise<boolean>;
}): Promise<WeeklyOfflineRefreshResult> {
  if (!online || !isOnline()) return Promise.resolve({ status: "offline" });
  if (!userId) return Promise.resolve({ status: "insufficient", available: 0 });
  const current = inFlight.get(userId);
  if (current) return current;
  if (!isWeeklyOfflineRefreshDue(userId, now)) return Promise.resolve({ status: "not-due" });

  const task = (async (): Promise<WeeklyOfflineRefreshResult> => {
    // Capture native state before reconciling; all work happens in the foreground.
    await refreshDownloadSnapshot();
    const tracks = await generateWeeklyTracks(seedTracks, topArtists);
    if (tracks.length !== WEEKLY_OFFLINE_TRACK_COUNT) {
      return { status: "insufficient", tracks, available: tracks.length };
    }
    if (!getWeeklyOfflineAutoDownload() && confirm && !(await confirm(tracks.length))) {
      // «Ahora no»: se conserva lo anterior y se vuelve a preguntar la próxima semana.
      try { localStorage.setItem(storageKey(userId), String(now)); } catch { /* sin almacenamiento */ }
      return { status: "declined", tracks };
    }
    const selectedKeys = new Set(tracks.map((track) => track.key));
    await retirePreviousWeek(selectedKeys);
    const added = await queueDownloads(tracks, WEEKLY_OFFLINE_PLAYLIST, { origin: "automatic" });
    try { localStorage.setItem(storageKey(userId), String(now)); } catch { /* foreground update still succeeded */ }
    return { status: "updated", tracks, added };
  })().finally(() => {
    inFlight.delete(userId);
  });
  inFlight.set(userId, task);
  return task;
}
