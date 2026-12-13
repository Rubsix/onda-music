// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const { lookupMock, previewUrlMock } = vi.hoisted(() => ({
  lookupMock: vi.fn(async () => ({ title: "Título secreto", artist: "Artista secreto", durationMs: 180_000, audioMode: "youtube" as const })),
  previewUrlMock: vi.fn(async () => "https://audius-content-1.figment.io/tracks/preview"),
}));
vi.mock("@/lib/mail-store", () => ({ getMailPreviewLookup: lookupMock }));
vi.mock("@/lib/audius-preview", () => ({
  resolveAudiusPreviewUrl: previewUrlMock,
  isAllowedAudiusStreamUrl: (value: string) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname.endsWith(".figment.io");
    } catch {
      return false;
    }
  },
}));

import { GET, HEAD } from "./route";

afterEach(() => {
  vi.unstubAllGlobals();
  lookupMock.mockClear();
  previewUrlMock.mockClear();
});

describe("mail preview audio proxy", () => {
  it("HEAD comprueba que exista una muestra sin enviar el audio", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const request = new NextRequest("https://onda.example/api/mail/preview?code=ABC123", { method: "HEAD" });
    const response = await HEAD(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    await expect(response.text()).resolves.toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams only audio bytes, forwards Range, and never returns track metadata", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("range")).toBe("bytes=0-1023");
      return new Response("audio sample", {
        status: 206,
        headers: {
          "Content-Type": "audio/mpeg",
          "Accept-Ranges": "bytes",
          "Content-Range": "bytes 0-11/12",
          "Content-Length": "12",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const request = new NextRequest("https://onda.example/api/mail/preview?code=ABC123", {
      headers: { Range: "bytes=0-1023" },
    });
    const response = await GET(request);

    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-range")).toBe("bytes 0-11/12");
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.text();
    expect(body).toBe("audio sample");
    expect(body).not.toContain("Título secreto");
    expect(lookupMock).toHaveBeenCalledWith("ABC123", 0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks redirects away from Audius media hosts", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://example.com/secret.mp3" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const request = new NextRequest("https://onda.example/api/mail/preview?code=ABC123");
    const response = await GET(request);

    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(response.text()).resolves.not.toContain("Título secreto");
  });
});
