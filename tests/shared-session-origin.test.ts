// @vitest-environment node
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { limitMock } = vi.hoisted(() => ({ limitMock: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: limitMock,
  rateLimitResponse: () => new Response("rate limited", { status: 429 }),
}));

import { POST as jam } from "@/app/api/jam/route";
import { POST as party } from "@/app/api/wrapped-party/route";

type Handler = (request: NextRequest) => Promise<Response>;
const send = (handler: Handler, headers: Record<string, string>) =>
  handler(new NextRequest("https://onda.example/api/x", { method: "POST", headers, body: JSON.stringify({ action: "ninguna" }) }));

beforeEach(() => limitMock.mockClear());

describe.each<[string, Handler]>([["Jam", jam], ["Wrapped en grupo", party]])("origen de las acciones de %s", (_name, handler) => {
  it.each([
    ["otra web", { origin: "https://evil.example" }],
    ["una petición sin origen", {}],
    ["el origen de la app sin su marca", { origin: "https://onda.local" }],
  ])("rechaza %s antes de procesarla", async (_case, headers) => {
    expect((await send(handler, headers as Record<string, string>)).status).toBe(403);
    expect(limitMock).not.toHaveBeenCalled();
  });

  it.each([
    ["la web", { origin: "https://onda.example" }],
    ["la app Android", { origin: "https://onda.local", "x-onda-native": "1" }],
  ])("deja pasar a %s", async (_case, headers) => {
    const response = await send(handler, headers as Record<string, string>);
    expect(response.status).toBe(400);
    expect((await response.json()).reason).toBe("bad_action");
  });
});

it("el servicio de fondo de Android envía el origen y la marca en sus dos peticiones de Jam", () => {
  const service = readFileSync("android/app/src/main/java/app/onda/music/OndaPlaybackService.java", "utf8");
  const requests = service.split('new URL(backend + "/api/jam")').slice(1).map((part) => part.slice(0, 1200));
  expect(requests).toHaveLength(2);
  for (const request of requests) {
    expect(request).toContain('setRequestProperty("X-Onda-Native", "1")');
    expect(request).toContain('setRequestProperty("Origin", "https://onda.local")');
  }
});
