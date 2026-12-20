import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";
import { LISTENING_HISTORY_LIMIT } from "@/lib/listening-constants";
import type { ListeningControls } from "@/lib/listening-controls";
import type { LibraryOrganization } from "@/lib/library-organization";
import type { MixConfig } from "@/lib/transitions";

export interface MusicSyncNotificationState {
  knownIds: string[];
  unreadIds: string[];
  readIds: string[];
}

export interface MusicSyncNotificationPreferences {
  releaseType: "all" | "album" | "ep" | "single";
  lookbackDays: 7 | 30 | 90 | 365;
  unreadOnly: boolean;
  updatedAt: number;
}

export interface MusicSyncSavedQueue {
  id: string;
  name: string;
  savedAt: number;
  contextId: string | null;
  tracks: Track[];
}

/** Ajuste sincronizado completo: gana el más reciente (por sección). */
export interface MusicSyncSetting<T> {
  updatedAt: number;
  value: T;
}

/** Playlist creada en ONDA, con su portada personalizada. */
export interface MusicSyncPlaylist {
  id: string;
  name: string;
  description: string;
  image: string | null;
  tracks: Track[];
  createdAt: string;
  updatedAt: number;
  spotifyId?: string;
  collaborative?: boolean;
}

export interface MusicSyncLocalPlaylists {
  playlists: MusicSyncPlaylist[];
  /** Tombstones: una playlist borrada después de su último cambio no revive. */
  deleted: { id: string; at: number }[];
}

export interface MusicSyncState {
  version: 1;
  history: ListeningEntry[];
  historyClearAt: number;
  deletedHistoryIds: string[];
  notifications: MusicSyncNotificationState;
  notificationPreferences: MusicSyncNotificationPreferences;
  savedQueues: MusicSyncSavedQueue[];
  deletedQueueIds: string[];
  /** Ocultas por playlist, pospuestas y playlists fuera del perfil de gustos. */
  listeningControls: MusicSyncSetting<ListeningControls>;
  /** Fijados y carpetas de «Tu biblioteca». */
  libraryOrganization: MusicSyncSetting<LibraryOrganization>;
  /** Modo mezcla por playlist, transiciones editadas y Mezcla DJ. */
  mixConfig: MusicSyncSetting<MixConfig>;
  /** Playlists propias de ONDA (no las de Spotify, que ya viven en tu cuenta). */
  localPlaylists: MusicSyncLocalPlaylists;
  /** Extras: votos del Duelo, «Mejorar», historial de DJ Livi y «Guardar al salir». */
  extras: MusicSyncSetting<MusicSyncExtras>;
}

export interface MusicSyncExtras {
  duel: { duels: number; tournaments: number; wins: Record<string, { track: Track; wins: number }> };
  enhanced: string[];
  djRecent: string[];
  presaves: { albumId: string; uri: string; name: string; artist: string; image: string | null; releaseDate: string }[];
}

export const EMPTY_MUSIC_SYNC_EXTRAS: MusicSyncExtras = {
  duel: { duels: 0, tournaments: 0, wins: {} },
  enhanced: [],
  djRecent: [],
  presaves: [],
};

export const EMPTY_MUSIC_SYNC_STATE: MusicSyncState = {
  version: 1,
  history: [],
  historyClearAt: 0,
  deletedHistoryIds: [],
  notifications: { knownIds: [], unreadIds: [], readIds: [] },
  notificationPreferences: { releaseType: "all", lookbackDays: 365, unreadOnly: false, updatedAt: 0 },
  savedQueues: [],
  deletedQueueIds: [],
  listeningControls: { updatedAt: 0, value: { hidden: {}, snoozed: {}, tasteExcluded: [] } },
  libraryOrganization: { updatedAt: 0, value: { pins: [], folders: [] } },
  mixConfig: { updatedAt: 0, value: { playlists: {}, dj: { enabled: true } } },
  localPlaylists: { playlists: [], deleted: [] },
  extras: { updatedAt: 0, value: EMPTY_MUSIC_SYNC_EXTRAS },
};

