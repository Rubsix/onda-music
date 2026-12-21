// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWebPlayerToken } from "@/lib/spotui-engine";

let tokenRequests: string[] = [];

beforeEach(() => {
  tokenRequests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
    if (!String(url).includes("totp=")) return new Response("", { status: 503 });
    const cookie = (init?.headers as Record<string, string> | undefined)?.Cookie ?? "";
    tokenRequests.push(cookie);
    return Response.json({
      accessToken: `token-de-${cookie}`,
      accessTokenExpirationTimestampMs: Date.now() + 3600_000,
      isAnonymous: !cookie,
    });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("caché de tokens de Spotify", () => {
  it("dos sesiones que solo difieren en el centro no comparten token", async () => {
    const session = (middle: string) => `${"A".repeat(24)}${middle}${"Z".repeat(12)}`;
    const first = await fetchWebPlayerToken(session("uno"));
    const second = await fetchWebPlayerToken(session("dos"));
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(tokenRequests).toHaveLength(2);
    expect((await fetchWebPlayerToken(session("uno"))).accessToken).toBe(first.accessToken);
    expect(tokenRequests).toHaveLength(2);
  });

  it("no crece sin límite: al llenarse suelta las sesiones más antiguas", async () => {
    await fetchWebPlayerToken("sesion-antigua");
    for (let i = 0; i < 500; i++) await fetchWebPlayerToken(`sesion-${i}`);
    const before = tokenRequests.length;
    await fetchWebPlayerToken("sesion-499");
    expect(tokenRequests).toHaveLength(before);
    await fetchWebPlayerToken("sesion-antigua");
    expect(tokenRequests).toHaveLength(before + 1);
  });
});
