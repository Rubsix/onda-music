// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_MUSIC_SYNC_STATE, mergeLocalPlaylists, parseMusicSyncState, type MusicSyncPlaylist } from "@/lib/music-sync-contract";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "t1", spotifyId: "t1", uri: "spotify:track:t1", title: "Uno", artists: [{ id: null, name: "A" }],
  album: null, image: null, durationMs: 1000, explicit: false,
};
const pl = (id: string, updatedAt: number, name = id): MusicSyncPlaylist => ({
  id, name, description: "", image: null, tracks: [track], createdAt: "2026-01-01T00:00:00.000Z", updatedAt,
});

describe("playlists de ONDA en la nube", () => {
  it("gana la versión más reciente y los borrados posteriores", () => {
    const merged = mergeLocalPlaylists(
      { playlists: [pl("a", 5, "vieja"), pl("b", 5)], deleted: [] },
      { playlists: [pl("a", 9, "nueva")], deleted: [{ id: "b", at: 7 }] },
    );
    expect(merged.playlists.map((p) => p.name)).toEqual(["nueva"]);
    expect(merged.deleted).toEqual([{ id: "b", at: 7 }]);
    // Restaurada después del borrado: vuelve.
    const restored = mergeLocalPlaylists(merged, { playlists: [pl("b", 8)], deleted: [] });
    expect(restored.playlists.map((p) => p.id).sort()).toEqual(["a", "b"]);
  });

  it("ignora playlists y canciones inválidas sin rechazar todo el estado", () => {
    const parsed = parseMusicSyncState({
      ...EMPTY_MUSIC_SYNC_STATE,
      localPlaylists: { playlists: [pl("ok", 1), { id: "", name: "" }, { ...pl("mixta", 1), tracks: [track, { key: 3 }] }], deleted: [] },
    });
    expect(parsed?.localPlaylists.playlists.map((p) => p.id)).toEqual(["ok", "mixta"]);
    expect(parsed?.localPlaylists.playlists[1].tracks).toHaveLength(1);
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, localPlaylists: undefined })?.localPlaylists.playlists).toEqual([]);
  });

  describe("en el dispositivo", () => {
    beforeEach(() => {
      localStorage.clear();
      vi.resetModules();
    });

    it("marca cambios con fecha, deja tombstone al borrar y aplica lo remoto más nuevo", async () => {
      localStorage.setItem("onda.custom_playlists_v1", JSON.stringify([
        { id: "local_pl_1", name: "Gym", description: "", image: null, tracks: [track], createdAt: "2026-01-01T00:00:00.000Z" },
      ]));
      const store = await import("@/hooks/useLocalPlaylists");
      const before = store.getLocalPlaylistsSync();
      expect(before.playlists[0].updatedAt).toBe(Date.parse("2026-01-01T00:00:00.000Z"));

      expect(store.applySyncedLocalPlaylists({ playlists: [pl("local_pl_1", Date.now() + 1000, "Gym 2"), pl("local_pl_2", 50)], deleted: [] })).toBe(true);
      expect(store.getLocalPlaylistById("local_pl_1")?.name).toBe("Gym 2");
      expect(store.getLocalPlaylistById("local_pl_2")).not.toBeNull();

      // Lo remoto más viejo no pisa lo local.
      expect(store.applySyncedLocalPlaylists({ playlists: [pl("local_pl_1", 10, "Antigua")], deleted: [] })).toBe(false);
      expect(store.getLocalPlaylistById("local_pl_1")?.name).toBe("Gym 2");

      // Un borrado remoto posterior elimina la copia local.
      expect(store.applySyncedLocalPlaylists({ playlists: [], deleted: [{ id: "local_pl_2", at: 100 }] })).toBe(true);
      expect(store.getLocalPlaylistById("local_pl_2")).toBeNull();

      store.restorePlaylist({ id: "local_pl_3", name: "Nueva", description: "", image: "data:image/jpeg;base64,AAA", tracks: [track], createdAt: "2026-02-01T00:00:00.000Z" });
      const after = store.getLocalPlaylistsSync();
      expect(after.playlists.find((p) => p.id === "local_pl_3")?.updatedAt).toBeGreaterThan(Date.now() - 5000);
      expect(after.playlists.find((p) => p.id === "local_pl_3")?.image).toContain("data:image/jpeg");
    });
  });
});
