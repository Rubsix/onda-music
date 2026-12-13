// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { lookupMock, getAudioMock, normalizeUrlMock, resolveVideoMock, streamMailAudioMock } = vi.hoisted(() => ({
  lookupMock: vi.fn<() => Promise<{
    title: string;
    artist: string;
    durationMs: number;
    videoId: string | null;
    audioMode: "youtube" | "upload" | "url";
  } | null>>(async () => ({
    title: "Título secreto",
    artist: "Artista secreto",
    durationMs: 180_000,
    videoId: "abcdefghijk",
    audioMode: "youtube",
  })),
  getAudioMock: vi.fn(async () => null as {
    audioMode: "youtube" | "upload" | "url";
    audioUrl: string | null;
    audioData: Uint8Array | null;
    audioContentType: string | null;
  } | null),
  normalizeUrlMock: vi.fn((url: string) => url.startsWith("https://") ? new URL(url).toString() : null),
  resolveVideoMock: vi.fn<() => Promise<string | null>>(async () => "abcdefghijk"),
  streamMailAudioMock: vi.fn(async () => new Response("audio sample", {
    status: 206,
    headers: {
      "Content-Type": "audio/mp4",
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes 0-11/12",
      "Content-Length": "12",
    },
  })),
}));
vi.mock("@/lib/mail-store", () => ({
  getMailPreviewLookup: lookupMock,
  getMailAudioAsset: getAudioMock,
  normalizeMailAudioUrl: normalizeUrlMock,
}));
vi.mock("@/lib/youtube-server", () => ({ resolveVideo: resolveVideoMock }));
vi.mock("@/lib/mail-audio", () => ({ streamMailAudio: streamMailAudioMock }));

import { GET } from "./route";

beforeEach(() => {
  lookupMock.mockClear();
  getAudioMock.mockReset();
  getAudioMock.mockResolvedValue(null);
  normalizeUrlMock.mockClear();
  resolveVideoMock.mockClear();
  streamMailAudioMock.mockClear();
  lookupMock.mockResolvedValue({
    title: "Título secreto",
    artist: "Artista secreto",
    durationMs: 180_000,
    videoId: "abcdefghijk",
    audioMode: "youtube",
  });
  resolveVideoMock.mockResolvedValue("abcdefghijk");
  streamMailAudioMock.mockImplementation(async () => new Response("audio sample", {
    status: 206,
    headers: {
      "Content-Type": "audio/mp4",
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes 0-11/12",
      "Content-Length": "12",
    },
  }));
});

afterEach(() => vi.restoreAllMocks());

describe("mail audio route", () => {
  it("streams YouTube audio and forwards Range to the server proxy", async () => {
    const request = new NextRequest("https://onda.example/api/mail/audio?code=ABC123", {
      headers: { Range: "bytes=0-1023" },
    });
    const response = await GET(request);

    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(response.headers.get("content-range")).toBe("bytes 0-11/12");
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.text()).resolves.toBe("audio sample");
    expect(lookupMock).toHaveBeenCalledWith("ABC123", 0);
    expect(streamMailAudioMock).toHaveBeenCalledWith("abcdefghijk", "bytes=0-1023", false);
    expect(getAudioMock).not.toHaveBeenCalled();
  });

  it("resuelve el video en privado cuando la dedicatoria aún no guarda videoId", async () => {
    lookupMock.mockResolvedValueOnce({
      title: "Título secreto",
      artist: "Artista secreto",
      durationMs: 180_000,
      videoId: null,
      audioMode: "youtube",
    });
    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenCalledWith("Título secreto", "Artista secreto", 180_000, false);
    expect(streamMailAudioMock).toHaveBeenCalledWith("abcdefghijk", null, false);
    await expect(response.text()).resolves.toBe("audio sample");
  });

  it("reintenta una búsqueda transitoria antes de declarar una pista inaccesible", async () => {
    lookupMock.mockResolvedValueOnce({
      title: "Título secreto",
      artist: "Artista secreto",
      durationMs: 180_000,
      videoId: null,
      audioMode: "youtube",
    });
    resolveVideoMock.mockResolvedValueOnce(null).mockResolvedValueOnce("zzzzzzzzzzz");
    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenNthCalledWith(1, "Título secreto", "Artista secreto", 180_000, false);
    expect(resolveVideoMock).toHaveBeenNthCalledWith(2, "Título secreto", "Artista secreto", 180_000, true);
    expect(streamMailAudioMock).toHaveBeenCalledWith("zzzzzzzzzzz", null, false);
  });

  it("solicita una fuente alternativa y reintenta la reproducción", async () => {
    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123&retry=1"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenCalledWith("Título secreto", "Artista secreto", 180_000, true, "abcdefghijk");
    expect(streamMailAudioMock).toHaveBeenCalledWith("abcdefghijk", null, true);
  });

  it("omite la caché negativa al reintentar una resolución de video", async () => {
    lookupMock.mockResolvedValueOnce({
      title: "Título secreto",
      artist: "Artista secreto",
      durationMs: 180_000,
      videoId: null,
      audioMode: "youtube",
    });
    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123&retry=1"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenCalledWith("Título secreto", "Artista secreto", 180_000, true);
    expect(streamMailAudioMock).toHaveBeenCalledWith("abcdefghijk", null, true);
  });

  it("sirve bytes de archivos subidos con soporte de Range", async () => {
    lookupMock.mockResolvedValueOnce({
      title: "Audio personalizado",
      artist: "Desconocido",
      durationMs: 0,
      videoId: null,
      audioMode: "upload",
    });
    getAudioMock.mockResolvedValueOnce({
      audioMode: "upload",
      audioUrl: null,
      audioData: new Uint8Array([10, 20, 30, 40, 50]),
      audioContentType: "audio/mpeg",
    });

    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123", {
      headers: { Range: "bytes=1-3" },
    }));
    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-range")).toBe("bytes 1-3/5");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([20, 30, 40]);
    expect(streamMailAudioMock).not.toHaveBeenCalled();
  });

  it("redirige a un enlace HTTPS directo sin descargarlo en el servidor", async () => {
    lookupMock.mockResolvedValueOnce({
      title: "Audio personalizado",
      artist: "Desconocido",
      durationMs: 0,
      videoId: null,
      audioMode: "url",
    });
    getAudioMock.mockResolvedValueOnce({
      audioMode: "url",
      audioUrl: "https://cdn.example.com/audio.mp3?token=secret",
      audioData: null,
      audioContentType: null,
    });

    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://cdn.example.com/audio.mp3?token=secret");
    expect(streamMailAudioMock).not.toHaveBeenCalled();
  });

  it("no inicia la resolución si el código no existe", async () => {
    lookupMock.mockResolvedValueOnce(null);
    const response = await GET(new NextRequest("https://onda.example/api/mail/audio?code=ABC123"));

    expect(response.status).toBe(404);
    expect(streamMailAudioMock).not.toHaveBeenCalled();
  });
});
