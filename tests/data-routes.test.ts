// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { limitMock, sessionMock, lyricsMock, getDbMock } = vi.hoisted(() => ({
  limitMock: vi.fn(), sessionMock: vi.fn(), lyricsMock: vi.fn(), getDbMock: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: limitMock, rateLimitResponse: () => new Response("", { status: 429 }) }));
vi.mock("@/lib/spotui-engine", () => ({ resolveSpotuiSession: sessionMock, spotuiGetLyrics: lyricsMock }));
vi.mock("@/db", () => ({ getDb: getDbMock }));

import { GET as health } from "@/app/api/health/route";
import { GET as weather } from "@/app/api/lab/weather/route";
import { GET as lyrics } from "@/app/api/lyrics/route";
import { GET as recognition, POST as recognize } from "@/app/api/recognize/route";

const fetchMock = vi.fn<typeof fetch>();
const SPOTIFY_ID = "4iV5W9uYEdYUVa79Axb7Rh";
const TOKEN = "clave-audd-de-prueba";

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  limitMock.mockReset().mockResolvedValue({ allowed: true });
  sessionMock.mockReset().mockResolvedValue({ token: "sesion" });
  lyricsMock.mockReset().mockRejectedValue(new Error("sin letra"));
  getDbMock.mockReset().mockReturnValue(null);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("GET /api/lyrics", () => {
  const ask = (query: Record<string, string>) => lyrics(new NextRequest(`https://onda.example/api/lyrics?${new URLSearchParams(query)}`));
  const track = { title: "Inevitable", artist: "Shakira", album: "Disco", duration: "192.6" };

  it("usa la letra de Spotify y, si no hay, la pública", async () => {
    lyricsMock.mockResolvedValueOnce({ synced: true, lines: [{ startMs: 0, words: "Spotify" }] });
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toMatchObject({ provider: "Spotify", synced: true });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(Response.json({ syncedLyrics: "[00:01.50]Hola", plainLyrics: "Hola" }));
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toMatchObject({ provider: "LRCLIB", synced: true, lines: [{ startMs: 1500, words: "Hola" }] });
    expect(Object.fromEntries(new URL(String(fetchMock.mock.calls[0][0])).searchParams)).toEqual({
      track_name: "Inevitable", artist_name: "Shakira", album_name: "Disco", duration: "193",
    });
  });

  it("si Spotify solo tiene texto, busca los tiempos y nunca pierde ese texto", async () => {
    lyricsMock.mockResolvedValue({ synced: false, lines: [{ startMs: 0, words: "Texto" }] });
    const plain = { provider: "Spotify", synced: false, lines: [{ startMs: 0, words: "Texto" }] };
    fetchMock.mockResolvedValueOnce(Response.json({ syncedLyrics: "[00:01.50]Hola" }));
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toMatchObject({ provider: "LRCLIB", synced: true });
    fetchMock.mockResolvedValueOnce(Response.json({ plainLyrics: "Otro texto" }));
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toEqual(plain);
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toEqual(plain);
    fetchMock.mockRejectedValueOnce(new Error("sin red"));
    expect(await (await ask({ ...track, id: SPOTIFY_ID })).json()).toEqual(plain);
    // Sin duración no se puede saber si los tiempos son de esta versión.
    fetchMock.mockClear();
    expect(await (await ask({ ...track, duration: "0", id: SPOTIFY_ID })).json()).toEqual(plain);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("acepta letra sin tiempos, y responde 404 si no hay ninguna", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ plainLyrics: "Uno\n\nDos" }));
    expect(await (await ask(track)).json()).toMatchObject({ synced: false, lines: [{ words: "Uno" }, { words: "Dos" }] });
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    expect((await ask(track)).status).toBe(404);
    expect((await ask({ title: "Sin artista" })).status).toBe(400);
  });
});

describe("/api/recognize", () => {
  const send = (file?: Blob) => {
    const form = new FormData();
    if (file) form.set("file", file, "muestra.webm");
    return recognize(new NextRequest("https://onda.example/api/recognize", { method: "POST", body: form }));
  };
  const sample = (type = "audio/webm") => new Blob(["audio"], { type });

  it("devuelve la canción sin la clave del proveedor", async () => {
    vi.stubEnv("AUDD_API_TOKEN", TOKEN);
    fetchMock.mockResolvedValue(Response.json({ status: "success", result: { title: "Inevitable", artist: "Shakira", spotify: { id: SPOTIFY_ID } } }));
    const text = await (await send(sample())).text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, song: { title: "Inevitable", spotifyTrackId: SPOTIFY_ID } });
    expect((fetchMock.mock.calls[0][1]?.body as FormData).get("api_token")).toBe(TOKEN);
    expect(text).not.toContain(TOKEN);
    expect(await (await recognition()).json()).toEqual({ ok: true, enabled: true });
  });

  it("no llama al proveedor sin clave, sin permiso o sin un audio válido", async () => {
    vi.stubEnv("AUDD_API_TOKEN", "");
    expect((await send(sample())).status).toBe(503);
    vi.stubEnv("AUDD_API_TOKEN", TOKEN);
    expect((await send()).status).toBe(400);
    expect((await send(sample("text/html"))).status).toBe(415);
    limitMock.mockResolvedValue({ allowed: false });
    expect((await send(sample())).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("distingue entre no reconocer la canción y que falle el proveedor", async () => {
    vi.stubEnv("AUDD_API_TOKEN", TOKEN);
    fetchMock.mockResolvedValueOnce(Response.json({ status: "success", result: null }));
    expect((await send(sample())).status).toBe(404);
    fetchMock.mockResolvedValueOnce(Response.json({ status: "error" }));
    expect((await send(sample())).status).toBe(502);
    fetchMock.mockRejectedValueOnce(new Error("sin red"));
    expect((await send(sample())).status).toBe(502);
  });
});

describe("GET /api/lab/weather", () => {
  const ask = (headers: Record<string, string>) => weather(new NextRequest("https://onda.example/api/lab/weather", { headers }));
  const here = { "x-vercel-ip-latitude": "4.6097", "x-vercel-ip-longitude": "-74.0817", "x-vercel-ip-city": "Bogot%C3%A1" };

  it("usa la ciudad aproximada y no la deja en cachés compartidas", async () => {
    fetchMock.mockResolvedValue(Response.json({ current: { temperature_2m: 14.4, weather_code: 61, is_day: 1 } }));
    const response = await ask(here);
    expect(await response.json()).toMatchObject({ city: "Bogotá", temperature: 14, mood: { id: "lluvia" } });
    expect(String(fetchMock.mock.calls[0][0])).toContain("latitude=4.61&longitude=-74.08&");
    expect(response.headers.get("cache-control")).toContain("private");
  });

  it("sin ubicación no inventa una, y no guarda un fallo del servicio", async () => {
    expect((await ask({})).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(Response.json({ current: {} }));
    const failed = await ask(here);
    expect(failed.status).toBe(502);
    expect(failed.headers.get("cache-control")).toBe("no-store");
  });
});

it("GET /api/health funciona sin base de datos y avisa si la que hay falla", async () => {
  expect(await (await health()).json()).toEqual({ ok: true, db: "disabled" });
  getDbMock.mockReturnValue({ execute: async () => undefined });
  expect(await (await health()).json()).toEqual({ ok: true, db: "ok" });
  getDbMock.mockReturnValue({ execute: async () => { throw new Error("postgres://usuario:clave@servidor"); } });
  const failed = await health();
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain("clave");
});
