"use client";

import { useEffect, useSyncExternalStore } from "react";
import useSWR, { useSWRConfig } from "swr";
import { sessionHeaders, sp } from "@/lib/api";
import { getClientSession } from "@/lib/session-client";
import {
  createPlaylistAutoRefresh,
  isPlaylistRefreshDue,
  nextRefreshRetryAt,
  type PlaylistAutoRefresh,
} from "@/lib/playlist-refresh";
import { toTrack, type SpTrack, type Track } from "@/lib/types";
import { apiFetch } from "@/lib/backend";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { stripPlaybackTags } from "@/lib/liked-tracks";
import { announceMusicDataChanged } from "@/lib/music-data-events";
import type { MusicSyncLocalPlaylists, MusicSyncPlaylist } from "@/lib/music-sync-contract";

const STORAGE_KEY = "onda.custom_playlists_v1";
const TRASH_KEY = "onda.playlist_trash_v1";
const DELETED_KEY = "onda.custom_playlists_deleted_v1";
const TRASH_TTL_MS = 30 * 24 * 3600 * 1000;
const TRASH_CAP = 30;
const TRASH_TRACK_CAP = 300;
const COLLABORATOR_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const collaborativeInviteLinks = new Map<string, { url: string; expiresAt: number }>();

export interface CustomPlaylist {
  id: string;
  /** ID de la playlist equivalente creada en Spotify. */
  spotifyId?: string;
  /** Estado explícito para no ocultar fallos de sincronización. */
  spotifySync?: "pending" | "synced" | "local-only" | "error";
  spotifySyncError?: string;
  /** Playlist remota de Spotify habilitada para edición por otras personas. */
  collaborative?: boolean;
  /** Playlists administradas por ONDA (no editables ni sincronizables). */
  managed?: ManagedPlaylistKind;
  /** Perfil local propietario; se usa para separar listas entre cuentas del navegador. */
  ownerUserId?: string;
  /** Día local en que se generó por última vez una selección diaria. */
  refreshedOn?: string;
  /** Regla local para repetir y renovar una selección creada por DJ Livi. */
  autoRefresh?: PlaylistAutoRefresh;
  name: string;
  description: string;
  image: string | null;
  tracks: Track[];
  createdAt: string;
  /** Último cambio de contenido (nombre, portada, canciones): decide en la sincronización. */
  updatedAt?: number;
}

let playlistsMap = new Map<string, CustomPlaylist>();
let hydrated = false;
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/* ---------------------- sincronización en la nube ---------------------- */

/** Forma sincronizable de cada playlist; si cambia, la playlist se marca con fecha nueva. */
const syncSnapshot = new Map<string, string>();
let deletedPlaylists: { id: string; at: number }[] = [];

function syncable(pl: CustomPlaylist): boolean {
  // Las selecciones diarias se generan en cada dispositivo.
  return !pl.managed;
}

function syncShape(pl: CustomPlaylist): string {
  return JSON.stringify([pl.name, pl.description, pl.image, pl.tracks.map((t) => t.key), pl.spotifyId ?? null, pl.collaborative ?? false]);
}

function persistDeleted() {
  try { localStorage.setItem(DELETED_KEY, JSON.stringify(deletedPlaylists.slice(-1_000))); } catch { /* almacenamiento lleno */ }
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = JSON.parse(localStorage.getItem(DELETED_KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) deletedPlaylists = raw.filter((d) => d && typeof d.id === "string" && typeof d.at === "number");
  } catch { /* sin tombstones */ }
  hydratePlaylists();
  for (const pl of playlistsMap.values()) {
    if (!syncable(pl)) continue;
    // Playlists anteriores a la sincronización: su fecha es la de creación.
    if (typeof pl.updatedAt !== "number") pl.updatedAt = Date.parse(pl.createdAt) || 1;
    syncSnapshot.set(pl.id, syncShape(pl));
  }
}

function hydratePlaylists() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const list = JSON.parse(raw) as CustomPlaylist[];
    for (const pl of list) {
      if (pl?.id && pl?.name) {
        // Igual que en Mis Me gusta: las etiquetas de reproducción (bloques
        // temáticos, insignias de recomendación) no son parte de la playlist
        // guardada; limpiarlas aquí repara también los datos ya contaminados.
        // La insignia «Descubrimiento diario» sí es parte de esa lista gestionada.
        const tracks = pl.managed ? (pl.tracks ?? []) : (pl.tracks ?? []).map(stripPlaybackTags);
        playlistsMap.set(pl.id, { ...pl, tracks });
      }
    }
  } catch {
    /* ignore */
  }
}

