// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));
import {
  emptyTrash,
  getLocalPlaylistById,
  getTrash,
  restoreFromTrash,
  trashPlaylist,
  type TrashedPlaylist,
} from "@/hooks/useLocalPlaylists";

const TRASH_KEY = "onda.playlist_trash_v1";

function mkTrack(key: string, title: string): Track {
  return {
    key,
    spotifyId: key,
    uri: null,
    title,
    artists: [{ id: null, name: "Alguien" }],
    album: null,
    image: null,
    durationMs: 200_000,
    explicit: false,
  };
}

function mkPlaylist(id: string, name: string, extra?: Partial<import("@/hooks/useLocalPlaylists").CustomPlaylist>) {
  return {
    id,
    name,
    description: "desc",
    image: null,
    tracks: [mkTrack("t1", "Una"), mkTrack("t2", "Dos")],
    createdAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

beforeEach(() => {
  localStorage.clear();
  emptyTrash();
});

afterEach(() => vi.restoreAllMocks());

describe("papelera de playlists", () => {
  it("guarda un snapshot restaurable y lo elimina de la papelera al restaurar", async () => {
    const pl = mkPlaylist("pl1", "Mi Playlist");
    trashPlaylist(pl);
    expect(getTrash()).toHaveLength(1);
    expect(getTrash()[0].trackCount).toBe(2);

    // No existe como playlist activa.
    expect(getLocalPlaylistById("pl1")).toBeNull();

    const ok = await restoreFromTrash("pl1");
    expect(ok).toBe(true);
    expect(getLocalPlaylistById("pl1")?.name).toBe("Mi Playlist");
    expect(getTrash()).toHaveLength(0);
    expect(await restoreFromTrash("pl1")).toBe(false); // ya no está
  });

  it("conserva el vínculo de Spotify y vuelve a seguir la playlist al restaurar", async () => {
    const api = await import("@/lib/api");
    const rejoin = vi.spyOn(api, "sp").mockResolvedValue(null as never);
    const pl = mkPlaylist("pl2", "Vinculada", { spotifyId: "sp123" });
    trashPlaylist(pl);
    const t = getTrash()[0];
    expect(t.local.spotifyId).toBe("sp123");

    await restoreFromTrash("pl2");
    expect(getLocalPlaylistById("pl2")?.spotifyId).toBe("sp123");
    expect(rejoin).toHaveBeenCalledWith("me/library?uris=spotify:playlist:sp123", { method: "POST" });
  });

  it("purga automáticamente lo mayor de 30 días al hidratarse", async () => {
    // El store hidrata localStorage una sola vez por instancia de módulo,
    // así que escribimos el estado a mano y cargamos una instancia nueva.
    const stale = mkPlaylist("plB", "Antigua");
    const entry: TrashedPlaylist = {
      id: "plB",
      name: stale.name,
      description: stale.description,
      image: stale.image,
      trackCount: stale.tracks.length,
      originalCreatedAt: stale.createdAt,
      deletedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString(),
      local: stale,
    };
    localStorage.setItem(TRASH_KEY, JSON.stringify([entry]));

    vi.resetModules();
    const fresh = await import("@/hooks/useLocalPlaylists");
    expect(fresh.getTrash()).toHaveLength(0);
    vi.resetModules();
  });

  it("limpia el tope de 30 entradas y limita las pistas a 300", () => {
    for (let i = 0; i < 35; i++) trashPlaylist(mkPlaylist(`pl${i}`, `P${i}`));
    expect(getTrash()).toHaveLength(30);
    expect(getTrash()[0].id).toBe("pl34"); // la más nueva primero

    const big = mkPlaylist("big", "Gigante", {
      tracks: Array.from({ length: 400 }, (_, i) => mkTrack(`k${i}`, `T${i}`)),
    });
    emptyTrash();
    trashPlaylist(big);
    expect(getTrash()[0].local.tracks).toHaveLength(300);
  });

  it("vaciar papelera borra todo", () => {
    trashPlaylist(mkPlaylist("x1", "Una"));
    trashPlaylist(mkPlaylist("x2", "Dos"));
    emptyTrash();
    expect(getTrash()).toHaveLength(0);
  });
});
