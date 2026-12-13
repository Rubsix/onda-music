"use client";

import { useSyncExternalStore } from "react";
import { getClientSession, subscribeClientSession } from "@/lib/session-client";
import type { SpArtist, Track } from "@/lib/types";
import { recordListeningTrack, type ListeningEntry } from "@/lib/listening-history";
import { getListeningPlaylistContext } from "@/lib/listening-playlists";

const LEGACY_STORAGE_KEY = "onda.taste_profile_v1";
const STORAGE_PREFIX = "onda.taste_profile_v2:";

export interface ArtistAffinity {
  name: string;
  id: string | null;
  image: string | null;
  score: number;
  source: "spotify" | "both" | "onda";
  lastUpdated: number;
  /** Primera escucha registrada por ONDA; los artistas semilla de Spotify no cuentan como descubrimientos. */
  firstListenedAt?: number;
  /** Distingue una señal neutral de un perfil vacío creado al migrar el historial. */
  hasTasteSignal?: boolean;
}

export interface TasteArtistDiscovery {
  name: string;
  id: string | null;
  image: string | null;
  firstListenedAt: number;
}

export interface TasteRecommendationSignal {
  name: string;
  score: number;
}

export type RecommendationFeedback = "more" | "less";

interface TasteStore {
  artists: Record<string, ArtistAffinity>;
  favoriteTracks: Track[];
  preferredMoods: Record<string, number>;
  recommendationFeedback: Record<string, RecommendationFeedback>;
}

interface TasteSnapshot {
  topArtists: ArtistAffinity[];
  favoriteTracks: Track[];
  moods: { name: string; count: number }[];
  discoveries: TasteArtistDiscovery[];
}

function emptyStore(): TasteStore {
  return { artists: {}, favoriteTracks: [], preferredMoods: {}, recommendationFeedback: {} };
}

let store: TasteStore = emptyStore();
let activeScope: string | null = null;
let hydrated = false;
let version = 0;
const stores = new Map<string, TasteStore>();
const listeners = new Set<() => void>();
let snapshotCache: { scope: string; version: number; value: TasteSnapshot } | null = null;