function persist() {
  if (typeof window === "undefined") return;
  // Fecha nueva para lo que cambió y tombstone para lo que se borró.
  const now = Date.now();
  let changed = false;
  for (const pl of playlistsMap.values()) {
    if (!syncable(pl)) continue;
    const shape = syncShape(pl);
    if (syncSnapshot.get(pl.id) === shape) continue;
    pl.updatedAt = now;
    syncSnapshot.set(pl.id, shape);
    changed = true;
  }
  for (const id of Array.from(syncSnapshot.keys())) {
    if (playlistsMap.has(id)) continue;
    syncSnapshot.delete(id);
    deletedPlaylists = [...deletedPlaylists.filter((d) => d.id !== id), { id, at: now }];
    persistDeleted();
    changed = true;
  }
  writePlaylists();
  if (changed) announceMusicDataChanged();
}

function writePlaylists() {
  if (typeof window === "undefined") return;
  try {
    const list = Array.from(playlistsMap.values());
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

/** Lo que este dispositivo aporta a la sincronización en la nube. */
export function getLocalPlaylistsSync(): MusicSyncLocalPlaylists {
  hydrate();
  const playlists: MusicSyncPlaylist[] = Array.from(playlistsMap.values()).filter(syncable).map((pl) => ({
    id: pl.id,
    name: pl.name,
    description: pl.description ?? "",
    image: pl.image ?? null,
    tracks: pl.tracks.map(stripPlaybackTags),
    createdAt: pl.createdAt,
    updatedAt: pl.updatedAt ?? 1,
    ...(pl.spotifyId ? { spotifyId: pl.spotifyId } : {}),
    ...(typeof pl.collaborative === "boolean" ? { collaborative: pl.collaborative } : {}),
  }));
  return { playlists, deleted: deletedPlaylists };
}

/** Aplica la copia de la nube: gana la versión más reciente de cada playlist. */
export function applySyncedLocalPlaylists(remote: MusicSyncLocalPlaylists): boolean {
  if (typeof window === "undefined") return false;
  hydrate();
  let changed = false;
  for (const d of remote.deleted) {
    const local = playlistsMap.get(d.id);
    if (local && syncable(local) && (local.updatedAt ?? 0) < d.at) {
      playlistsMap.delete(d.id);
      syncSnapshot.delete(d.id);
      changed = true;
    }
    if (!deletedPlaylists.some((x) => x.id === d.id && x.at >= d.at)) {
      deletedPlaylists = [...deletedPlaylists.filter((x) => x.id !== d.id), d];
    }
  }
  for (const incoming of remote.playlists) {
    const local = playlistsMap.get(incoming.id);
    if (local && (!syncable(local) || (local.updatedAt ?? 0) >= incoming.updatedAt)) continue;
    const next: CustomPlaylist = {
      // Lo que no se sincroniza (estado con Spotify, dueño) se conserva del local.
      ...(local ?? {}),
      id: incoming.id,
      name: incoming.name,
      description: incoming.description,
      image: incoming.image,
      tracks: incoming.tracks.map(stripPlaybackTags),
      createdAt: incoming.createdAt,
      updatedAt: incoming.updatedAt,
      spotifyId: incoming.spotifyId ?? local?.spotifyId,
      collaborative: incoming.collaborative ?? local?.collaborative,
    };
    playlistsMap.set(next.id, next);
    syncSnapshot.set(next.id, syncShape(next));
    changed = true;
  }
  persistDeleted();
  if (!changed) return false;
  writePlaylists();
  emit();
  return true;
}

export function getLocalPlaylists(): CustomPlaylist[] {
  hydrate();
  return Array.from(playlistsMap.values());
}

export function getLocalPlaylistById(id: string): CustomPlaylist | null {
  hydrate();
  return playlistsMap.get(id) ?? null;
}

/** Enlace temporal de invitación de la sesión actual; los grants caducan en 7 días. */
export function getLocalPlaylistInviteLink(id: string): string | null {
  const invite = collaborativeInviteLinks.get(id);
  if (!invite) return null;
  if (invite.expiresAt <= Date.now()) {
    collaborativeInviteLinks.delete(id);
    return null;
  }
  return invite.url;
}

export function dailyDiscoveriesPlaylistId(userId: string): string {
  return `local_pl_daily_discoveries_${encodeURIComponent(userId || "anonymous")}`;
}

export function getDailyDiscoveriesPlaylist(userId: string): CustomPlaylist | null {
  const playlist = getLocalPlaylistById(dailyDiscoveriesPlaylistId(userId));
  return playlist?.managed === "daily-discoveries" && playlist.ownerUserId === userId
    ? playlist
    : null;
}

const REFRESH_CHECK_COOLDOWN_MS = 5 * 60 * 1_000;
let refreshCheckAt = 0;
let refreshCheckPromise: Promise<void> | null = null;

/** Renueva solo playlists del DJ que ya vencieron, cuando ONDA está abierta. */
async function refreshDuePlaylists(): Promise<void> {
  if (typeof window === "undefined") return;
  if (refreshCheckPromise) return refreshCheckPromise;
  const now = Date.now();
  if (now - refreshCheckAt < REFRESH_CHECK_COOLDOWN_MS) return;
  refreshCheckAt = now;

  refreshCheckPromise = (async () => {
    hydrate();
    const due = Array.from(playlistsMap.values()).filter(
      (playlist) =>
        !playlist.managed &&
        Boolean(playlist.autoRefresh) &&
        isPlaylistRefreshDue(playlist.autoRefresh, now),
    );

    for (const snapshot of due) {
      const session = getClientSession();
      if (snapshot.ownerUserId && snapshot.ownerUserId !== session?.userId) continue;
      // La fusión usa el chat, no la cuenta de Spotify: se renueva con cualquier sesión.
      const isFusion = snapshot.autoRefresh?.source === "fusion";
      if (!isFusion && (session?.mode === "profile" || session?.mode === "guest")) {
        const current = playlistsMap.get(snapshot.id);
        if (current?.autoRefresh) {
          current.autoRefresh = {
            ...current.autoRefresh,
            retryAt: nextRefreshRetryAt(),
            lastError: "Conecta tu cuenta completa de Spotify para renovar esta lista.",
          };
          persist();
          emit();
        }
        continue;
      }

      try {
        const refreshSnapshot = snapshot.autoRefresh;
        if (!refreshSnapshot) continue;
        let tracks: Track[];
        if (refreshSnapshot.source === "spotify-top-tracks") {
          const result = await sp<{ items?: SpTrack[] }>(
            `me/top/tracks?limit=${refreshSnapshot.trackLimit}&aggregate=1`,
          );
          tracks = (result.items ?? []).map((track) => toTrack(track)).slice(0, refreshSnapshot.trackLimit);
        } else if (refreshSnapshot.source === "fusion" && refreshSnapshot.friends?.length) {
          const { generateFusionTracks } = await import("@/lib/lab/fusion-playlist");
          tracks = (await generateFusionTracks(refreshSnapshot.friends, refreshSnapshot.trackLimit)).tracks;
        } else if (refreshSnapshot.source === "dj-request" && refreshSnapshot.prompt) {
          const response = await apiFetch("/api/dj", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...sessionHeaders() },
            body: JSON.stringify({ prompt: refreshSnapshot.prompt, userName: session?.userName }),
            signal: AbortSignal.timeout(15_000),
          });
          const data = (await response.json().catch(() => ({}))) as {
            tracks?: Track[];
            error?: string;
            reply?: string;
          };
          if (!response.ok) throw new Error(data.error ?? `DJ Livi respondió HTTP ${response.status}.`);
          tracks = (data.tracks ?? []).slice(0, refreshSnapshot.trackLimit);
        } else {
          throw new Error("No se encontró el criterio de actualización de esta playlist.");
        }
        if (tracks.length === 0) throw new Error("No se encontraron canciones para renovar esta playlist.");

        const current = playlistsMap.get(snapshot.id);
        const refresh = current?.autoRefresh;
        if (!current || !refresh || refresh.intervalDays === null) continue;
        const remoteId = current.spotifyId ?? null;
        const uris = tracks.map((track) => track.uri).filter((uri): uri is string => Boolean(uri));
        if (remoteId && uris.length > 0) {
          await sp(`playlists/${remoteId}/items`, {
            method: "PUT",
            body: JSON.stringify({ uris }),
          });
        }

        current.tracks = tracks;
        current.image = tracks.find((track) => track.image)?.image ?? current.image;
        current.autoRefresh = createPlaylistAutoRefresh(
          refresh.intervalDays,
          tracks.length,
          Date.now(),
          refresh.source,
          refresh.prompt,
          refresh.friends,
        );
        current.spotifySync = remoteId ? "synced" : "local-only";
        current.spotifySyncError = undefined;
        playlistsMap.set(current.id, { ...current });
        persist();
        emit();
      } catch (error) {
        const current = playlistsMap.get(snapshot.id);
        if (!current?.autoRefresh) continue;
        const message = (error as Error).message || "No se pudo renovar la playlist.";
        current.autoRefresh = {
          ...current.autoRefresh,
          retryAt: nextRefreshRetryAt(),
          lastError: message.slice(0, 240),
        };
        if (current.spotifyId) {
          current.spotifySync = "error";
          current.spotifySyncError = message.slice(0, 240);
        }
        playlistsMap.set(current.id, { ...current });
        persist();
        emit();
      }
    }
  })().finally(() => {
    refreshCheckPromise = null;
  });
  return refreshCheckPromise;
}

