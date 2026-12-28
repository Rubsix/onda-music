// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerRequestMock, verifyMock } = vi.hoisted(() => ({
  playerRequestMock: vi.fn(),
  verifyMock: vi.fn<(url: string) => Promise<void>>(async () => undefined),
}));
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
  lastPlayerJsUrl: () => null,
  playerSts: async () => null,
  shortErr: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  verifyAudioUrl: verifyMock,
}));

import { GET } from "./route";

let round = 0;
const ask = (query: string) => GET(new NextRequest(`https://onda.example/api/yt/audio?${query}`));

beforeEach(() => {
  round = 0;
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
  playerRequestMock.mockReset();
  verifyMock.mockReset();
  verifyMock.mockResolvedValue(undefined);
  playerRequestMock.mockImplementation(async () => {
    round++;
    const expire = Math.floor(Date.now() / 1000) + 6 * 3600;
    const format = (name: string, bitrate: number) => ({
      url: `https://rr1.googlevideo.com/${name}?expire=${expire}&n=${round}`, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate,
    });
    return { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: [format("alto", 130_000), format("bajo", 48_000)] } };
  });
});

afterEach(() => vi.unstubAllGlobals());

/** Solo responde VISIONOS y el enlace lleva la identidad con la que se pidió. */
function onlyVisionOs(reason = "Sign in to confirm you’re not a bot") {
  let identities = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("visitor_id")
    ? Response.json({ responseContext: { visitorData: `id${++identities}-${Math.random()}` } })
    : new Response("", { status: 503 })));
  playerRequestMock.mockImplementation(async (_id, client, _ms, _text, _sts, _pot, visitor) =>
    client.name !== "vis" || !visitor
      ? { playabilityStatus: { status: "LOGIN_REQUIRED", reason } }
      : { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: [
          { url: `https://rr1.googlevideo.com/a?clen=4000000&v=${visitor}`, mimeType: "audio/mp4", bitrate: 130_000 }] } });
  return () => identities;
}

describe("GET /api/yt/audio", () => {
  it("si la identidad da enlaces cortados, los pide una vez más con otra", async () => {
    const identities = onlyVisionOs();
    verifyMock.mockImplementation(async (url) => { if (url.includes("v=id1-")) throw new Error("verify403"); });
    const response = await ask("videoId=ddddddddddd&fresh=1");
    expect(response.status).toBe(200);
    expect((await response.json()).url).toContain("v=id2-");
    expect(identities()).toBe(2);

    // La buena se queda para la canción siguiente.
    expect((await (await ask("videoId=eeeeeeeeeee&fresh=1")).json()).url).toContain("v=id2-");
    expect(identities()).toBe(2);

    // Si todas cortan, no se insiste sin fin.
    verifyMock.mockImplementation(async () => { throw new Error("verify403"); });
    expect((await ask("videoId=fffffffffff&fresh=1")).status).toBe(502);
    expect(identities()).toBe(3);
  });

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

  it("con YOUTUBE_COOKIES reintenta con sesión y nunca devuelve la cookie", async () => {
    vi.stubEnv("YOUTUBE_COOKIES", "SAPISID=firma-secreta; __Secure-3PSID=sesion-secreta");
    try {
      playerRequestMock.mockImplementation(async (_id, client, _ms, _text, _sts, _pot, _visitor, auth) =>
        auth?.Authorization?.startsWith("SAPISIDHASH ") && client.name === "web"
          ? { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: [
              { url: "https://rr1.googlevideo.com/s?clen=4000000", mimeType: "audio/mp4", bitrate: 130_000 }] } }
          : { playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you’re not a bot" } });
      const ok = await ask("videoId=sssssssssss&fresh=1");
      expect(ok.status).toBe(200);
      expect((await ok.json()).via).toBe("plain+sesión");

      playerRequestMock.mockImplementation(async () => ({ playabilityStatus: { status: "LOGIN_REQUIRED", reason: "Sign in to confirm you’re not a bot" } }));
      const failed = await ask("videoId=ttttttttttt&fresh=1");
      const text = await failed.text();
      expect(failed.status).toBe(502);
      expect(text).toContain("configurada");
      expect(text).not.toContain("secreta");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