export const MAX_SYNCED_PLAYLISTS = 300;
export const MAX_TRACKS_PER_SYNCED_PLAYLIST = 5_000;
/** Portadas personalizadas: JPEG de 320 px (unas decenas de KB). */
export const MAX_SYNCED_COVER_CHARS = 400_000;
const MAX_PLAYLIST_TOMBSTONES = 1_000;

const MAX_HISTORY = LISTENING_HISTORY_LIMIT;
const MAX_SAVED_QUEUES = 12;
const MAX_TRACKS_PER_QUEUE = 500;
const MAX_NOTIFICATION_IDS = 5_000;

function nullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

export function isMusicSyncTrack(value: unknown): value is Track {
  if (!value || typeof value !== "object") return false;
  const track = value as Partial<Track>;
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

function validEntry(value: unknown): value is ListeningEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ListeningEntry>;
  return typeof entry.id === "string" && entry.id.length > 0 &&
    typeof entry.playedAt === "number" && Number.isFinite(entry.playedAt) && isMusicSyncTrack(entry.track);
}

function validPreferences(value: unknown): value is MusicSyncNotificationPreferences {
  if (!value || typeof value !== "object") return false;
  const preferences = value as Partial<MusicSyncNotificationPreferences>;
  return (preferences.releaseType === "all" || preferences.releaseType === "album" || preferences.releaseType === "ep" || preferences.releaseType === "single") &&
    (preferences.lookbackDays === 7 || preferences.lookbackDays === 30 || preferences.lookbackDays === 90 || preferences.lookbackDays === 365) &&
    typeof preferences.unreadOnly === "boolean" &&
    typeof preferences.updatedAt === "number" && Number.isFinite(preferences.updatedAt);
}

function validStringIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_NOTIFICATION_IDS && value.every((id) => typeof id === "string" && id.length <= 256);
}

function validNotificationState(value: unknown): value is MusicSyncNotificationState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<MusicSyncNotificationState>;
  return validStringIds(state.knownIds) && validStringIds(state.unreadIds) && validStringIds(state.readIds);
}

function validSavedQueues(value: unknown): value is MusicSyncSavedQueue[] {
  if (!Array.isArray(value) || value.length > MAX_SAVED_QUEUES) return false;
  return value.every((queue) => {
    if (!queue || typeof queue !== "object") return false;
    const saved = queue as Partial<MusicSyncSavedQueue>;
    return typeof saved.id === "string" && saved.id.length > 0 &&
      typeof saved.name === "string" && saved.name.length > 0 && saved.name.length <= 120 &&
      typeof saved.savedAt === "number" && Number.isFinite(saved.savedAt) &&
      (saved.contextId === null || typeof saved.contextId === "string") &&
      Array.isArray(saved.tracks) && saved.tracks.length > 0 && saved.tracks.length <= MAX_TRACKS_PER_QUEUE && saved.tracks.every(isMusicSyncTrack);
  });
}

const MAX_SETTING_ENTRIES = 1_000;
const MAX_KEYS_PER_ENTRY = 5_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function shortString(value: unknown, max = 256): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validListeningControls(value: unknown): value is ListeningControls {
  if (!isRecord(value) || !isRecord(value.hidden) || !isRecord(value.snoozed) || !Array.isArray(value.tasteExcluded)) return false;
  const hidden = Object.entries(value.hidden);
  const snoozed = Object.entries(value.snoozed);
  return hidden.length <= MAX_SETTING_ENTRIES &&
    hidden.every(([id, keys]) => shortString(id) && Array.isArray(keys) && keys.length <= MAX_KEYS_PER_ENTRY && keys.every((key) => shortString(key))) &&
    snoozed.length <= MAX_KEYS_PER_ENTRY &&
    snoozed.every(([key, entry]) => shortString(key) && isRecord(entry) && finiteNumber(entry.until) &&
      typeof entry.title === "string" && entry.title.length <= 500 && typeof entry.artist === "string" && entry.artist.length <= 500 &&
      (entry.image === null || (typeof entry.image === "string" && entry.image.length <= 2_048))) &&
    value.tasteExcluded.length <= MAX_SETTING_ENTRIES && value.tasteExcluded.every((id) => shortString(id)) &&
    (value.allowExplicit === undefined || typeof value.allowExplicit === "boolean");
}