/** Playlists que arma ONDA sola (no editables ni sincronizables). */
export type ManagedPlaylistKind = "daily-discoveries" | "release-radar" | "weekly-discovery";

const MANAGED_COPY: Record<Exclude<ManagedPlaylistKind, "daily-discoveries">, { name: string; slug: string; size: number; describe: (on: string) => string }> = {
  "release-radar": {
    name: "Radar de novedades",
    slug: "release_radar",
    size: 40,
    describe: (on) => `Lo nuevo de los artistas que sigues y escuchas. Semana del ${on}; se renueva cada lunes al abrir ONDA.`,
  },
  "weekly-discovery": {
    name: "Descubrimiento semanal",
    slug: "weekly_discovery",
    size: 30,
    describe: (on) => `30 canciones nuevas para ti, sin nada de Tus me gusta. Semana del ${on}; se renueva cada lunes.`,
  },
};

export function managedPlaylistId(kind: Exclude<ManagedPlaylistKind, "daily-discoveries">, userId: string): string {
  return `local_pl_${MANAGED_COPY[kind].slug}_${encodeURIComponent(userId || "anonymous")}`;
}

export function getManagedPlaylist(kind: Exclude<ManagedPlaylistKind, "daily-discoveries">, userId: string): CustomPlaylist | null {
  const playlist = getLocalPlaylistById(managedPlaylistId(kind, userId));
  return playlist?.managed === kind && playlist.ownerUserId === userId ? playlist : null;
}

