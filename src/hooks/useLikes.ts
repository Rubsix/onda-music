"use client";

import { songIdentity } from "@/lib/radio-sources";
import { useEffect, useSyncExternalStore } from "react";
import useSWR from "swr";
import { sp } from "@/lib/api";
import { recordTrackLike, seedFromSpotifyTaste } from "@/lib/taste-profile";
import { sortLikedEntries, stripPlaybackTags } from "@/lib/liked-tracks";
import type { Track } from "@/lib/types";

const STORAGE_KEY = "onda.liked_tracks_v1";

/* Estado compartido en memoria + localStorage (como LikedSongPref.kt en Spotui). */
const overrides = new Map<string, boolean>();
const localTracks = new Map<string, { added_at: string; track: Track }>();
let hydrated = false;

const listeners = new Set<() => void>();
let version = 0;

function hydrateLocal() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const arr = JSON.parse(raw) as { uri: string; added_at: string; track: Track }[];
    for (const item of arr) {
      if (item?.uri && item?.track) {
        overrides.set(item.uri, true);
        localTracks.set(item.uri, { added_at: item.added_at, track: item.track });
      }
    }
  } catch {
    /* ignore */
  }
}

function persistLocal() {
  if (typeof window === "undefined") return;
  try {
    const arr = Array.from(localTracks.entries()).map(([uri, v]) => ({
      uri,
      added_at: v.added_at,
      track: v.track,
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
  } catch {
    /* ignore */
  }
}

export function getLocalLikedEntries(): { added_at: string; track: Track }[] {
  hydrateLocal();
  return sortLikedEntries(
    Array.from(localTracks.values()).map((entry) => ({ ...entry, track: stripPlaybackTags(entry.track) })),
  );
}

/**
 * ¿Esta canción fue des-marcada localmente? Permite ocultar al instante un
 * unlike aunque la copia del servidor aún la incluya (sin re-descargar
 * miles de canciones para refrescar).
 */
export function isHiddenByUnlike(t: Track): boolean {
  hydrateLocal();
  const uri = t.uri;
  if (!uri) return false;
  return overrides.get(uri) === false;
}

export function seedServerLikedTracks(tracks: { added_at: string; track: Track }[]) {
  hydrateLocal();
  let changed = false;
  for (const item of tracks) {
    const uri = item.track.uri;
    if (uri && !overrides.has(uri)) {
      overrides.set(uri, true);
      changed = true;
    }
  }
  if (tracks.length > 0) {
    seedFromSpotifyTaste({ likedTracks: tracks.map((t) => t.track) });
  }
  if (changed) emit();
}

function emit() {
  version++;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Suscripción reactiva a los cambios locales de likes (para vistas). */
export function subscribeLocalLikes(l: () => void) {
  return subscribe(l);
}
export function getLocalLikesVersion() {
  return version;
}

export function canLike(t: Track | null | undefined): t is Track {
  return Boolean(t?.uri?.startsWith("spotify:track:"));
}

async function containsFetcher(key: string): Promise<Record<string, boolean>> {
  const uris = key.slice("likes:".length).split(",").filter(Boolean);
  const out: Record<string, boolean> = {};
  const chunks: string[][] = [];
  for (let i = 0; i < uris.length; i += 40) {
    chunks.push(uris.slice(i, i + 40));
  }
  // En paralelo: 400 canciones pasan de 10 rondas secuenciales a 1.
  const results = await Promise.all(
    chunks.map((chunk) =>
      sp<boolean[]>(`me/library/contains?uris=${encodeURIComponent(chunk.join(","))}`).catch(
        () => [] as boolean[],
      ),
    ),
  );
  results.forEach((flags, ci) => {
    chunks[ci].forEach((u, j) => (out[u] = Boolean(flags[j])));
  });
  return out;
}

/**
 * Quita lo que ya está en Tus me gusta: por URI (local y consultando a Spotify)
 * y por canción (misma canción en otra versión, single vs. álbum, «Live»…).
 * Si Spotify no responde, se conservan las que no se pudieron comprobar.
 */
export async function filterOutLiked(tracks: Track[], check: (uris: string[]) => Promise<Record<string, boolean>> = (uris) => containsFetcher(`likes:${uris.join(",")}`)): Promise<Track[]> {
  hydrateLocal();
  const likedSongs = new Set(Array.from(localTracks.values()).map((entry) => songIdentity(entry.track)));
  const locallyKnown = (t: Track) => {
    if (t.uri && (overrides.get(t.uri) === true || localTracks.has(t.uri))) return true;
    return likedSongs.has(songIdentity(t));
  };
  const remaining = tracks.filter((t) => !locallyKnown(t));
  const uris = Array.from(new Set(remaining.filter(canLike).map((t) => t.uri as string)));
  if (uris.length === 0) return remaining;
  let remote: Record<string, boolean> = {};
  try { remote = await check(uris); } catch { /* sin conexión: no se puede comprobar */ }
  return remaining.filter((t) => !(t.uri && remote[t.uri]));
}

/**
 * Marca o desmarca muchas canciones de una vez (modo Seleccionar de «Tus me
 * gusta»). La lista cambia al instante; Spotify recibe los cambios en bloques
 * de 40. `addedAtOf` conserva la fecha original al deshacer un «quitar».
 */
export async function setTracksLiked(
  tracks: Track[],
  liked: boolean,
  addedAtOf?: (track: Track) => string | null | undefined,
): Promise<number> {
  hydrateLocal();
  const targets = tracks.filter(canLike);
  if (targets.length === 0) return 0;
  const now = new Date().toISOString();
  for (const t of targets) {
    const uri = t.uri!;
    overrides.set(uri, liked);
    if (liked) localTracks.set(uri, { added_at: addedAtOf?.(t) || now, track: stripPlaybackTags(t) });
    else localTracks.delete(uri);
    recordTrackLike(t, liked);
  }
  persistLocal();
  emit();
  const uris = Array.from(new Set(targets.map((t) => t.uri as string)));
  for (let i = 0; i < uris.length; i += 40) {
    try {
      await sp(`me/library?uris=${encodeURIComponent(uris.slice(i, i + 40).join(","))}`, {
        method: liked ? "PUT" : "DELETE",
      });
    } catch {
      /* el cambio local ya se aplicó, igual que con un solo corazón */
    }
  }
  return targets.length;
}

/** Estado de "me gusta" sincronizado con localStorage + Spotify (igual que Spotui). */
export function useLikes(tracks: (Track | null | undefined)[]) {
  useEffect(() => {
    hydrateLocal();
  }, []);
  useSyncExternalStore(subscribe, () => version, () => 0);

  const uris = Array.from(
    new Set(tracks.filter(canLike).map((t) => t.uri as string)),
  ).slice(0, 400);
  const { data } = useSWR<Record<string, boolean>>(
    uris.length ? `likes:${uris.join(",")}` : null,
    containsFetcher,
    { keepPreviousData: true, dedupingInterval: 60_000 },
  );

  const likedOf = (t: Track): boolean => {
    if (!canLike(t)) return false;
    hydrateLocal();
    const o = overrides.get(t.uri!);
    return o ?? Boolean(data?.[t.uri!]);
  };

  const toggle = async (t: Track) => {
    if (!canLike(t)) return;
    hydrateLocal();
    const uri = t.uri!;
    const now = likedOf(t);
    const next = !now;
    overrides.set(uri, next);
    if (next) {
      localTracks.set(uri, { added_at: new Date().toISOString(), track: stripPlaybackTags(t) });
    } else {
      localTracks.delete(uri);
    }
    recordTrackLike(t, next);
    persistLocal();
    emit();

    /* Sin revalidación masiva: la vista combina las entradas locales (instantáneas)
       con la copia del servidor, y los unlikes se ocultan por override. Re-descargar
       "liked-all" aquí costaba decenas de peticiones por cada corazón. */
    const q = `uris=${encodeURIComponent(uri)}`;
    try {
      await sp(`me/library?${q}`, { method: next ? "PUT" : "DELETE" });
    } catch {
      /* el guardado local ya tuvo éxito, igual que SpotifySync.kt en Spotui */
    }
  };

  // Marca el estado de "me gusta" sin llamar al servidor: el shell nativo lo
  // usa para reflejar en la interfaz el estado actual del reproductor nativo.
  const setLiked = (t: Track, liked: boolean): void => {
    if (!canLike(t)) return;
    hydrateLocal();
    if (likedOf(t) === liked) return;
    overrides.set(t.uri!, liked);
    if (liked) localTracks.set(t.uri!, { added_at: new Date().toISOString(), track: stripPlaybackTags(t) });
    else localTracks.delete(t.uri!);
    persistLocal();
    emit();
  };

  return { likedOf, toggle, setLiked };
}
