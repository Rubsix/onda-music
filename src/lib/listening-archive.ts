"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import type { ListeningEntry } from "@/lib/listening-history";
import type { ListeningPlaylistContext } from "@/lib/listening-playlists";
import type { Track } from "@/lib/types";
import { announceMusicDataChanged } from "@/lib/music-data-events";

const STORAGE_PREFIX = "onda.listening_archive.v1:";
const LEGACY_TRACK_LIMIT = 80;
const MAX_SEEN_ENTRY_IDS = 20_000;
const ARCHIVE_MONTHS = 60;

export interface ListeningArchiveTrackCount {
  track: Track;
  plays: number;
}

export interface ListeningSourcePlayCounts {
  spotify: number;
  youtube: number;
}

export interface ListeningArchivePlaylistCount extends ListeningPlaylistContext {
  plays: number;
}

interface MutableMonth {
  plays: number;
  tracks: Record<string, ListeningArchiveTrackCount>;
  /** False only for older archives that may have hit the former 80-track cap. */
  trackListComplete?: boolean;
  /** Exact source totals for archives recorded after source tracking was added. */
  sourcePlays?: ListeningSourcePlayCounts;
  sourceStatsComplete?: boolean;
  /** Playlist-attributed plays; absent/false means older history lacks this context. */
  playlistPlays?: Record<string, ListeningArchivePlaylistCount>;
  playlistStatsComplete?: boolean;
}

interface ArchiveState {
  version: 1;
  days: Record<string, number>;
  months: Record<string, MutableMonth>;
  seenEntryIds: string[];
}

export interface ListeningArchiveDay {
  date: string;
  plays: number;
}

export interface ListeningArchiveMonth {
  month: string;
  plays: number;
  /** All distinct tracks heard that month, with no fixed top-N cap. */
  tracks: ListeningArchiveTrackCount[];
  /** False when migrating a legacy month whose track list had reached its old cap. */
  trackListComplete?: boolean;
  /** Monthly Spotify/YouTube totals; legacy incomplete months may be approximate. */
  sourcePlays?: ListeningSourcePlayCounts;
  sourceStatsComplete?: boolean;
  /** Per-playlist counts where the playback source was known to ONDA. */
  playlistPlays?: ListeningArchivePlaylistCount[];
  /** False when archived listens predate playlist-context tracking. */
  playlistStatsComplete?: boolean;
}

export interface ListeningArchiveSnapshot {
  days: ListeningArchiveDay[];
  months: ListeningArchiveMonth[];
}

const emptyState = (): ArchiveState => ({ version: 1, days: {}, months: {}, seenEntryIds: [] });
const listeners = new Set<() => void>();
const archiveViewSnapshots = new WeakMap<ArchiveState, ListeningArchiveSnapshot>();

function sourceForTrack(track: Track): keyof ListeningSourcePlayCounts {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId)) ? "youtube" : "spotify";
}

function normalizeSourcePlays(value: unknown): ListeningSourcePlayCounts | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sourcePlays = value as Partial<ListeningSourcePlayCounts>;
  if ([sourcePlays.spotify, sourcePlays.youtube].some((plays) =>
    typeof plays !== "number" || !Number.isFinite(plays) || plays < 0,
  )) return null;
  return { spotify: sourcePlays.spotify!, youtube: sourcePlays.youtube! };
}

function sourceCountsFromTracks(tracks: Record<string, ListeningArchiveTrackCount>): ListeningSourcePlayCounts {
  const counts: ListeningSourcePlayCounts = { spotify: 0, youtube: 0 };
  for (const value of Object.values(tracks)) {
    if (!value?.track || typeof value.plays !== "number" || !Number.isFinite(value.plays)) continue;
    counts[sourceForTrack(value.track)] += Math.max(0, value.plays);
  }
  return counts;
}

function normalizePlaylistPlays(value: unknown): Record<string, ListeningArchivePlaylistCount> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, ListeningArchivePlaylistCount> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<ListeningArchivePlaylistCount>;
    if (typeof item.plays !== "number" || !Number.isFinite(item.plays) || item.plays <= 0 ||
        typeof item.name !== "string" || !item.name.trim()) continue;
    result[id] = {
      id,
      name: item.name.trim(),
      image: typeof item.image === "string" ? item.image : null,
      plays: Math.floor(item.plays),
    };
  }
  return result;
}