/** Crea o reemplaza una selección semanal (Radar / Descubrimiento) sin escribir en Spotify. */
export function saveManagedPlaylist(
  kind: Exclude<ManagedPlaylistKind, "daily-discoveries">,
  userId: string,
  refreshedOn: string,
  tracks: Track[],
): CustomPlaylist | null {
  hydrate();
  if (tracks.length === 0) return getManagedPlaylist(kind, userId);
  const copy = MANAGED_COPY[kind];
  const id = managedPlaylistId(kind, userId);
  const previous = playlistsMap.get(id);
  const next: CustomPlaylist = {
    id,
    managed: kind,
    ownerUserId: userId,
    refreshedOn,
    spotifySync: "local-only",
    name: copy.name,
    description: copy.describe(refreshedOn),
    image: tracks.find((track) => track.image)?.image ?? null,
    tracks: tracks.slice(0, copy.size),
    createdAt: previous?.createdAt ?? new Date().toISOString(),
  };
  playlistsMap.set(id, next);
  persist();
  emit();
  return next;
}

/** Crea o reemplaza la selección local diaria sin escribir en Spotify. */
export function saveDailyDiscoveriesPlaylist(
  userId: string,
  refreshedOn: string,
  tracks: Track[],
): CustomPlaylist | null {
  hydrate();
  if (tracks.length === 0) return getDailyDiscoveriesPlaylist(userId);

  const id = dailyDiscoveriesPlaylistId(userId);
  const previous = playlistsMap.get(id);
  const next: CustomPlaylist = {
    id,
    managed: "daily-discoveries",
    ownerUserId: userId,
    refreshedOn,
    spotifySync: "local-only",
    name: "Descubrimientos diarios",
    description: `Selección personalizada del ${refreshedOn}. Se renueva al abrir ONDA cada día y solo se guarda en este navegador.`,
    image: tracks.find((track) => track.image)?.image ?? null,
    tracks: tracks.slice(0, 25),
    createdAt: previous?.createdAt ?? new Date().toISOString(),
  };

  playlistsMap.set(id, next);
  persist();
  emit();
  return next;
}

/** Re-inserta una playlist borrada (para "Deshacer" y para la papelera). */
export function restorePlaylist(pl: CustomPlaylist) {
  hydrate();
  playlistsMap.set(pl.id, pl);
  persist();
  emit();
}

/* ------------------------- papelera (30 días) ------------------------- */

export interface TrashedPlaylist {
  id: string;
  name: string;
  description: string;
  image: string | null;
  trackCount: number;
  originalCreatedAt: string;
  deletedAt: string;
  /** Playlist completa, para restaurarla tal cual (incluida spotifyId). */
  local: CustomPlaylist;
}

let trashList: TrashedPlaylist[] = [];
let trashHydrated = false;
let trashVersion = 0;
const trashListeners = new Set<() => void>();

function emitTrash() {
  trashVersion++;
  trashListeners.forEach((l) => l());
}