function validLibraryOrganization(value: unknown): value is LibraryOrganization {
  if (!isRecord(value) || !Array.isArray(value.pins) || !Array.isArray(value.folders)) return false;
  return value.pins.length <= 4 && value.pins.every((id) => shortString(id)) &&
    value.folders.length <= MAX_SETTING_ENTRIES &&
    value.folders.every((folder) => isRecord(folder) && shortString(folder.id) && shortString(folder.name, 200) &&
      Array.isArray(folder.items) && folder.items.length <= MAX_KEYS_PER_ENTRY && folder.items.every((id) => shortString(id)));
}

function validTransitionProgram(value: unknown): boolean {
  return isRecord(value) && shortString(value.preset, 40) && finiteNumber(value.bars) &&
    shortString(value.volume, 40) && shortString(value.eq, 40) && shortString(value.fx, 40) &&
    (value.outMs === null || finiteNumber(value.outMs)) && (value.inMs === null || finiteNumber(value.inMs)) &&
    finiteNumber(value.nudgeMs) && typeof value.tempoMatch === "boolean";
}

function validMixConfig(value: unknown): value is MixConfig {
  if (!isRecord(value) || !isRecord(value.playlists)) return false;
  if (value.dj !== undefined && !(isRecord(value.dj) && typeof value.dj.enabled === "boolean")) return false;
  const playlists = Object.entries(value.playlists);
  return playlists.length <= MAX_SETTING_ENTRIES && playlists.every(([id, mix]) => {
    if (!shortString(id) || !isRecord(mix) || typeof mix.enabled !== "boolean" || !isRecord(mix.transitions)) return false;
    const transitions = Object.entries(mix.transitions);
    return transitions.length <= MAX_KEYS_PER_ENTRY && transitions.every(([pair, program]) => shortString(pair, 600) && validTransitionProgram(program));
  });
}

/**
 * Las secciones de ajustes son opcionales para aceptar copias y clientes anteriores
 * (quedan vacías con updatedAt 0), pero si vienen deben ser válidas.
 */
function parseSetting<T>(value: unknown, valid: (value: unknown) => value is T, fallback: MusicSyncSetting<T>): MusicSyncSetting<T> | null {
  if (value === undefined) return fallback;
  if (!isRecord(value) || !finiteNumber(value.updatedAt) || value.updatedAt < 0 || !valid(value.value)) return null;
  return { updatedAt: value.updatedAt, value: value.value };
}

function isEmptySetting(value: unknown): boolean {
  if (!isRecord(value)) return true;
  return Object.values(value).every((part) =>
    Array.isArray(part) ? part.length === 0 : isRecord(part) ? Object.keys(part).length === 0 || part.enabled === true : true);
}

/** El ajuste más reciente gana; en empate se prefiere el que tiene datos (copias anteriores sin fecha). */
export function pickNewerSetting<T>(first: MusicSyncSetting<T>, second: MusicSyncSetting<T>): MusicSyncSetting<T> {
  if (second.updatedAt !== first.updatedAt) return second.updatedAt > first.updatedAt ? second : first;
  return isEmptySetting(second.value) && !isEmptySetting(first.value) ? first : second;
}