function normalizeMonth(value: unknown): MutableMonth | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<MutableMonth>;
  if (typeof candidate.plays !== "number" || !Number.isFinite(candidate.plays) ||
      !candidate.tracks || typeof candidate.tracks !== "object" || Array.isArray(candidate.tracks)) return null;
  const tracks = candidate.tracks as Record<string, ListeningArchiveTrackCount>;
  const trackListComplete = typeof candidate.trackListComplete === "boolean"
    ? candidate.trackListComplete
    : Object.keys(tracks).length < LEGACY_TRACK_LIMIT;
  const suppliedSourcePlays = normalizeSourcePlays(candidate.sourcePlays);
  const sourcePlays = suppliedSourcePlays ?? sourceCountsFromTracks(tracks);
  return {
    plays: Math.max(0, candidate.plays),
    tracks,
    trackListComplete,
    sourcePlays,
    sourceStatsComplete: typeof candidate.sourceStatsComplete === "boolean"
      ? candidate.sourceStatsComplete
      : suppliedSourcePlays !== null || trackListComplete,
    playlistPlays: normalizePlaylistPlays(candidate.playlistPlays),
    playlistStatsComplete: candidate.playlistStatsComplete === true,
  };
}
const snapshots = new Map<string, { raw: string | null; state: ArchiveState }>();
let revision = 0;
let storageListenerInstalled = false;

function emit() {
  revision++;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  installStorageListener();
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

function localDay(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localMonth(timestamp: number): string {
  return localDay(timestamp).slice(0, 7);
}

function sortAndTrim(state: ArchiveState): ArchiveState {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - ARCHIVE_MONTHS / 12);
  const cutoffDay = localDay(cutoff.getTime());
  for (const day of Object.keys(state.days)) {
    if (day < cutoffDay) delete state.days[day];
  }
  const months = Object.keys(state.months).sort();
  for (const month of months.slice(0, Math.max(0, months.length - ARCHIVE_MONTHS))) delete state.months[month];
  state.seenEntryIds = state.seenEntryIds.slice(-MAX_SEEN_ENTRY_IDS);
  return state;
}

function addEntryToState(state: ArchiveState, entry: ListeningEntry, seenIds: Set<string>): void {
  if (seenIds.has(entry.id)) return;
  const day = localDay(entry.playedAt);
  const monthKey = day.slice(0, 7);
  state.days[day] = (state.days[day] ?? 0) + 1;
  const month = state.months[monthKey] ?? {
    plays: 0,
    tracks: {},
    trackListComplete: true,
    sourcePlays: { spotify: 0, youtube: 0 },
    sourceStatsComplete: true,
    playlistPlays: {},
    playlistStatsComplete: true,
  };
  month.trackListComplete ??= Object.keys(month.tracks).length < LEGACY_TRACK_LIMIT;
  month.sourcePlays ??= sourceCountsFromTracks(month.tracks);
  month.sourceStatsComplete ??= month.trackListComplete;
  month.playlistPlays ??= {};
  month.playlistStatsComplete ??= false;
  month.plays += 1;
  month.sourcePlays[sourceForTrack(entry.track)] += 1;
  if (entry.playlist?.id && entry.playlist.name.trim()) {
    const playlist = month.playlistPlays[entry.playlist.id];
    if (playlist) {
      playlist.plays += 1;
      playlist.name = entry.playlist.name.trim();
      if (entry.playlist.image) playlist.image = entry.playlist.image;
    } else {
      month.playlistPlays[entry.playlist.id] = {
        id: entry.playlist.id,
        name: entry.playlist.name.trim(),
        image: entry.playlist.image || null,
        plays: 1,
      };
    }
  } else {
    month.playlistStatsComplete = false;
  }
  const trackCount = month.tracks[entry.track.key];
  if (trackCount) {
    trackCount.plays += 1;
    trackCount.track = entry.track;
  } else {
    month.tracks[entry.track.key] = { track: entry.track, plays: 1 };
  }
  state.months[monthKey] = month;
  state.seenEntryIds.push(entry.id);
  seenIds.add(entry.id);
}

function removeEntryFromState(state: ArchiveState, entry: ListeningEntry): void {
  if (!state.seenEntryIds.includes(entry.id)) return;
  const day = localDay(entry.playedAt);
  const monthKey = day.slice(0, 7);
  if (state.days[day]) {
    state.days[day] -= 1;
    if (state.days[day] <= 0) delete state.days[day];
  }
  const month = state.months[monthKey];
  if (month) {
    month.plays = Math.max(0, month.plays - 1);
    month.sourcePlays ??= sourceCountsFromTracks(month.tracks);
    month.sourcePlays[sourceForTrack(entry.track)] = Math.max(
      0,
      month.sourcePlays[sourceForTrack(entry.track)] - 1,
    );
    const trackCount = month.tracks[entry.track.key];
    if (trackCount) {
      trackCount.plays -= 1;
      if (trackCount.plays <= 0) delete month.tracks[entry.track.key];
    }
    const playlistId = entry.playlist?.id;
    const playlist = playlistId ? month.playlistPlays?.[playlistId] : undefined;
    if (playlist && playlistId) {
      playlist.plays = Math.max(0, playlist.plays - 1);
      if (playlist.plays <= 0) delete month.playlistPlays?.[playlistId];
    }
    if (month.plays <= 0) delete state.months[monthKey];
  }
  state.seenEntryIds = state.seenEntryIds.filter((id) => id !== entry.id);
}

function stateFromHistory(entries: ListeningEntry[]): ArchiveState {
  const state = emptyState();
  const seenIds = new Set<string>();
  for (const entry of [...entries].sort((a, b) => a.playedAt - b.playedAt)) addEntryToState(state, entry, seenIds);
  return sortAndTrim(state);
}

function readState(seedEntries: ListeningEntry[] = []): ArchiveState {
  if (typeof window === "undefined") return emptyState();
  const scope = scopeId();
  const key = storageKey(scope);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return stateFromHistory(seedEntries);
  }
  const cached = snapshots.get(scope);
  if (cached?.raw === raw) return cached.state;

  let state = emptyState();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ArchiveState>;
      if (parsed.version === 1 && parsed.days && typeof parsed.days === "object" && parsed.months && typeof parsed.months === "object") {
        state = {
          version: 1,
          days: Object.fromEntries(Object.entries(parsed.days).filter(([date, count]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof count === "number" && Number.isFinite(count) && count > 0)),
          months: Object.fromEntries(Object.entries(parsed.months).flatMap(([month, data]) => {
            if (!/^\d{4}-\d{2}$/.test(month)) return [];
            const normalized = normalizeMonth(data);
            return normalized ? [[month, normalized]] : [];
          })),
          seenEntryIds: Array.isArray(parsed.seenEntryIds) ? parsed.seenEntryIds.filter((id): id is string => typeof id === "string").slice(-MAX_SEEN_ENTRY_IDS) : [],
        };
      } else {
        state = stateFromHistory(seedEntries);
      }
    } catch {
      state = stateFromHistory(seedEntries);
    }
  } else {
    state = stateFromHistory(seedEntries);
  }
  state = sortAndTrim(state);
  const serialized = JSON.stringify(state);
  try {
    localStorage.setItem(key, serialized);
    raw = serialized;
  } catch {
    raw = null;
  }
  snapshots.set(scope, { raw, state });
  return state;
}