function subscribeTrash(l: () => void) {
  trashListeners.add(l);
  return () => {
    trashListeners.delete(l);
  };
}

function hydrateTrash() {
  if (trashHydrated || typeof window === "undefined") return;
  trashHydrated = true;
  try {
    const raw = localStorage.getItem(TRASH_KEY);
    if (!raw) return;
    const list = JSON.parse(raw) as TrashedPlaylist[];
    if (Array.isArray(list)) {
      const cutoff = Date.now() - TRASH_TTL_MS;
      // Purge silencioso: lo antiguo se borra definitivamente aquí.
      trashList = list
        .filter((t) => t?.local?.id && t.deletedAt && Date.parse(t.deletedAt) >= cutoff)
        .slice(0, TRASH_CAP);
      if (trashList.length !== list.length) persistTrash();
    }
  } catch {
    /* ignore */
  }
}

function persistTrash() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(TRASH_KEY, JSON.stringify(trashList));
  } catch {
    /* ignore */
  }
}

export function getTrash(): TrashedPlaylist[] {
  hydrateTrash();
  return trashList;
}

/** Mueve una playlist a la papelera (en vez de borrarla para siempre). */
export function trashPlaylist(pl: CustomPlaylist): void {
  hydrateTrash();
  const entry: TrashedPlaylist = {
    id: pl.id,
    name: pl.name,
    description: pl.description,
    image: pl.image,
    trackCount: pl.tracks.length,
    originalCreatedAt: pl.createdAt,
    deletedAt: new Date().toISOString(),
    local: { ...pl, tracks: pl.tracks.slice(0, TRASH_TRACK_CAP) },
  };
  trashList = [entry, ...trashList.filter((t) => t.id !== pl.id)].slice(0, TRASH_CAP);
  persistTrash();
  emitTrash();
}

/**
 * Restaura una playlist de la papelera. Si tenía vínculo de Spotify, la
 * playlist original sigue existiendo en el servidor: volvemos a añadir la
 * playlist a tu librería de Spotify (mejor esfuerzo).
 */
export async function restoreFromTrash(id: string): Promise<boolean> {
  hydrateTrash();
  const t = trashList.find((x) => x.id === id);
  if (!t) return false;
  restorePlaylist(t.local);
  trashList = trashList.filter((x) => x.id !== id);
  persistTrash();
  emitTrash();
  if (t.local.spotifyId) {
    sp(`me/library?uris=spotify:playlist:${t.local.spotifyId}`, { method: "POST" }).catch(() => null);
  }
  return true;
}

export function emptyTrash(): void {
  hydrateTrash();
  trashList = [];
  persistTrash();
  emitTrash();
}

export function useTrash() {
  hydrateTrash();
  useSyncExternalStore(subscribeTrash, () => trashVersion, () => 0);
  return { trash: trashList, restoreFromTrash, emptyTrash };
}

