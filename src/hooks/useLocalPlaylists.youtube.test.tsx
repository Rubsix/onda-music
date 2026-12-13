import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const { spMock } = vi.hoisted(() => ({ spMock: vi.fn() }));
vi.mock("@/lib/api", () => ({
  sessionHeaders: vi.fn(() => ({})),
  sp: spMock,
}));

import { getLocalPlaylistById, useLocalPlaylists } from "@/hooks/useLocalPlaylists";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let playlistApi: ReturnType<typeof useLocalPlaylists>;
function PlaylistHookProbe() {
  const api = useLocalPlaylists();
  useEffect(() => {
    playlistApi = api;
  }, [api]);
  return null;
}

const youtubeTrack: Track = {
  key: "yt:cuesta-abajo",
  spotifyId: null,
  uri: null,
  title: "Cuesta abajo",
  artists: [{ id: null, name: "Morat" }],
  album: { id: null, name: "Lados B" },
  image: null,
  durationMs: 200_000,
  explicit: false,
  videoId: "CuestaAbajo1",
  source: "youtube",
};

describe("guardado local de canciones de YouTube", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    spMock.mockReset();
    spMock.mockImplementation(async (path: string) =>
      path === "me/playlists" ? { id: "spotify-linked-playlist" } : {},
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("crea y guarda la canción solo en ONDA y bloquea su envío a playlists Spotify", async () => {
    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <PlaylistHookProbe />
        </SWRConfig>,
      );
    });

    let localId = "";
    await act(async () => {
      localId = await playlistApi.createPlaylist("Solo ONDA", "", null, { localOnly: true });
      await playlistApi.addTrackToPlaylist(localId, youtubeTrack);
    });

    expect(spMock).not.toHaveBeenCalled();
    expect(getLocalPlaylistById(localId)).toMatchObject({
      spotifyId: undefined,
      spotifySync: "local-only",
      tracks: [expect.objectContaining({ key: youtubeTrack.key, source: "youtube" })],
    });
    await expect(playlistApi.syncPlaylistToSpotify(localId)).rejects.toThrow(/solo en ONDA/);
    expect(spMock).not.toHaveBeenCalled();

    let linkedId = "";
    await act(async () => {
      linkedId = await playlistApi.createPlaylist("Vinculada");
    });
    expect(spMock).toHaveBeenCalledTimes(1);
    expect(spMock).toHaveBeenLastCalledWith(
      "me/playlists",
      expect.objectContaining({ method: "POST" }),
    );

    await expect(playlistApi.addTrackToPlaylist(linkedId, youtubeTrack)).rejects.toThrow(/solo se pueden añadir/);
    await expect(playlistApi.addTracksToPlaylist(linkedId, [youtubeTrack])).rejects.toThrow(/solo se pueden añadir/);
    expect(getLocalPlaylistById(linkedId)?.tracks).toEqual([]);
    expect(spMock).toHaveBeenCalledTimes(1);
  });

  it("no guarda etiquetas de reproducción (temática, radio) en las playlists, como en Mis Me gusta", async () => {
    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <PlaylistHookProbe />
        </SWRConfig>,
      );
    });

    const decorated: Track = {
      ...youtubeTrack,
      isRecommended: true,
      recommendBadge: "Radio",
      themeTag: "🚗 Manejo nocturno",
    };
    const decoratedBulk: Track = {
      ...youtubeTrack,
      key: "yt:otra",
      videoId: "OtraCancion1",
      isRecommended: true,
      recommendBadge: "DJ Livi",
      themeTag: "🎲 Full Random",
    };

    let localId = "";
    await act(async () => {
      localId = await playlistApi.createPlaylist("Sin etiquetas", "", null, { localOnly: true });
      await playlistApi.addTrackToPlaylist(localId, decorated);
      await playlistApi.addTracksToPlaylist(localId, [decoratedBulk]);
    });

    const saved = getLocalPlaylistById(localId);
    expect(saved?.tracks).toHaveLength(2);
    for (const track of saved?.tracks ?? []) {
      expect(track.themeTag).toBeUndefined();
      expect(track.isRecommended).toBeUndefined();
      expect(track.recommendBadge).toBeUndefined();
    }
    // El objeto que sigue usando el reproductor no se muta.
    expect(decorated.themeTag).toBe("🚗 Manejo nocturno");
  });
});