function persist(state: ArchiveState): void {
  const scope = scopeId();
  archiveViewSnapshots.delete(state);
  const raw = JSON.stringify(sortAndTrim(state));
  try {
    localStorage.setItem(storageKey(scope), raw);
    snapshots.set(scope, { raw, state });
  } catch {
    snapshots.set(scope, { raw: null, state });
  }
}

function installStorageListener() {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) {
      try {
        snapshots.delete(decodeURIComponent(event.key.slice(STORAGE_PREFIX.length)));
      } catch {
        // Ignore malformed keys from other tabs.
      }
      emit();
    }
  });
}

export function getListeningArchive(entries: ListeningEntry[] = []): ListeningArchiveSnapshot {
  const state = readState(entries);
  const cached = archiveViewSnapshots.get(state);
  if (cached) return cached;
  const days = Object.entries(state.days)
    .map(([date, plays]) => ({ date, plays }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const months = Object.entries(state.months)
    .map(([month, value]) => ({
      month,
      plays: value.plays,
      tracks: Object.values(value.tracks).sort((a, b) => b.plays - a.plays || a.track.title.localeCompare(b.track.title, "es-CO")),
      trackListComplete: value.trackListComplete ?? Object.keys(value.tracks).length < LEGACY_TRACK_LIMIT,
      sourcePlays: value.sourcePlays ?? sourceCountsFromTracks(value.tracks),
      sourceStatsComplete: value.sourceStatsComplete ?? value.trackListComplete ?? true,
      playlistPlays: Object.values(value.playlistPlays ?? {}).sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name, "es-CO")),
      playlistStatsComplete: value.playlistStatsComplete ?? false,
    }))
    .sort((a, b) => b.month.localeCompare(a.month));
  const snapshot = { days, months };
  archiveViewSnapshots.set(state, snapshot);
  return snapshot;
}

export function useListeningArchive(entries: ListeningEntry[]): ListeningArchiveSnapshot {
  useSyncExternalStore(subscribe, () => revision, () => 0);
  return getListeningArchive(entries);
}

export function ensureListeningArchive(entries: ListeningEntry[]): void {
  readState(entries);
}

export function recordListeningArchiveEntries(entries: ListeningEntry[], existingEntries: ListeningEntry[] = []): void {
  if (entries.length === 0) return;
  const state = readState(existingEntries);
  const seenIds = new Set(state.seenEntryIds);
  let changed = false;
  for (const entry of entries) {
    if (seenIds.has(entry.id)) continue;
    addEntryToState(state, entry, seenIds);
    changed = true;
  }
  if (!changed) return;
  persist(state);
  emit();
  announceMusicDataChanged();
}

