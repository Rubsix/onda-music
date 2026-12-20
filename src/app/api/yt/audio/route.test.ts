// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { playerRequestMock } = vi.hoisted(() => ({ playerRequestMock: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
  rateLimitResponse: () => new Response("rate limited", { status: 429 }),
}));
vi.mock("@/lib/innertube", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/innertube")>()),
  playerRequest: playerRequestMock,
}));
vi.mock("@/lib/sigdecipher", () => ({
  decipherCipher: vi.fn(),
  playerJsUrl: () => null,
  playerSts: async () => null,
  shortErr: (error: unknown) => String(error),
  verifyAudioUrl: async () => undefined,
}));

import { GET } from "./route";

let round = 0;
const ask = (query: string) => GET(new NextRequest(`https://onda.example/api/yt/audio?${query}`));

beforeEach(() => {
  round = 0;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
  playerRequestMock.mockReset();
  playerRequestMock.mockImplementation(async () => {
    round++;
    const expire = Math.floor(Date.now() / 1000) + 6 * 3600;
    const format = (name: string, bitrate: number) => ({
      url: `https://rr1.googlevideo.com/${name}?expire=${expire}&n=${round}`, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate,
    });
    return { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: [format("alto", 130_000), format("bajo", 48_000)] } };
  });
});

describe("GET /api/yt/audio", () => {
  it("fresh=1 vuelve a pedir el enlace y no lo deja en la CDN", async () => {
    const first = await (await ask("videoId=aaaaaaaaaaa")).json();
    const calls = playerRequestMock.mock.calls.length;
    const repeated = await ask("videoId=aaaaaaaaaaa");
    expect(await repeated.json()).toEqual(first);
    expect(repeated.headers.get("cache-control")).toMatch(/^public, s-maxage=\d+$/);
    expect(playerRequestMock.mock.calls.length).toBe(calls);

    const fresh = await ask("videoId=aaaaaaaaaaa&fresh=1");
    expect(playerRequestMock.mock.calls.length).toBeGreaterThan(calls);
    expect(fresh.headers.get("cache-control")).toBe("no-store");
    expect((await fresh.json()).url).not.toBe(first.url);
  });

  it("entrega la calidad que pide la descarga", async () => {
    expect((await (await ask("videoId=bbbbbbbbbbb&quality=low")).json()).url).toContain("/bajo");
    expect((await (await ask("videoId=bbbbbbbbbbb&quality=high")).json()).url).toContain("/alto");
  });
});
