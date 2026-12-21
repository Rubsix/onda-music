import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_MUSIC_SYNC_STATE, fitMusicSyncState, MAX_MUSIC_SYNC_BYTES, parseMusicSyncState, type MusicSyncPlaylist, type MusicSyncState,
} from "@/lib/music-sync-contract";
import type { Track } from "@/lib/types";

const { apiFetchMock, historyMock, playlistsMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn(), historyMock: vi.fn(), playlistsMock: vi.fn() }));
vi.mock("@/lib/backend", async (original) => ({ ...await original<object>(), apiFetch: apiFetchMock }));
vi.mock("@/lib/session-client", async (original) => ({ ...await original<object>(), getClientSession: () => ({ mode: "sp_dc", userId: "persona" }) }));
vi.mock("@/lib/listening-history", async (original) => ({ ...await original<object>(), getListeningHistory: historyMock, applySyncedListeningHistory: vi.fn() }));
vi.mock("@/hooks/useLocalPlaylists", async (original) => ({ ...await original<object>(), getLocalPlaylistsSync: playlistsMock, applySyncedLocalPlaylists: vi.fn() }));

const ID = "4iV5W9uYEdYUVa79Axb7Rh";
const track: Track = {
  key: `spotify:track:${ID}`, spotifyId: ID, uri: `spotify:track:${ID}`, title: "Dónde Están los Ladrones?",
  artists: [{ id: ID, name: "Bomba Estéreo" }, { id: ID, name: "Andrés Cepeda" }], album: { id: ID, name: "Un Verano Sin Ti" },
  image: `https://i.scdn.co/image/${"a".repeat(40)}`, durationMs: 213_000, explicit: false,
};
const history = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `escucha-${i}`, playedAt: 1_766_200_000_000 + i, track }));
const playlists = (count: number, tracks: number): MusicSyncPlaylist[] => Array.from({ length: count }, (_, i) => ({
  id: `pl-${i}`, name: `Playlist ${i}`, description: "", image: null, tracks: Array.from({ length: tracks }, () => track), createdAt: "2026-01-01", updatedAt: i + 1,
}));
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const state = (patch: Partial<MusicSyncState>): MusicSyncState => ({ ...EMPTY_MUSIC_SYNC_STATE, ...patch });

describe("tamaño de la sincronización", () => {
  beforeEach(() => { localStorage.clear(); apiFetchMock.mockReset(); });

  it("un historial lleno con muchas playlists cabe, con lo más reciente de cada cosa", () => {
    const full = state({ history: history(5_000), localPlaylists: { playlists: playlists(20, 400), deleted: [{ id: "borrada", at: 1 }] } });
    expect(bytes(full)).toBeGreaterThan(5 * 1024 * 1024);
    const { state: fitted, trimmed } = fitMusicSyncState(full);
    expect(trimmed).toBe(true);
    expect(bytes(fitted)).toBeLessThanOrEqual(MAX_MUSIC_SYNC_BYTES);
    expect(bytes(fitted)).toBeGreaterThan(MAX_MUSIC_SYNC_BYTES * 0.9);
    expect(parseMusicSyncState(fitted)).not.toBeNull();
    expect(fitted.history[0].id).toBe("escucha-4999");
    expect(fitted.history.length).toBeGreaterThan(1_000);
    expect(fitted.localPlaylists.playlists[0].id).toBe("pl-19");
    expect(fitted.localPlaylists.deleted).toEqual(full.localPlaylists.deleted);
  });

  it("si todo cabe no toca nada, y un solo tipo de dato puede usar todo el espacio", () => {
    const small = state({ history: history(10) });
    expect(fitMusicSyncState(small)).toEqual({ state: small, trimmed: false });
    expect(fitMusicSyncState(state({ history: history(5_000), localPlaylists: { playlists: playlists(1, 400), deleted: [] } })).trimmed).toBe(false);
    const onlyPlaylists = fitMusicSyncState(state({ localPlaylists: { playlists: playlists(40, 400), deleted: [] } })).state;
    expect(bytes(onlyPlaylists)).toBeGreaterThan(MAX_MUSIC_SYNC_BYTES * 0.9);
  });

  it("el dispositivo envía una copia que el servidor acepta y avisa de lo que no cabe", async () => {
    historyMock.mockReturnValue(history(5_000));
    playlistsMock.mockReturnValue({ playlists: playlists(20, 400), deleted: [] });
    apiFetchMock.mockImplementation(async () => Response.json({ ok: true, state: EMPTY_MUSIC_SYNC_STATE, syncedAt: 1 }));
    const sync = await import("@/lib/music-cloud-sync");
    sync.setMusicCloudSyncEnabled(true);
    await sync.syncMusicCloudNow();
    const body = apiFetchMock.mock.calls[0][1].body as string;
    expect(new TextEncoder().encode(body).length).toBeLessThan(4_500_000);
    expect(parseMusicSyncState(JSON.parse(body).state)).not.toBeNull();
  });
});
