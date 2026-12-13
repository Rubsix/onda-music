import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";
import { LISTENING_HISTORY_LIMIT } from "@/lib/listening-constants";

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

export interface MusicSyncState {
  version: 1;
  history: ListeningEntry[];
  historyClearAt: number;
  deletedHistoryIds: string[];
  notifications: MusicSyncNotificationState;
  notificationPreferences: MusicSyncNotificationPreferences;
  savedQueues: MusicSyncSavedQueue[];
  deletedQueueIds: string[];
}

export const EMPTY_MUSIC_SYNC_STATE: MusicSyncState = {
  version: 1,
  history: [],
  historyClearAt: 0,
  deletedHistoryIds: [],
  notifications: { knownIds: [], unreadIds: [], readIds: [] },
  notificationPreferences: { releaseType: "all", lookbackDays: 365, unreadOnly: false, updatedAt: 0 },
  savedQueues: [],
  deletedQueueIds: [],
};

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

export function parseMusicSyncState(value: unknown): MusicSyncState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Partial<MusicSyncState>;
  if (state.version !== 1 || !Array.isArray(state.history) || state.history.length > MAX_HISTORY || !state.history.every(validEntry) ||
      typeof state.historyClearAt !== "number" || !Number.isFinite(state.historyClearAt) || !validStringIds(state.deletedHistoryIds) ||
      !validNotificationState(state.notifications) || !validPreferences(state.notificationPreferences) || !validSavedQueues(state.savedQueues) || !validStringIds(state.deletedQueueIds)) return null;
  return {
    version: 1,
    history: state.history,
    historyClearAt: state.historyClearAt,
    deletedHistoryIds: state.deletedHistoryIds.slice(-MAX_NOTIFICATION_IDS),
    notifications: state.notifications,
    notificationPreferences: state.notificationPreferences,
    savedQueues: state.savedQueues,
    deletedQueueIds: state.deletedQueueIds.slice(-MAX_NOTIFICATION_IDS),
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
  };
}