export function recordListeningArchiveEntry(entry: ListeningEntry, existingEntries: ListeningEntry[] = []): void {
  recordListeningArchiveEntries([entry], existingEntries);
}

export function removeListeningArchiveEntry(entry: ListeningEntry, existingEntries: ListeningEntry[] = []): void {
  const state = readState(existingEntries);
  if (!state.seenEntryIds.includes(entry.id)) return;
  removeEntryFromState(state, entry);
  persist(state);
  emit();
  announceMusicDataChanged();
}

export function clearListeningArchive(): void {
  const scope = scopeId();
  try {
    localStorage.removeItem(storageKey(scope));
  } catch {
    return;
  }
  const state = emptyState();
  snapshots.set(scope, { raw: null, state });
  emit();
  announceMusicDataChanged();
}

export function mergeListeningArchiveSnapshot(incoming: unknown): void {
  if (!incoming || typeof incoming !== "object") return;
  const value = incoming as Partial<ArchiveState>;
  if (value.version !== 1 || !value.days || typeof value.days !== "object" || !value.months || typeof value.months !== "object") return;
  const state = readState();
  const incomingDays = value.days as Record<string, unknown>;
  for (const [day, plays] of Object.entries(incomingDays)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && typeof plays === "number" && Number.isFinite(plays) && plays > 0) {
      state.days[day] = Math.max(state.days[day] ?? 0, plays);
    }
  }
  const incomingMonths = value.months as Record<string, unknown>;
  for (const [monthKey, rawMonth] of Object.entries(incomingMonths)) {
    if (!/^\d{4}-\d{2}$/.test(monthKey) || !rawMonth || typeof rawMonth !== "object") continue;
    const remote = normalizeMonth(rawMonth);
    if (!remote) continue;
    const existing = state.months[monthKey];
    if (!existing) {
      state.months[monthKey] = {
        ...remote,
        tracks: { ...remote.tracks },
        sourcePlays: { ...(remote.sourcePlays ?? sourceCountsFromTracks(remote.tracks)) },
        playlistPlays: { ...(remote.playlistPlays ?? {}) },
      };
      continue;
    }
    const current = existing;
    current.plays = Math.max(current.plays, remote.plays);
    const currentTracksComplete = current.trackListComplete ?? Object.keys(current.tracks).length < LEGACY_TRACK_LIMIT;
    current.trackListComplete = currentTracksComplete && remote.trackListComplete !== false;
    const currentSourcePlays = current.sourcePlays ?? sourceCountsFromTracks(current.tracks);
    const remoteSourcePlays = remote.sourcePlays ?? sourceCountsFromTracks(remote.tracks);
    const currentSourceComplete = current.sourceStatsComplete === true;
    const remoteSourceComplete = remote.sourceStatsComplete === true;
    current.sourcePlays = remoteSourceComplete && !currentSourceComplete
      ? { ...remoteSourcePlays }
      : {
          spotify: Math.max(currentSourcePlays.spotify, remoteSourcePlays.spotify),
          youtube: Math.max(currentSourcePlays.youtube, remoteSourcePlays.youtube),
        };
    current.sourceStatsComplete = currentSourceComplete || remoteSourceComplete;
    current.playlistPlays ??= {};
    current.playlistStatsComplete = current.playlistStatsComplete === true && remote.playlistStatsComplete === true;
    for (const [playlistId, item] of Object.entries(remote.playlistPlays ?? {})) {
      const old = current.playlistPlays[playlistId];
      if (!old || item.plays > old.plays) {
        current.playlistPlays[playlistId] = item;
      } else if (!old.name && item.name) {
        old.name = item.name;
        old.image = item.image;
      }
    }
    for (const [key, item] of Object.entries(remote.tracks)) {
      if (!item || typeof item !== "object" || typeof item.plays !== "number" || !item.track?.key) continue;
      const old = current.tracks[key];
      if (!old || item.plays > old.plays) current.tracks[key] = item;
    }
    state.months[monthKey] = current;
  }
  state.seenEntryIds = Array.from(new Set([...state.seenEntryIds, ...(Array.isArray(value.seenEntryIds) ? value.seenEntryIds.filter((id): id is string => typeof id === "string") : [])])).slice(-MAX_SEEN_ENTRY_IDS);
  persist(state);
  emit();
  announceMusicDataChanged();
}

export function exportListeningArchiveSnapshot(entries: ListeningEntry[] = []): ArchiveState {
  return readState(entries);
}

subscribeClientSession(emit);
