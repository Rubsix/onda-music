import { getLocalPlaylistById } from "@/hooks/useLocalPlaylists";
import { sp, spAllFast } from "@/lib/api";
import { toTrack, type SpTrack, type Track } from "@/lib/types";

type PlaylistEntry = { item?: SpTrack | null; track?: SpTrack | null };
type TrackPaging = { items?: SpTrack[] };

/**
 * Última lista ORIGINAL conocida de cada contexto (playlist, álbum, «Tus me
 * gusta», mix…). La registra la barra de modos de cada vista.
 *
 * La memoria solo cubre la navegación de la pestaña actual. Si se recarga la
 * app, `resolveModeSource` reconstruye la lista desde Spotify (o el almacén
 * local) antes de que un control global vuelva a aplicar un modo.
 */
const sources = new Map<string, { tracks: readonly Track[]; complete: boolean }>();
const pendingSources = new Map<string, Promise<Track[] | null>>();

/** Guarda la lista original de un contexto y si terminó su carga paginada. */
export function registerModeSource(
  contextId: string,
  tracks: readonly Track[],
  complete = true,
): void {
  if (contextId) sources.set(contextId, { tracks: [...tracks], complete });
}

/** Lista original completa registrada para un contexto (copia defensiva), o null. */
export function getModeSource(contextId: string | null | undefined): Track[] | null {
  if (!contextId) return null;
  const found = sources.get(contextId);
  return found?.complete && found.tracks.length > 0 ? [...found.tracks] : null;
}

function toPlaylistTracks(entries: PlaylistEntry[]): Track[] {
  return entries.flatMap((entry) => {
    const track = entry.item ?? entry.track;
    return track?.name ? [toTrack(track)] : [];
  });
}

async function loadSpotifyPlaylist(contextId: string): Promise<Track[] | null> {
  const endpoints = [
    `playlists/${contextId}/items?market=from_token&additional_types=track`,
    `playlists/${contextId}/tracks?market=from_token`,
  ];
  for (let index = 0; index < endpoints.length; index++) {
    try {
      const entries = await spAllFast<PlaylistEntry>(endpoints[index], 10_000);
      const tracks = toPlaylistTracks(entries);
      if (tracks.length > 0 || index === endpoints.length - 1) return tracks;
    } catch (error) {
      const status = (error as { status?: number }).status;
      // `items` es el endpoint vigente; solo cae a `tracks` en instalaciones
      // antiguas que todavía responden 404 al endpoint nuevo.
      if (index === 0 && status === 404) continue;
      throw error;
    }
  }
  return null;
}

async function loadModeSource(contextId: string): Promise<Track[] | null> {
  if (contextId === "liked") {
    const entries = await spAllFast<{ track?: SpTrack | null }>(
      "me/tracks?limit=100&market=from_token",
      10_000,
    );
    return entries.flatMap((entry) => (entry.track?.name ? [toTrack(entry.track)] : []));
  }

  if (contextId.startsWith("local_pl_")) {
    const playlist = getLocalPlaylistById(contextId);
    return playlist?.tracks?.length ? [...playlist.tracks] : null;
  }

  if (contextId.startsWith("artist:")) {
    const artistId = contextId.slice("artist:".length);
    const result = await sp<{ tracks?: SpTrack[] }>(
      `artists/${encodeURIComponent(artistId)}/top-tracks?market=from_token`,
    );
    return result.tracks?.length ? result.tracks.map((track) => toTrack(track)) : null;
  }

  // Playlist y álbum usan IDs de Spotify sin prefijo en el reproductor. Las
  // playlists son el caso principal; si no existe ese endpoint, probamos álbum.
  if (!/^[A-Za-z0-9]{15,30}$/.test(contextId)) return null;
  try {
    const playlistTracks = await loadSpotifyPlaylist(contextId);
    if (playlistTracks?.length) return playlistTracks;
  } catch {
    // Un ID de álbum responde 404 a `playlists/:id`; continuar con su endpoint.
  }

  try {
    const album = await sp<{ tracks?: TrackPaging }>(`albums/${contextId}?market=from_token`);
    if (album.tracks?.items?.length) return album.tracks.items.map((track) => toTrack(track));
  } catch {
    // No todos los contextos son una playlist o un álbum (p. ej., radio o mix).
  }
  return null;
}

/**
 * Obtiene una lista original para controles globales. Después de recargar ya no
 * existe el registro en memoria, así que vuelve a consultar el contexto. Las
 * peticiones simultáneas para el mismo contexto comparten el mismo trabajo.
 */
export async function resolveModeSource(contextId: string | null | undefined): Promise<Track[] | null> {
  if (!contextId) return null;
  const registered = getModeSource(contextId);
  if (registered) return registered;

  let pending = pendingSources.get(contextId);
  if (!pending) {
    pending = loadModeSource(contextId).finally(() => {
      if (pendingSources.get(contextId) === pending) pendingSources.delete(contextId);
    });
    pendingSources.set(contextId, pending);
  }
  const loaded = await pending;
  if (!loaded?.length) return null;

  // Si una vista se montó mientras terminaba la carga, su lista recién
  // registrada es más actual que la respuesta de red.
  const latest = getModeSource(contextId);
  if (latest) return latest;
  registerModeSource(contextId, loaded);
  return [...loaded];
}

/** Solo para tests: olvida todas las listas registradas. */
export function clearModeSources(): void {
  sources.clear();
  pendingSources.clear();
}