export function useLocalPlaylists() {
  hydrate();
  useSyncExternalStore(subscribe, () => version, () => 0);
  const { mutate } = useSWRConfig();

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") void refreshDuePlaylists();
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, REFRESH_CHECK_COOLDOWN_MS);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, []);

  /** Refresca las listas remotas para que los cambios aparezcan sin recargar. */
  const refreshRemote = () => {
    void mutate((key: unknown) => typeof key === "string" && key.startsWith("my-playlists:"), undefined, { revalidate: true });
    void mutate((key: unknown) => typeof key === "string" && key.startsWith("playlist-picker:"), undefined, { revalidate: true });
  };

  const createPlaylist = async (
    name: string,
    description = "",
    image: string | null = null,
    options?: { collaborative?: boolean; localOnly?: boolean },
  ): Promise<string> => {
    hydrate();
    const cleanName = name.trim() || "Mi Playlist";
    const session = getClientSession();
    // Solo el perfil público/invitado es explícitamente de solo lectura. Si no
    // hay sesión en localStorage (p. ej. el navegador bloquea el almacenamiento
    // en un iframe) dejamos que el servidor decida con la cookie sp_dc: así no
    // se crea una copia local cuando sí hay permisos reales de escritura.
    const collaborative = options?.collaborative === true;
    const localOnly = options?.localOnly === true;
    const readOnly = session?.mode === "profile" || session?.mode === "guest";
    if (collaborative && (readOnly || localOnly)) {
      throw new Error("Para crear una playlist colaborativa necesitas una sesión completa de Spotify con permisos de escritura.");
    }
    let spotifyId: string | undefined;
    let collaborativeInviteUrl: string | undefined;
    let failure: string | null = null;

    if (!readOnly && !localOnly) {
      try {
        const remote = await sp<{ id?: string; uri?: string; inviteUrl?: string }>("me/playlists", {
          method: "POST",
          body: JSON.stringify({
            name: cleanName,
            description: description.trim(),
            ...(collaborative ? { collaborative: true, public: false } : {}),
          }),
        });
        if (!remote?.id) throw new Error("Spotify no devolvió el ID de la playlist.");
        spotifyId = remote.id;
        collaborativeInviteUrl = remote.inviteUrl;
        if (collaborative && !collaborativeInviteUrl) {
          throw new Error("Spotify creó la playlist, pero no devolvió el enlace para invitar colaboradores.");
        }
      } catch (e) {
        failure = (e as Error).message || "Spotify rechazó la creación.";
        // Si el cliente afirma tener cuenta completa, el fallo debe verse:
        // no creamos una playlist local que aparente estar en Spotify.
        if (collaborative || session?.mode === "sp_dc" || session?.mode === "oauth") {
          throw new Error(`Spotify no pudo crear la playlist${collaborative ? " colaborativa" : ""}: ${failure}`);
        }
      }
    }

    const id = `local_pl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const pl: CustomPlaylist = {
      id,
      spotifyId,
      spotifySync: spotifyId ? "synced" : "local-only",
      collaborative: collaborative && Boolean(spotifyId),
      spotifySyncError: spotifyId
        ? undefined
        : localOnly
          ? undefined
          : (failure ?? "Solo local: esta sesión no tiene permisos para escribir en Spotify."),
      name: cleanName,
      description: description.trim(),
      image,
      tracks: [],
      ownerUserId: session?.userId,
      createdAt: new Date().toISOString(),
    };
    playlistsMap.set(id, pl);
    if (collaborativeInviteUrl) {
      collaborativeInviteLinks.set(id, {
        url: collaborativeInviteUrl,
        expiresAt: Date.now() + COLLABORATOR_INVITE_TTL_MS,
      });
    }
    persist();
    emit();
    return id;
  };

  const setPlaylistAutoRefresh = (
    id: string,
    intervalDays: number | null,
    trackLimit?: number,
    options?: { source?: PlaylistAutoRefresh["source"]; prompt?: string; friends?: { id: string; name: string }[] },
  ): PlaylistAutoRefresh => {
    hydrate();
    const pl = playlistsMap.get(id);
    if (!pl) throw new Error("No se encontró la playlist para programar su actualización.");
    const previous = pl.autoRefresh;
    const limit = trackLimit ?? previous?.trackLimit ?? pl.tracks.length;
    if (limit < 1) throw new Error("La playlist no tiene un criterio de actualización guardado.");
    const source = options?.source ?? previous?.source ?? "spotify-top-tracks";
    const prompt = options?.prompt ?? previous?.prompt;
    const friends = options?.friends ?? previous?.friends;
    if (source === "dj-request" && !prompt) {
      throw new Error("No quedó guardada la petición musical que debe repetirse.");
    }
    if (source === "fusion" && !friends?.length) throw new Error("La fusión no tiene amigos guardados.");
    pl.autoRefresh = createPlaylistAutoRefresh(intervalDays, limit, Date.now(), source, prompt, friends);
    playlistsMap.set(id, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${id}`);
    return pl.autoRefresh;
  };

  const updatePlaylist = async (id: string, updates: { name?: string; description?: string; image?: string | null }) => {
    hydrate();
    const pl = playlistsMap.get(id);
    if (!pl) return;
    if (updates.name !== undefined) pl.name = updates.name.trim() || pl.name;
    if (updates.description !== undefined) pl.description = updates.description.trim();
    if (updates.image !== undefined) pl.image = updates.image;
    playlistsMap.set(id, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${id}`);

    if (pl.spotifyId) {
      try {
        await sp(`playlists/${pl.spotifyId}`, {
          method: "PUT",
          body: JSON.stringify({ name: pl.name, description: pl.description, public: false }),
        });
        pl.spotifySync = "synced";
        pl.spotifySyncError = undefined;
        refreshRemote();
      } catch (e) {
        pl.spotifySync = "error";
        pl.spotifySyncError = (e as Error).message;
        playlistsMap.set(id, { ...pl });
        persist();
        emit();
        throw new Error(`El cambio quedó en ONDA, pero Spotify lo rechazó: ${(e as Error).message}`);
      }
    }
  };

  const syncPlaylistToSpotify = async (id: string): Promise<void> => {
    hydrate();
    const pl = playlistsMap.get(id);
    if (!pl) throw new Error("No se encontró la playlist local.");
    if (pl.tracks.some(isYouTubeOnlyTrack)) {
      throw new Error("Esta playlist contiene canciones de YouTube y se mantiene solo en ONDA; no se puede sincronizar con Spotify.");
    }
    if (pl.spotifyId) return;
    const session = getClientSession();
    if (session && session.mode !== "sp_dc" && session.mode !== "oauth") {
      throw new Error("Tu sesión actual solo permite leer Spotify. Conecta la sesión completa con sp_dc para escribir en tu cuenta.");
    }

    pl.spotifySync = "pending";
    pl.spotifySyncError = undefined;
    playlistsMap.set(id, { ...pl });
    persist();
    emit();

    try {
      const remote = await sp<{ id?: string }>("me/playlists", {
        method: "POST",
        body: JSON.stringify({ name: pl.name, description: pl.description, public: false }),
      });
      if (!remote?.id) throw new Error("Spotify no devolvió el ID de la playlist.");
      pl.spotifyId = remote.id;
      playlistsMap.set(id, { ...pl });
      persist();
      emit();

      const uris = pl.tracks.map((t) => t.uri).filter((uri): uri is string => Boolean(uri));
      // Secuencial a propósito (los appends en paralelo desordenarían la
      // playlist), pero en bloques de 100: nuestro GQL no tiene el tope 50.
      for (let i = 0; i < uris.length; i += 100) {
        await sp(`playlists/${remote.id}/items`, {
          method: "POST",
          body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
        });
      }
      pl.spotifySync = "synced";
      pl.spotifySyncError = undefined;
      playlistsMap.set(id, { ...pl });
      persist();
      emit();
      void mutate(`playlist-local-${id}`);
    } catch (e) {
      pl.spotifySync = pl.spotifyId ? "error" : "local-only";
      pl.spotifySyncError = (e as Error).message || "No se pudo sincronizar con Spotify.";
      playlistsMap.set(id, { ...pl });
      persist();
      emit();
      throw new Error(pl.spotifySyncError);
    }
  };

  const deletePlaylist = async (id: string) => {
    hydrate();
    const pl = playlistsMap.get(id);
    if (pl?.spotifyId) {
      await sp(`me/library?uris=spotify:playlist:${pl.spotifyId}`, { method: "DELETE" }).catch(() => null);
    }
    if (pl) trashPlaylist(pl);
    playlistsMap.delete(id);
    collaborativeInviteLinks.delete(id);
    persist();
    emit();
    void mutate(`playlist-local-${id}`);
    refreshRemote();
  };

  const addTrackToPlaylist = async (playlistId: string, track: Track) => {
    hydrate();
    const pl = playlistsMap.get(playlistId);
    if (!pl) return;
    const hasSpotifyLink = Boolean(pl.spotifyId || playlistId.startsWith("spotify:playlist:"));
    if (hasSpotifyLink && isYouTubeOnlyTrack(track)) {
      throw new Error("Las canciones de YouTube solo se pueden añadir a playlists locales de ONDA, no a una playlist vinculada con Spotify.");
    }
    // Evitar duplicados consecutivos
    if (!pl.tracks.some((t) => t.key === track.key)) {
      // Guardar la canción limpia: las etiquetas del modo activo (temática,
      // radio, DJ) reaparecían como «bug de las etiquetas» al abrir la playlist.
      pl.tracks = [...pl.tracks, stripPlaybackTags(track)];
      if (!pl.image && track.image) {
        pl.image = track.image;
      }
      playlistsMap.set(playlistId, { ...pl });
      persist();
      emit();
      void mutate(`playlist-local-${playlistId}`);

      // Sincronizar en la playlist equivalente de Spotify.
      const remoteId = pl.spotifyId ?? (playlistId.startsWith("spotify:playlist:") ? playlistId.replace(/^spotify:playlist:/, "") : null);
      if (remoteId && track.uri) {
        try {
          await sp(`playlists/${remoteId}/items`, {
            method: "POST",
            body: JSON.stringify({ uris: [track.uri] }),
          });
          pl.spotifySync = "synced";
          pl.spotifySyncError = undefined;
        } catch (e) {
          pl.spotifySync = "error";
          pl.spotifySyncError = (e as Error).message;
          playlistsMap.set(playlistId, { ...pl });
          persist();
          emit();
          throw new Error(`La canción se guardó en ONDA, pero Spotify rechazó la sincronización: ${(e as Error).message}`);
        }
      }
    }
  };

  /** Agrega muchas canciones de una vez (DJ Livi guardando sesiones). */
  const addTracksToPlaylist = async (playlistId: string, tracks: Track[]) => {
    hydrate();
    const pl = playlistsMap.get(playlistId);
    if (!pl || tracks.length === 0) return;
    const hasSpotifyLink = Boolean(pl.spotifyId || playlistId.startsWith("spotify:playlist:"));
    if (hasSpotifyLink && tracks.some(isYouTubeOnlyTrack)) {
      throw new Error("Las canciones de YouTube solo se pueden añadir a playlists locales de ONDA, no a una playlist vinculada con Spotify.");
    }
    const known = new Set(pl.tracks.map((t) => t.key));
    const fresh = tracks.filter((t) => !known.has(t.key)).map(stripPlaybackTags);
    if (fresh.length === 0) return;
    pl.tracks = [...pl.tracks, ...fresh];
    if (!pl.image) {
      const withImage = fresh.find((t) => t.image);
      if (withImage?.image) pl.image = withImage.image;
    }
    playlistsMap.set(playlistId, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${playlistId}`);

    // Una sola sincronización con Spotify (en bloques de 100 URIs).
    const remoteId = pl.spotifyId ?? (playlistId.startsWith("spotify:playlist:") ? playlistId.replace(/^spotify:playlist:/, "") : null);
    const uris = fresh.map((t) => t.uri).filter((u): u is string => Boolean(u));
    if (remoteId && uris.length > 0) {
      try {
        for (let i = 0; i < uris.length; i += 100) {
          await sp(`playlists/${remoteId}/items`, {
            method: "POST",
            body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
          });
        }
        pl.spotifySync = "synced";
        pl.spotifySyncError = undefined;
      } catch (e) {
        pl.spotifySync = "error";
        pl.spotifySyncError = (e as Error).message;
        playlistsMap.set(playlistId, { ...pl });
        persist();
        emit();
        throw new Error(`La playlist se guardó en ONDA, pero Spotify rechazó la sincronización: ${(e as Error).message}`);
      }
    }
  };

  const removeTrackFromPlaylist = async (playlistId: string, trackKey: string) => {
    hydrate();
    const pl = playlistsMap.get(playlistId);
    if (!pl) return;
    const removed = pl.tracks.find((t) => t.key === trackKey);
    pl.tracks = pl.tracks.filter((t) => t.key !== trackKey);
    playlistsMap.set(playlistId, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${playlistId}`);

    const remoteId = pl.spotifyId ?? (playlistId.startsWith("spotify:playlist:") ? playlistId.replace(/^spotify:playlist:/, "") : null);
    if (remoteId && removed?.uri) {
      await sp(`playlists/${remoteId}/items`, {
        method: "DELETE",
        body: JSON.stringify({ items: [{ uri: removed.uri }] }),
      }).catch(() => null);
    }
  };

  /** Quita varias canciones de una vez (modo Seleccionar): un solo guardado y un DELETE por cada 100. */
  const removeTracksFromPlaylist = async (playlistId: string, trackKeys: readonly string[]): Promise<Track[]> => {
    hydrate();
    const pl = playlistsMap.get(playlistId);
    if (!pl || trackKeys.length === 0) return [];
    const drop = new Set(trackKeys);
    const removed = pl.tracks.filter((t) => drop.has(t.key));
    if (removed.length === 0) return [];
    pl.tracks = pl.tracks.filter((t) => !drop.has(t.key));
    playlistsMap.set(playlistId, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${playlistId}`);

    const remoteId = pl.spotifyId ?? (playlistId.startsWith("spotify:playlist:") ? playlistId.replace(/^spotify:playlist:/, "") : null);
    const uris = Array.from(new Set(removed.map((t) => t.uri).filter((u): u is string => Boolean(u))));
    if (remoteId && uris.length > 0) {
      for (let i = 0; i < uris.length; i += 100) {
        await sp(`playlists/${remoteId}/items`, {
          method: "DELETE",
          body: JSON.stringify({ items: uris.slice(i, i + 100).map((uri) => ({ uri })) }),
        }).catch(() => null);
      }
    }
    return removed;
  };

  /** Reordena las canciones (drag & drop): solo acepta permutaciones, nunca perdidas. */
  const setPlaylistTrackOrder = async (id: string, next: Track[]) => {
    hydrate();
    const pl = playlistsMap.get(id);
    if (!pl || next.length !== pl.tracks.length) return;
    const have = new Set(pl.tracks.map((t) => t.key));
    if (!next.every((t) => have.has(t.key))) return;
    pl.tracks = [...next];
    playlistsMap.set(id, { ...pl });
    persist();
    emit();
    void mutate(`playlist-local-${id}`);
  };

  return {
    playlists: Array.from(playlistsMap.values()),
    createPlaylist,
    setPlaylistAutoRefresh,
    syncPlaylistToSpotify,
    updatePlaylist,
    deletePlaylist,
    addTrackToPlaylist,
    addTracksToPlaylist,
    removeTrackFromPlaylist,
    removeTracksFromPlaylist,
    setPlaylistTrackOrder,
  };
}
