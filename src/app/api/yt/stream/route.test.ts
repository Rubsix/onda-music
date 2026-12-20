// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkRateLimitMock } = vi.hoisted(() => ({ checkRateLimitMock: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: checkRateLimitMock,
  rateLimitResponse: () => new Response("rate limited", { status: 429 }),
}));
vi.mock("@/lib/piped", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/piped")>()),
  getLiveInstances: async () => ["https://piped.example"],
}));

import { GET } from "./route";

let calls = 0;
const ask = (query: string) => GET(new NextRequest(`https://onda.example/api/yt/stream?${query}`));

beforeEach(() => {
  calls = 0;
  checkRateLimitMock.mockResolvedValue({ allowed: true });
  vi.stubGlobal("fetch", vi.fn(async () => {
    calls++;
    const expire = Math.floor(Date.now() / 1000) + 6 * 3600;
    const stream = (name: string, bitrate: number) => ({
      url: `https://piped.example/${name}?expire=${expire}&n=${calls}`, mimeType: "audio/mp4", bitrate,
    });
    return Response.json({ audioStreams: [stream("alto", 130_000), stream("bajo", 48_000)] });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("GET /api/yt/stream", () => {
  it("reutiliza el enlace mientras sirve, pero fresh=1 saca otro y no deja copia en la CDN", async () => {
    const first = await (await ask("videoId=aaaaaaaaaaa")).json();
    expect(await (await ask("videoId=aaaaaaaaaaa")).json()).toEqual(first);
    expect(calls).toBe(1);

    const fresh = await ask("videoId=aaaaaaaaaaa&fresh=1");
    expect(calls).toBe(2);
    expect(fresh.headers.get("cache-control")).toBe("no-store");
    expect((await fresh.json()).url).not.toBe(first.url);
  });

  it("entrega la calidad que pide la descarga", async () => {
    expect((await (await ask("videoId=bbbbbbbbbbb&quality=low")).json()).url).toContain("/bajo");
    expect((await (await ask("videoId=bbbbbbbbbbb&quality=high")).json()).url).toContain("/alto");
  });

  it("respeta el límite de peticiones y rechaza un id mal formado", async () => {
    expect((await ask("videoId=corto")).status).toBe(400);
    checkRateLimitMock.mockResolvedValue({ allowed: false });
    expect((await ask("videoId=ccccccccccc&fresh=1")).status).toBe(429);
    expect(calls).toBe(0);
  });
});
