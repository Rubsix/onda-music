// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkRateLimitMock, rateLimitResponseMock, resolveVideoMock, streamMailAudioMock } = vi.hoisted(() => ({
  checkRateLimitMock: vi.fn(async () => ({ allowed: true })),
  rateLimitResponseMock: vi.fn(() => new Response("rate limited", { status: 429 })),
  resolveVideoMock: vi.fn(async () => "lmnopqrstuv"),
  streamMailAudioMock: vi.fn<(videoId: string, range: string | null, retry?: boolean) => Promise<Response | null>>(async () => new Response("audio bytes", {
    status: 206,
    headers: {
      "Content-Type": "audio/mp4",
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes 0-10/11",
      "Content-Length": "11",
    },
  })),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: checkRateLimitMock,
  rateLimitResponse: rateLimitResponseMock,
}));
vi.mock("@/lib/youtube-server", () => ({ resolveVideo: resolveVideoMock }));
vi.mock("@/lib/mail-audio", () => ({ streamMailAudio: streamMailAudioMock }));

import { GET } from "./route";

const makeRequest = (query = "") => new NextRequest(
  `https://onda.example/api/wrapped/audio?t=Flower%20In%20A%20Hurricane&a=Justice&al=GTA%20VI&d=210000${query}`,
  { headers: { Range: "bytes=0-10" } },
);

beforeEach(() => {
  checkRateLimitMock.mockReset().mockResolvedValue({ allowed: true });
  rateLimitResponseMock.mockClear();
  resolveVideoMock.mockReset().mockResolvedValue("lmnopqrstuv");
  streamMailAudioMock.mockReset().mockImplementation(async () => new Response("audio bytes", {
    status: 206,
    headers: {
      "Content-Type": "audio/mp4",
      "Accept-Ranges": "bytes",
      "Content-Range": "bytes 0-10/11",
      "Content-Length": "11",
    },
  }));
});

describe("Wrapped server-side audio fallback", () => {
  it("proxies audio bytes and forwards the browser's Range request", async () => {
    const response = await GET(makeRequest("&videoId=abcdefghijk"));

    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/mp4");
    expect(response.headers.get("content-range")).toBe("bytes 0-10/11");
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(response.text()).resolves.toBe("audio bytes");
    expect(streamMailAudioMock).toHaveBeenCalledWith("abcdefghijk", "bytes=0-10", false);
    expect(resolveVideoMock).not.toHaveBeenCalled();
  });

  it("resolves an alternate candidate if the cached video has no playable audio", async () => {
    streamMailAudioMock
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(new Response("alternate audio", {
        status: 206,
        headers: { "Content-Type": "audio/mp4", "Content-Range": "bytes 0-15/16" },
      }));

    const response = await GET(makeRequest("&videoId=abcdefghijk"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenCalledWith(
      "Flower In A Hurricane", "Justice", 210_000, true, ["abcdefghijk"], "GTA VI",
    );
    expect(streamMailAudioMock).toHaveBeenNthCalledWith(2, "lmnopqrstuv", "bytes=0-10", true);
    await expect(response.text()).resolves.toBe("alternate audio");
  });

  it("retry omite todos los candidatos fallidos y busca una URL nueva", async () => {
    const response = await GET(makeRequest("&retry=1&exclude=abcdefghijk,zyxwvutsrqp"));

    expect(response.status).toBe(206);
    expect(resolveVideoMock).toHaveBeenCalledWith(
      "Flower In A Hurricane", "Justice", 210_000, true, ["abcdefghijk", "zyxwvutsrqp"], "GTA VI",
    );
    expect(streamMailAudioMock).toHaveBeenCalledWith("lmnopqrstuv", "bytes=0-10", true);
  });

  it("prueba hasta tres videos distintos antes de declarar que no hay audio", async () => {
    resolveVideoMock
      .mockResolvedValueOnce("abcdefghijk")
      .mockResolvedValueOnce("lmnopqrstuv")
      .mockResolvedValueOnce("wxyzABCDEFg");
    streamMailAudioMock.mockResolvedValue(null);

    const response = await GET(makeRequest("&retry=1"));

    expect(response.status).toBe(502);
    expect(resolveVideoMock).toHaveBeenNthCalledWith(
      1, "Flower In A Hurricane", "Justice", 210_000, true, [], "GTA VI",
    );
    expect(resolveVideoMock).toHaveBeenNthCalledWith(
      2, "Flower In A Hurricane", "Justice", 210_000, true, ["abcdefghijk"], "GTA VI",
    );
    expect(resolveVideoMock).toHaveBeenNthCalledWith(
      3, "Flower In A Hurricane", "Justice", 210_000, true, ["abcdefghijk", "lmnopqrstuv"], "GTA VI",
    );
    expect(streamMailAudioMock.mock.calls.map(([videoId]) => videoId)).toEqual([
      "abcdefghijk", "lmnopqrstuv", "wxyzABCDEFg",
    ]);
  });

  it("rejects malformed video IDs and limits requests before contacting providers", async () => {
    const badId = await GET(makeRequest("&videoId=bad"));
    expect(badId.status).toBe(400);
    expect(checkRateLimitMock).not.toHaveBeenCalled();

    checkRateLimitMock.mockResolvedValueOnce({ allowed: false });
    const limited = await GET(makeRequest());
    expect(limited.status).toBe(429);
    expect(rateLimitResponseMock).toHaveBeenCalledOnce();
    expect(resolveVideoMock).not.toHaveBeenCalled();
    expect(streamMailAudioMock).not.toHaveBeenCalled();
  });
});
