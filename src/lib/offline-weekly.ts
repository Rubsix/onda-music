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

/* ------------------------- cantidad y mezcla (Configuración) ------------------------- */

/** Límites de la barra de cantidad. Cada canción es una descarga: la cola las baja de a poco. */
export const WEEKLY_OFFLINE_MIN_COUNT = 10;
export const WEEKLY_OFFLINE_MAX_COUNT = 100;
export const WEEKLY_OFFLINE_COUNT_STEP = 5;
const SETTINGS_KEY = "onda.weeklyOffline.settings.v1";
export const WEEKLY_OFFLINE_SETTINGS_EVENT = "onda:weekly-offline-settings";

export interface WeeklyOfflineSettings {
  /** Si el usuario quiere la playlist. Apagada, no se descarga nada nuevo. */
  enabled: boolean;
  /** Cuántas canciones (10 a 100). */
  count: number;
  /** Porcentaje de canciones nuevas: 0 = solo lo que te gusta, 100 = solo nuevas. */
  newShare: number;
}
export const DEFAULT_WEEKLY_OFFLINE_SETTINGS: WeeklyOfflineSettings = { enabled: true, count: WEEKLY_OFFLINE_TRACK_COUNT, newShare: 50 };

export function normalizeWeeklyOfflineSettings(raw: Partial<WeeklyOfflineSettings> | null | undefined): WeeklyOfflineSettings {
  const count = Math.round(Number(raw?.count ?? WEEKLY_OFFLINE_TRACK_COUNT) / WEEKLY_OFFLINE_COUNT_STEP) * WEEKLY_OFFLINE_COUNT_STEP;
  const share = Math.round(Number(raw?.newShare ?? 50) / 10) * 10;
  return {
    enabled: raw?.enabled !== false,
    count: Number.isFinite(count) ? Math.max(WEEKLY_OFFLINE_MIN_COUNT, Math.min(WEEKLY_OFFLINE_MAX_COUNT, count)) : WEEKLY_OFFLINE_TRACK_COUNT,
    newShare: Number.isFinite(share) ? Math.max(0, Math.min(100, share)) : 50,
  };
}

export function getWeeklyOfflineSettings(): WeeklyOfflineSettings {
  if (typeof window === "undefined") return DEFAULT_WEEKLY_OFFLINE_SETTINGS;
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    return normalizeWeeklyOfflineSettings(saved ? JSON.parse(saved) as Partial<WeeklyOfflineSettings> : null);
  } catch { return DEFAULT_WEEKLY_OFFLINE_SETTINGS; }
}

/**
 * Guarda la configuración y avisa a la app. Con `refreshNow`, la app vuelve a armar la
 * playlist al momento, sin esperar a la semana siguiente.
 */
export function saveWeeklyOfflineSettings(next: Partial<WeeklyOfflineSettings>, refreshNow = false): WeeklyOfflineSettings {
  const settings = normalizeWeeklyOfflineSettings({ ...getWeeklyOfflineSettings(), ...next });
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* sin almacenamiento */ }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(WEEKLY_OFFLINE_SETTINGS_EVENT, { detail: { refreshNow } }));
  return settings;
}

/** Hace que la próxima revisión vuelva a armar la playlist aunque no haya pasado la semana. */
export function clearWeeklyOfflineRefresh(userId: string): void {
  try { localStorage.removeItem(storageKey(userId)); } catch { /* sin almacenamiento */ }
}

const LIKED_BADGE = "Te gusta";
const NEW_BADGE = "Nueva para ti";

/**
 * Mezcla la playlist: `newShare` % de canciones nuevas y el resto de las que te gustan,
 * intercaladas en proporción. Si un lado no alcanza, el otro completa la cantidad.
 * Sin repetidas (por clave, id de Spotify o título y artistas).
 */
export function mixWeeklyOfflineTracks(
  liked: readonly Track[],
  fresh: readonly Track[],
  count: number,
  newShare: number,
): Track[] {
  const seen = new Set<string>();
  const unique = (list: readonly Track[]) => {
    const out: Track[] = [];
    for (const track of list) {
      if (!track?.key || !track.title || !Array.isArray(track.artists)) continue;
      const identities = [track.key, track.spotifyId ?? "", normTrackSignature(track)].filter(Boolean);
      if (identities.some((identity) => seen.has(identity))) continue;
      identities.forEach((identity) => seen.add(identity));
      out.push(track);
    }
    return out;
  };
  // Lo que te gusta reclama primero sus identidades: una canción guardada nunca cuenta como «nueva».
  const likedPool = unique(liked).map((track) => ({ track, fresh: false }));
  const freshPool = unique(fresh).map((track) => ({ track, fresh: true }));
  const wantFresh = Math.round((count * Math.max(0, Math.min(100, newShare))) / 100);
  let takeFresh = Math.min(wantFresh, freshPool.length);
  let takeLiked = Math.min(count - takeFresh, likedPool.length);
  takeFresh = Math.min(freshPool.length, count - takeLiked);
  takeLiked = Math.min(likedPool.length, count - takeFresh);
  const pickedFresh = freshPool.slice(0, takeFresh);
  const pickedLiked = likedPool.slice(0, takeLiked);
  // Intercaladas en proporción (como Bresenham), para que no queden todas las nuevas al final.
  const total = pickedFresh.length + pickedLiked.length;
  const out: Track[] = [];
  let f = 0, l = 0;
  for (let i = 0; i < total; i++) {
    const freshDue = pickedFresh.length > 0 && (l >= pickedLiked.length || (f + 0.5) / pickedFresh.length <= (l + 0.5) / Math.max(1, pickedLiked.length));
    const entry = freshDue ? pickedFresh[f++] : pickedLiked[l++];
    out.push({
      ...entry.track,
      isRecommended: true,
      recommendBadge: entry.fresh ? NEW_BADGE : LIKED_BADGE,
      recommendationReason: entry.fresh
        ? entry.track.recommendationReason ?? "Nueva para ti, elegida a partir de tus artistas afines y tu historial."
        : "Una de las canciones que más te gustan.",
      themeTag: undefined,
    });
  }
  return out;
}