function parseSyncedPlaylist(value: unknown): MusicSyncPlaylist | null {
  if (!isRecord(value) || !shortString(value.id) || typeof value.name !== "string" || value.name.length === 0 || value.name.length > 300) return null;
  if (!finiteNumber(value.updatedAt) || !Array.isArray(value.tracks) || value.tracks.length > MAX_TRACKS_PER_SYNCED_PLAYLIST) return null;
  const image = typeof value.image === "string" && value.image.length <= MAX_SYNCED_COVER_CHARS &&
    (value.image.startsWith("https://") || value.image.startsWith("data:image/")) ? value.image : null;
  return {
    id: value.id,
    name: value.name,
    description: typeof value.description === "string" ? value.description.slice(0, 1_000) : "",
    image,
    // Una canción con formato raro no tumba toda la sincronización: se omite.
    tracks: value.tracks.filter(isMusicSyncTrack),
    createdAt: typeof value.createdAt === "string" ? value.createdAt.slice(0, 40) : new Date(0).toISOString(),
    updatedAt: value.updatedAt,
    ...(typeof value.spotifyId === "string" && value.spotifyId.length <= 64 ? { spotifyId: value.spotifyId } : {}),
    ...(typeof value.collaborative === "boolean" ? { collaborative: value.collaborative } : {}),
  };
}

/** Tolerante: lo que no tenga formato válido se ignora en vez de rechazar el estado entero. */
function parseLocalPlaylists(value: unknown): MusicSyncLocalPlaylists {
  if (!isRecord(value)) return { playlists: [], deleted: [] };
  const playlists = Array.isArray(value.playlists)
    ? value.playlists.slice(0, MAX_SYNCED_PLAYLISTS).map(parseSyncedPlaylist).filter((p): p is MusicSyncPlaylist => p !== null)
    : [];
  const deleted = Array.isArray(value.deleted)
    ? value.deleted
      .filter((d): d is { id: string; at: number } => isRecord(d) && shortString(d.id) && finiteNumber(d.at))
      .map((d) => ({ id: d.id, at: d.at }))
      .slice(-MAX_PLAYLIST_TOMBSTONES)
    : [];
  return { playlists, deleted };
}

export function mergeLocalPlaylists(first: MusicSyncLocalPlaylists, second: MusicSyncLocalPlaylists): MusicSyncLocalPlaylists {
  const deletedAt = new Map<string, number>();
  for (const d of [...first.deleted, ...second.deleted]) deletedAt.set(d.id, Math.max(deletedAt.get(d.id) ?? 0, d.at));
  const byId = new Map<string, MusicSyncPlaylist>();
  for (const playlist of [...first.playlists, ...second.playlists]) {
    const existing = byId.get(playlist.id);
    if (!existing || playlist.updatedAt >= existing.updatedAt) byId.set(playlist.id, playlist);
  }
  const playlists = Array.from(byId.values())
    .filter((playlist) => playlist.updatedAt > (deletedAt.get(playlist.id) ?? -1))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SYNCED_PLAYLISTS);
  const alive = new Set(playlists.map((p) => p.id));
  const deleted = Array.from(deletedAt, ([id, at]) => ({ id, at }))
    .filter((d) => !alive.has(d.id))
    .sort((a, b) => a.at - b.at)
    .slice(-MAX_PLAYLIST_TOMBSTONES);
  return { playlists, deleted };
}

/** Tolerante: lo que no valide se descarta sin rechazar todo el estado. */
export function parseExtras(value: unknown): MusicSyncSetting<MusicSyncExtras> {
  if (!isRecord(value) || !finiteNumber(value.updatedAt) || value.updatedAt < 0 || !isRecord(value.value)) {
    return EMPTY_MUSIC_SYNC_STATE.extras;
  }
  const raw = value.value;
  const strings = (list: unknown, max: number) => Array.isArray(list) ? list.filter((item): item is string => shortString(item)).slice(0, max) : [];
  const duelRaw = isRecord(raw.duel) ? raw.duel : {};
  const wins: MusicSyncExtras["duel"]["wins"] = {};
  if (isRecord(duelRaw.wins)) {
    for (const [key, entry] of Object.entries(duelRaw.wins).slice(0, 50)) {
      if (shortString(key) && isRecord(entry) && isMusicSyncTrack(entry.track) && finiteNumber(entry.wins) && entry.wins >= 0) {
        wins[key] = { track: entry.track, wins: Math.floor(entry.wins) };
      }
    }
  }
  const presaves = Array.isArray(raw.presaves)
    ? raw.presaves.filter((item): item is MusicSyncExtras["presaves"][number] => isRecord(item) && shortString(item.albumId) && shortString(item.uri)
      && typeof item.name === "string" && typeof item.artist === "string" && (item.image === null || typeof item.image === "string")
      && typeof item.releaseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.releaseDate)).slice(0, 200)
    : [];
  return {
    updatedAt: value.updatedAt,
    value: {
      duel: {
        duels: finiteNumber(duelRaw.duels) && duelRaw.duels >= 0 ? Math.floor(duelRaw.duels) : 0,
        tournaments: finiteNumber(duelRaw.tournaments) && duelRaw.tournaments >= 0 ? Math.floor(duelRaw.tournaments) : 0,
        wins,
      },
      enhanced: strings(raw.enhanced, 500),
      djRecent: strings(raw.djRecent, 200),
      presaves,
    },
  };
}

