// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { profileMock, sessionMock, getDbMock } = vi.hoisted(() => ({
  profileMock: vi.fn(), sessionMock: vi.fn(), getDbMock: vi.fn(),
}));
vi.mock("@/lib/spotui-engine", () => ({ resolveSpotuiSession: sessionMock, spotuiGetMe: profileMock }));
vi.mock("@/db", () => ({ getDb: getDbMock }));

import { DELETE, GET, POST } from "./route";
import { EMPTY_MUSIC_SYNC_STATE, MAX_MUSIC_SYNC_BYTES, type MusicSyncState } from "@/lib/music-sync-contract";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "spotify:track:1", spotifyId: "1", uri: "spotify:track:1", title: "Canción", artists: [{ id: "a", name: "Artista" }],
  album: { id: "b", name: "Disco" }, image: null, durationMs: 180_000, explicit: false,
};
const state = (patch: Partial<MusicSyncState>): MusicSyncState => ({ ...EMPTY_MUSIC_SYNC_STATE, ...patch });
const history = (prefix: string, count: number, from: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, playedAt: from + i, track }));

/** Base de datos mínima: guarda la última copia que escribe la ruta. */
let stored: unknown;
const queries: string[] = [];
const execute = vi.fn(async (query: { queryChunks: unknown[] }) => {
  const text = query.queryChunks.map((chunk) => typeof chunk === "object" && chunk && "value" in chunk ? String((chunk as { value: unknown }).value) : "?").join("");
  queries.push(text);
  if (text.startsWith("UPDATE")) stored = JSON.parse(query.queryChunks[1] as string);
  return { rows: text.startsWith("SELECT") ? [{ state: stored }] : [] };
});

const request = (method: string, body?: string, origin = "https://onda.test") =>
  new NextRequest("https://onda.test/api/music-sync", { method, headers: { origin }, ...(body === undefined ? {} : { body }) });

beforeEach(() => {
  stored = EMPTY_MUSIC_SYNC_STATE;
  queries.length = 0;
  execute.mockClear();
  sessionMock.mockReset().mockResolvedValue({ mode: "sp_dc" });
  profileMock.mockReset().mockResolvedValue({ id: "persona" });
  getDbMock.mockReset().mockReturnValue({ execute, transaction: (run: (tx: unknown) => unknown) => run({ execute }) });
});

describe("/api/music-sync", () => {
  it("combina la copia del dispositivo con la de la nube", async () => {
    stored = state({ history: history("nube", 1, 100) });
    const response = await POST(request("POST", JSON.stringify({ state: state({ history: history("movil", 1, 200) }) })));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.state.history.map((entry: { id: string }) => entry.id)).toEqual(["movil0", "nube0"]);
    expect(body.trimmed).toBe(false);
    expect((stored as MusicSyncState).history).toHaveLength(2);
  });

  it("guarda todo aunque la respuesta no quepa, y devuelve lo más reciente", async () => {
    const playlist = (id: string, updatedAt: number) => ({
      id, name: id, description: "", image: `data:image/jpeg;base64,${"a".repeat(390_000)}`, tracks: [track], createdAt: "2026-01-01", updatedAt,
    });
    const playlists = Array.from({ length: 12 }, (_, i) => playlist(`p${i}`, i + 1));
    stored = state({ localPlaylists: { playlists: playlists.slice(0, 6), deleted: [] } });
    const response = await POST(request("POST", JSON.stringify({ state: state({ localPlaylists: { playlists: playlists.slice(6), deleted: [] } }) })));
    const text = await response.text();
    expect(text.length).toBeLessThan(MAX_MUSIC_SYNC_BYTES + 1_000);
    expect(JSON.parse(text).trimmed).toBe(true);
    expect(JSON.parse(text).state.localPlaylists.playlists[0].id).toBe("p11");
    expect((stored as MusicSyncState).localPlaylists.playlists).toHaveLength(12);
  });

  it("rechaza otras webs, cuentas sin verificar y datos no válidos sin escribir nada", async () => {
    const valid = JSON.stringify({ state: EMPTY_MUSIC_SYNC_STATE });
    expect((await POST(request("POST", valid, "https://otra.example"))).status).toBe(403);
    expect((await DELETE(request("DELETE", undefined, "https://otra.example"))).status).toBe(403);
    expect((await POST(request("POST", "{"))).status).toBe(400);
    expect((await POST(request("POST", JSON.stringify({ state: { version: 2 } })))).status).toBe(400);
    expect((await POST(request("POST", " ".repeat(5 * 1024 * 1024 + 1)))).status).toBe(413);
    sessionMock.mockResolvedValue({ mode: "guest" });
    expect((await POST(request("POST", valid))).status).toBe(401);
    profileMock.mockRejectedValue(new Error("token"));
    sessionMock.mockResolvedValue({ mode: "oauth" });
    expect((await DELETE(request("DELETE"))).status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it("borra solo la copia de la cuenta y dice si hay nube disponible", async () => {
    expect((await DELETE(request("DELETE"))).status).toBe(200);
    expect(queries.at(-1)).toContain("DELETE FROM onda_music_sync WHERE spotify_user_id=");
    expect(await (await GET(request("GET"))).json()).toEqual({ available: true, authenticated: true });
    getDbMock.mockReturnValue(null);
    expect(await (await GET(request("GET"))).json()).toEqual({ available: false, authenticated: false });
    expect((await POST(request("POST", "{}"))).status).toBe(503);
  });
});
