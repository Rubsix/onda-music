// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { resolveVideoMock, checkRateLimitMock, rateLimitResponseMock } = vi.hoisted(() => ({
  resolveVideoMock: vi.fn(async () => "zyxwvutsrqp"),
  checkRateLimitMock: vi.fn(async () => ({ allowed: true })),
  rateLimitResponseMock: vi.fn(() => new Response("rate limited", { status: 429 })),
}));

vi.mock("@/lib/youtube-server", () => ({ resolveVideo: resolveVideoMock }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: checkRateLimitMock,
  rateLimitResponse: rateLimitResponseMock,
}));

import { GET } from "./route";

beforeEach(() => {
  resolveVideoMock.mockClear();
  checkRateLimitMock.mockClear();
  rateLimitResponseMock.mockClear();
});

describe("YouTube resolve retry", () => {
  it("pasa el video fallido al resolver para buscar una alternativa", async () => {
    const request = new NextRequest(
      "https://onda.example/api/yt/resolve?t=Cuesta%20abajo&a=Morat&al=Lados%20B&d=200000&retry=1&exclude=abcdefghijk",
    );

    const response = await GET(request);

    expect(response.status).toBe(200);
    expect(resolveVideoMock).toHaveBeenCalledWith("Cuesta abajo", "Morat", 200_000, true, "abcdefghijk", "Lados B");
  });

  it("rechaza un ID de exclusión mal formado", async () => {
    const response = await GET(new NextRequest(
      "https://onda.example/api/yt/resolve?t=Cancion&exclude=bad",
    ));

    expect(response.status).toBe(400);
    expect(resolveVideoMock).not.toHaveBeenCalled();
  });
});