export function parseMusicSyncState(value: unknown): MusicSyncState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Partial<MusicSyncState>;
  if (state.version !== 1 || !Array.isArray(state.history) || state.history.length > MAX_HISTORY || !state.history.every(validEntry) ||
      typeof state.historyClearAt !== "number" || !Number.isFinite(state.historyClearAt) || !validStringIds(state.deletedHistoryIds) ||
      !validNotificationState(state.notifications) || !validPreferences(state.notificationPreferences) || !validSavedQueues(state.savedQueues) || !validStringIds(state.deletedQueueIds)) return null;
  const listeningControls = parseSetting(state.listeningControls, validListeningControls, EMPTY_MUSIC_SYNC_STATE.listeningControls);
  const libraryOrganization = parseSetting(state.libraryOrganization, validLibraryOrganization, EMPTY_MUSIC_SYNC_STATE.libraryOrganization);
  const mixConfig = parseSetting(state.mixConfig, validMixConfig, EMPTY_MUSIC_SYNC_STATE.mixConfig);
  if (!listeningControls || !libraryOrganization || !mixConfig) return null;
  return {
    version: 1,
    history: state.history,
    historyClearAt: state.historyClearAt,
    deletedHistoryIds: state.deletedHistoryIds.slice(-MAX_NOTIFICATION_IDS),
    notifications: state.notifications,
    notificationPreferences: state.notificationPreferences,
    savedQueues: state.savedQueues,
    deletedQueueIds: state.deletedQueueIds.slice(-MAX_NOTIFICATION_IDS),
    listeningControls,
    libraryOrganization,
    mixConfig,
    localPlaylists: parseLocalPlaylists(state.localPlaylists),
    extras: parseExtras(state.extras),
  };
}

/** Vercel corta peticiones y respuestas en 4,5 MB: se deja margen para el resto del mensaje. */
export const MAX_MUSIC_SYNC_BYTES = 4_200_000;
const HISTORY_SHARE = 0.4;

const jsonBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/** Se queda con los primeros elementos que caben; `bytes` es lo que ocupan con sus comas. */
function takeFitting<T>(items: T[], budget: number, stopAtFirst: boolean): { kept: T[]; bytes: number } {
  const kept: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = jsonBytes(item) + 1;
    if (bytes + size > budget) {
      if (stopAtFirst) break;
      continue;
    }
    kept.push(item);
    bytes += size;
  }
  return { kept, bytes };
}

/**
 * Recorta el estado para que quepa en un envío. Ajustes, borrados y colas van siempre; de las
 * playlists y las escuchas viajan las más recientes. No se pierde nada: las dos partes combinan
 * lo que reciben, así que lo omitido sigue donde estaba.
 */
