export interface DownloadPlaylist {
  id: string;
  name: string;
  image: string | null;
}

/** Albums use a reserved ID namespace while reusing the existing membership storage. */
export function downloadAlbumCollection(id: string, name: string, image: string | null): DownloadPlaylist {
  return { id: `album:${id}`, name, image };
}

export function isDownloadedAlbumCollection(id: string): boolean {
  return id.startsWith("album:");
}

/** Collection membership (playlist or album) attached to one shared downloaded audio file.
 * The `playlists` persistence field remains unchanged for backwards compatibility. */
export interface DownloadPlaylistRef extends DownloadPlaylist {
  /** Position in the playlist at the time it was downloaded. */
  position: number;
}

export function mergeDownloadPlaylists(
  current: readonly DownloadPlaylistRef[] | undefined,
  incoming: DownloadPlaylistRef | undefined,
): DownloadPlaylistRef[] {
  const byId = new Map<string, DownloadPlaylistRef>();
  for (const item of current ?? []) {
    if (!item || typeof item.id !== "string" || !item.id || typeof item.name !== "string") continue;
    byId.set(item.id, {
      id: item.id,
      name: item.name,
      image: typeof item.image === "string" && item.image ? item.image : null,
      position: Number.isFinite(item.position) ? Math.max(0, item.position) : Number.MAX_SAFE_INTEGER,
    });
  }
  if (incoming?.id && incoming.name) {
    byId.set(incoming.id, {
      id: incoming.id,
      name: incoming.name,
      image: incoming.image || null,
      position: Number.isFinite(incoming.position) ? Math.max(0, incoming.position) : Number.MAX_SAFE_INTEGER,
    });
  }
  return [...byId.values()];
}

export function removeDownloadPlaylist(
  current: readonly DownloadPlaylistRef[] | undefined,
  playlistId: string,
): DownloadPlaylistRef[] {
  return (current ?? []).filter((item) => item?.id !== playlistId);
}

export function downloadPlaylistFor(
  playlists: readonly DownloadPlaylistRef[] | undefined,
  playlistId: string,
): DownloadPlaylistRef | undefined {
  return playlists?.find((item) => item?.id === playlistId);
}