function emit() {
  version++;
  snapshotCache = null;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Identidad local estable: perfiles Spotify separados; sesiones invitadas por nombre/modo. */
export function getTasteScopeId(): string {
  const session = getClientSession();
  if (session?.userId) return `user:${session.userId}`;
  if (session?.userName) return `${session.mode}:${session.userName.trim().toLowerCase()}`;
  return session?.mode ?? "anonymous";
}

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(scope)}`;
}

function activateScope(scope: string) {
  if (hydrated && activeScope === scope) return;
  activeScope = scope;
  hydrated = true;

  const inMemory = stores.get(scope);
  if (inMemory) {
    store = inMemory;
    return;
  }

  let next = emptyStore();
  if (typeof window !== "undefined") {
    try {
      let raw = localStorage.getItem(storageKey(scope));
      if (!raw) {
        // Migración única del perfil antiguo (no tenía identidad asociada) a la
        // primera sesión activa. Desde aquí los cambios quedan separados por cuenta.
        raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (raw) {
          localStorage.setItem(storageKey(scope), raw);
          localStorage.removeItem(LEGACY_STORAGE_KEY);
        }
      }
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<TasteStore>;
        if (parsed && typeof parsed === "object") {
          const recommendationFeedback: Record<string, RecommendationFeedback> = {};
          if (parsed.recommendationFeedback && typeof parsed.recommendationFeedback === "object") {
            for (const [key, value] of Object.entries(parsed.recommendationFeedback)) {
              if (key && (value === "more" || value === "less")) recommendationFeedback[key] = value;
            }
          }
          const feedbackKeys = Object.keys(recommendationFeedback);
          for (const key of feedbackKeys.slice(0, Math.max(0, feedbackKeys.length - 500))) {
            delete recommendationFeedback[key];
          }
          next = {
            artists: parsed.artists ?? {},
            favoriteTracks: Array.isArray(parsed.favoriteTracks) ? parsed.favoriteTracks.slice(0, 40) : [],
            preferredMoods: parsed.preferredMoods ?? {},
            recommendationFeedback,
          };
        }
      }
    } catch {
      /* ignore corrupt or unavailable localStorage */
    }
  }

  store = next;
  stores.set(scope, store);
}

// Cuando se cambia de cuenta, activa el perfil local correspondiente y refresca
// las vistas suscritas sin mezclar gustos entre usuarios del mismo navegador.
subscribeClientSession(() => {
  activateScope(getTasteScopeId());
  emit();
});

function normKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

function hydrate() {
  activateScope(getTasteScopeId());
}

function persist() {
  if (typeof window === "undefined") return;
  const scope = activeScope ?? getTasteScopeId();
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(store));
    stores.set(scope, store);
  } catch {
    /* ignore */
  }
}

function bumpArtist(
  name: string,
  delta: number,
  opts?: { id?: string | null; image?: string | null; fromSpotify?: boolean; firstListenedAt?: number },
) {
  const clean = (name ?? "").trim();
  if (!clean || clean.toLowerCase() === "spotify" || clean.toLowerCase() === "youtube music") return;
  const key = normKey(clean);
  if (!key) return;

  const existing = store.artists[key];
  const fromSp = Boolean(opts?.fromSpotify);

  if (existing) {
    existing.hasTasteSignal = true;
    existing.score = Math.max(0, existing.score + delta);
    if (opts?.id && !existing.id) existing.id = opts.id;
    if (opts?.image && !existing.image) existing.image = opts.image;
    if (fromSp && existing.source === "onda") existing.source = "both";
    if (!fromSp && existing.source === "spotify") existing.source = "both";
    if (opts?.firstListenedAt !== undefined) {
      existing.firstListenedAt = Math.min(existing.firstListenedAt ?? opts.firstListenedAt, opts.firstListenedAt);
    }
    existing.lastUpdated = Date.now();
  } else if (delta > 0) {
    store.artists[key] = {
      name: clean,
      id: opts?.id ?? null,
      image: opts?.image ?? null,
      score: delta,
      source: fromSp ? "spotify" : "onda",
      lastUpdated: Date.now(),
      hasTasteSignal: true,
      ...(opts?.firstListenedAt !== undefined ? { firstListenedAt: opts.firstListenedAt } : {}),
    };
  }
}

/** Backfills first-listen dates from the recent local history after an app upgrade. */
export function seedTasteDiscoveriesFromHistory(entries: ListeningEntry[]): void {
  hydrate();
  const earliest = new Map<string, { artist: { id: string | null; name: string }; playedAt: number }>();

  for (const entry of entries) {
    if (!Number.isFinite(entry.playedAt)) continue;
    for (const artist of entry.track.artists ?? []) {
      const cleanName = artist.name?.trim();
      const key = cleanName ? normKey(cleanName) : "";
      if (!key) continue;
      const current = earliest.get(key);
      if (!current || entry.playedAt < current.playedAt) {
        earliest.set(key, { artist: { id: artist.id ?? null, name: cleanName }, playedAt: entry.playedAt });
      }
    }
  }

  let changed = false;
  for (const [key, value] of earliest) {
    const current = store.artists[key];
    if (!current) {
      store.artists[key] = {
        name: value.artist.name,
        id: value.artist.id,
        image: null,
        score: 0,
        source: "onda",
        lastUpdated: value.playedAt,
        firstListenedAt: value.playedAt,
        hasTasteSignal: false,
      };
      changed = true;
    } else if (current.firstListenedAt === undefined || value.playedAt < current.firstListenedAt) {
      current.firstListenedAt = value.playedAt;
      if (!current.id && value.artist.id) current.id = value.artist.id;
      changed = true;
    }
  }

  if (changed) {
    persist();
    emit();
  }
}

function addTrackSample(track: Track) {
  if (!track?.title) return;
  const idx = store.favoriteTracks.findIndex((t) => t.key === track.key);
  if (idx >= 0) {
    // Mover al inicio
    const [item] = store.favoriteTracks.splice(idx, 1);
    store.favoriteTracks.unshift(item);
  } else {
    store.favoriteTracks.unshift(track);
    if (store.favoriteTracks.length > 35) {
      store.favoriteTracks.length = 35;
    }
  }
}

/**
 * Siembra el algoritmo con los gustos reales que vienen de la cuenta de Spotify
 * del usuario (Top Artistas, Top Canciones, Me gusta e Historial).
 */
export function seedFromSpotifyTaste(params: {
  topArtists?: SpArtist[];
  topTracks?: Track[];
  likedTracks?: Track[];
  recentTracks?: Track[];
}) {
  hydrate();
  let changed = false;

  for (const [idx, a] of (params.topArtists ?? []).entries()) {
    const k = normKey(a.name);
    if (!store.artists[k]) {
      bumpArtist(a.name, Math.max(4, 12 - Math.floor(idx / 2)), {
        id: a.id,
        image: a.images?.[0]?.url ?? null,
        fromSpotify: true,
      });
      changed = true;
    }
  }

  for (const t of [
    ...(params.likedTracks ?? []).slice(0, 15),
    ...(params.topTracks ?? []).slice(0, 15),
    ...(params.recentTracks ?? []).slice(0, 10),
  ]) {
    for (const a of t.artists ?? []) {
      const k = normKey(a.name);
      if (!store.artists[k]) {
        bumpArtist(a.name, 5, { id: a.id, image: t.image, fromSpotify: true });
        changed = true;
      }
    }
    if (store.favoriteTracks.length < 25 && !store.favoriteTracks.some((x) => x.key === t.key)) {
      store.favoriteTracks.push(t);
      changed = true;
    }
  }

  if (changed) {
    persist();
    emit();
  }
}

/** Registra que el usuario puso o escuchó una canción (+3 pts de afinidad). */
export function recordTrackPlay(track: Track, contextId?: string | null) {
  recordListeningTrack(track, Date.now(), getListeningPlaylistContext(contextId));
  hydrate();
  const listenedAt = Date.now();
  for (const a of track.artists ?? []) {
    bumpArtist(a.name, 3, { id: a.id, image: track.image, firstListenedAt: listenedAt });
  }
  addTrackSample(track);
  persist();
  emit();
}

/** Registra que el usuario escuchó una canción hasta el final (+4 pts adicionales). */
export function recordTrackCompleted(track: Track) {
  hydrate();
  const listenedAt = Date.now();
  for (const a of track.artists ?? []) {
    bumpArtist(a.name, 4, { id: a.id, image: track.image, firstListenedAt: listenedAt });
  }
  addTrackSample(track);
  persist();
  emit();
}

/** Registra un salto rápido (<10s) para restar peso si fue una recomendación que no convenció. */
export function recordEarlySkip(track: Track) {
  hydrate();
  for (const a of track.artists ?? []) {
    bumpArtist(a.name, -1.5, { id: a.id });
  }
  persist();
  emit();
}

/** Registra un «Me gusta» (+7 pts) o quitar «Me gusta» (-3 pts). */
export function recordTrackLike(track: Track, liked: boolean) {
  hydrate();
  for (const a of track.artists ?? []) {
    bumpArtist(a.name, liked ? 7 : -3, { id: a.id, image: track.image });
  }
  if (liked) addTrackSample(track);
  persist();
  emit();
}

const RECOMMENDATION_FEEDBACK_WEIGHT: Record<RecommendationFeedback, number> = { more: 6, less: -8 };

/** Guarda una sola reacción por pista y ajusta su afinidad de artistas local. */
export function recordRecommendationFeedback(
  track: Track,
  feedback: RecommendationFeedback,
): RecommendationFeedback | null {
  hydrate();
  if (!track.key) return null;

  const previous = store.recommendationFeedback[track.key] ?? null;
  const next = previous === feedback ? null : feedback;
  const delta = (next ? RECOMMENDATION_FEEDBACK_WEIGHT[next] : 0)
    - (previous ? RECOMMENDATION_FEEDBACK_WEIGHT[previous] : 0);

  if (delta !== 0) {
    for (const artist of track.artists ?? []) {
      bumpArtist(artist.name, delta, { id: artist.id, image: track.image });
    }
  }
  delete store.recommendationFeedback[track.key];
  if (next) store.recommendationFeedback[track.key] = next;

  const keys = Object.keys(store.recommendationFeedback);
  for (const key of keys.slice(0, Math.max(0, keys.length - 500))) {
    delete store.recommendationFeedback[key];
  }
  persist();
  emit();
  return next;
}

export function getRecommendationFeedback(track: Track): RecommendationFeedback | null {
  hydrate();
  return track.key ? store.recommendationFeedback[track.key] ?? null : null;
}

/** Registra una petición explícita hecha a DJ Livi (+6 pts a los artistas o géneros pedidos). */
export function recordDjPreference(artists: string[], moodOrGenre?: string) {
  hydrate();
  for (const name of artists) {
    bumpArtist(name, 6);
  }
  if (moodOrGenre) {
    store.preferredMoods[moodOrGenre] = (store.preferredMoods[moodOrGenre] ?? 0) + 1;
  }
  persist();
  emit();
}

/** Devuelve el ranking actual de artistas y pistas favoritas del usuario. */
export function getTasteSnapshot(): TasteSnapshot {
  hydrate();
  const scope = activeScope ?? getTasteScopeId();
  if (snapshotCache?.scope === scope && snapshotCache.version === version) return snapshotCache.value;

  const topArtists = Object.values(store.artists)
    .filter((a) => a.score > 0)
    .sort((a, b) => b.score - a.score || b.lastUpdated - a.lastUpdated)
    .slice(0, 16);
  const moods = Object.entries(store.preferredMoods)
    .map(([name, count]) => ({ name, count }))
    .filter((m) => m.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
  const discoveries = Object.values(store.artists)
    .filter((artist): artist is ArtistAffinity & { firstListenedAt: number } =>
      typeof artist.firstListenedAt === "number" && Number.isFinite(artist.firstListenedAt),
    )
    .map(({ name, id, image, firstListenedAt }) => ({ name, id, image, firstListenedAt }))
    .sort((a, b) => b.firstListenedAt - a.firstListenedAt);
  const snapshot = {
    topArtists,
    favoriteTracks: store.favoriteTracks.slice(0, 25),
    moods,
    discoveries,
  };
  snapshotCache = { scope, version, value: snapshot };
  return snapshot;
}

export function useTasteProfile() {
  hydrate();
  useSyncExternalStore(subscribe, () => version, () => 0);
  return getTasteSnapshot();
}

/** Includes neutral/negative artists too, so recommendations can learn from quick skips. */
export function getTasteRecommendationSignals(): TasteRecommendationSignal[] {
  hydrate();
  return Object.values(store.artists)
    .filter((artist) => artist.hasTasteSignal === true || (artist.hasTasteSignal === undefined && artist.score !== 0))
    .map(({ name, score }) => ({ name, score }))
    .sort((a, b) => b.score - a.score);
}