export function fitMusicSyncState(state: MusicSyncState, maxBytes = MAX_MUSIC_SYNC_BYTES): { state: MusicSyncState; trimmed: boolean } {
  if (jsonBytes(state) <= maxBytes) return { state, trimmed: false };
  const fixed = jsonBytes({ ...state, history: [], localPlaylists: { ...state.localPlaylists, playlists: [] } });
  const available = Math.max(0, maxBytes - fixed);
  const newestHistory = [...state.history].sort((a, b) => b.playedAt - a.playedAt);
  const newestPlaylists = [...state.localPlaylists.playlists].sort((a, b) => b.updatedAt - a.updatedAt);
  // Las escuchas tienen una parte asegurada; lo que no usen las playlists también es suyo.
  const reserved = Math.min(available * HISTORY_SHARE, jsonBytes(newestHistory));
  const playlists = takeFitting(newestPlaylists, available - reserved, false);
  const history = takeFitting(newestHistory, available - playlists.bytes, true);
  return {
    state: { ...state, history: history.kept, localPlaylists: { ...state.localPlaylists, playlists: playlists.kept } },
    trimmed: true,
  };
}

function entryIdentity(entry: ListeningEntry): string {
  return `${entry.track.key}\u0000${entry.playedAt}`;
}

export function mergeMusicSyncStates(first: MusicSyncState, second: MusicSyncState): MusicSyncState {
  const historyById = new Map<string, ListeningEntry>();
  const played = new Set<string>();
  for (const entry of [...first.history, ...second.history]) {
    const identity = entryIdentity(entry);
    if (historyById.has(entry.id) || played.has(identity)) continue;
    historyById.set(entry.id, entry);
    played.add(identity);
  }
  const deletedHistoryIds = Array.from(new Set([...first.deletedHistoryIds, ...second.deletedHistoryIds])).slice(-MAX_NOTIFICATION_IDS);
  const deleted = new Set(deletedHistoryIds);
  const historyClearAt = Math.max(first.historyClearAt, second.historyClearAt);
  const history = Array.from(historyById.values())
    .filter((entry) => !deleted.has(entry.id) && entry.playedAt > historyClearAt)
    .sort((a, b) => b.playedAt - a.playedAt)
    .slice(0, MAX_HISTORY);

  const knownIds = Array.from(new Set([...first.notifications.knownIds, ...second.notifications.knownIds])).slice(-MAX_NOTIFICATION_IDS);
  const readIds = Array.from(new Set([...first.notifications.readIds, ...second.notifications.readIds])).slice(-MAX_NOTIFICATION_IDS);
  const read = new Set(readIds);
  const unreadIds = Array.from(new Set([...first.notifications.unreadIds, ...second.notifications.unreadIds]))
    .filter((id) => !read.has(id))
    .slice(-1_000);
  const notificationPreferences = second.notificationPreferences.updatedAt >= first.notificationPreferences.updatedAt
    ? second.notificationPreferences
    : first.notificationPreferences;

  const deletedQueueIds = Array.from(new Set([...first.deletedQueueIds, ...second.deletedQueueIds])).slice(-MAX_NOTIFICATION_IDS);
  const deletedQueues = new Set(deletedQueueIds);
  const queueMap = new Map(first.savedQueues.filter((queue) => !deletedQueues.has(queue.id)).map((queue) => [queue.id, queue]));
  for (const queue of second.savedQueues) {
    if (deletedQueues.has(queue.id)) continue;
    const existing = queueMap.get(queue.id);
    if (!existing || queue.savedAt > existing.savedAt) queueMap.set(queue.id, queue);
  }
  const savedQueues = Array.from(queueMap.values()).sort((a, b) => b.savedAt - a.savedAt).slice(0, MAX_SAVED_QUEUES);

  return {
    version: 1,
    history,
    historyClearAt,
    deletedHistoryIds,
    notifications: { knownIds, unreadIds, readIds },
    notificationPreferences,
    savedQueues,
    deletedQueueIds,
    listeningControls: pickNewerSetting(first.listeningControls, second.listeningControls),
    libraryOrganization: pickNewerSetting(first.libraryOrganization, second.libraryOrganization),
    mixConfig: pickNewerSetting(first.mixConfig, second.mixConfig),
    localPlaylists: mergeLocalPlaylists(first.localPlaylists, second.localPlaylists),
    extras: pickNewerSetting(first.extras, second.extras),
  };
}