export type WeeklyOfflineRefreshResult =
  | { status: "updated"; tracks: Track[]; added: number }
  | { status: "not-due" | "offline" | "insufficient" | "declined" | "disabled"; tracks?: Track[]; available?: number };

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

async function artistTopTracks(artists: SpArtist[], limit = 6): Promise<Track[]> {
  const selected = artists.filter((artist) => artist.id).slice(0, limit);
  const lists = await Promise.all(selected.map((artist) =>
    sp<{ tracks?: SpTrack[] }>(`artists/${encodeURIComponent(artist.id)}/top-tracks?market=from_token`)
      .then((response) => (response.tracks ?? []).map((track) => toTrack(track)))
      .catch(() => [] as Track[]),
  ));
  return lists.flat();
}

/** Tus «Me gusta» más recientes: 50 por página de Spotify (vacía sin cuenta). */
async function likedTracks(pages: number): Promise<Track[]> {
  const out: Track[] = [];
  for (let page = 0; page < pages; page++) {
    try {
      const result = await sp<Paging<{ track?: SpTrack | null }>>(`me/tracks?limit=50&offset=${page * 50}&market=from_token`);
      const items = result?.items ?? [];
      out.push(...items.flatMap((item) => (item?.track?.name ? [toTrack(item.track)] : [])));
      if (items.length < 50) break;
    } catch { break; }
  }
  return out;
}

/** Fisher–Yates: lo que te gusta cambia de semana en semana. `random` inyectable para pruebas. */
function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function generateWeeklyTracks(
  seedTracks: Track[],
  topArtists: SpArtist[],
  settings: WeeklyOfflineSettings,
  random: () => number,
): Promise<Track[]> {
  const seeds = seedTracks.filter((track) => Boolean(track?.key && track?.title));
  const big = settings.count > 50;
  const liked = shuffle([...seeds, ...(await likedTracks(big ? 3 : 1))], random);
  const knownKeys = new Set(liked.flatMap((track) => [track.key, track.spotifyId ?? "", normTrackSignature(track)]).filter(Boolean));
  const isNew = (track: Track) => !knownKeys.has(track.key) && !knownKeys.has(track.spotifyId ?? "") && !knownKeys.has(normTrackSignature(track));
  let fresh: Track[] = [];
  // Con la barra toda a la izquierda no hace falta buscar nada nuevo.
  if (settings.newShare > 0 || liked.length < settings.count) {
    const artistNames = Array.from(new Set(topArtists.map((artist) => artist.name.trim()).filter(Boolean)));
    try {
      fresh = (await fetchSmartRecommendations(seeds, Math.max(60, settings.count * 2), artistNames)).filter(isNew);
    } catch { /* lo que te gusta y los éxitos de tus artistas completan si falla una radio */ }
    const wantFresh = Math.round((settings.count * settings.newShare) / 100);
    if (fresh.length < wantFresh || fresh.length + liked.length < settings.count) {
      fresh = [...fresh, ...(await artistTopTracks(topArtists, big ? 12 : 6)).filter(isNew)];
    }
  }
  return mixWeeklyOfflineTracks(liked, fresh, settings.count, settings.newShare);
}

/** Basta con el 80 % de lo pedido; con menos se conserva la semana anterior. */
export function weeklyOfflineMinimum(count: number): number {
  return Math.ceil(count * 0.8);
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
  random = Math.random,
}: {
  userId: string;
  seedTracks: Track[];
  topArtists: SpArtist[];
  online?: boolean;
  now?: number;
  /** Si la descarga automática está apagada, se pregunta antes de descargar. */
  confirm?: (count: number) => Promise<boolean>;
  random?: () => number;
}): Promise<WeeklyOfflineRefreshResult> {
  const settings = getWeeklyOfflineSettings();
  // Playlist apagada: no se descarga nada nuevo (lo ya descargado se conserva).
  if (!settings.enabled) return Promise.resolve({ status: "disabled" });
  if (!online || !isOnline()) return Promise.resolve({ status: "offline" });
  if (!userId) return Promise.resolve({ status: "insufficient", available: 0 });
  const current = inFlight.get(userId);
  if (current) return current;
  if (!isWeeklyOfflineRefreshDue(userId, now)) return Promise.resolve({ status: "not-due" });

  const task = (async (): Promise<WeeklyOfflineRefreshResult> => {
    // Capture native state before reconciling; all work happens in the foreground.
    await refreshDownloadSnapshot();
    const tracks = await generateWeeklyTracks(seedTracks, topArtists, settings, random);
    if (tracks.length < weeklyOfflineMinimum(settings.count)) {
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
