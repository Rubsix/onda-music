// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { limitMock } = vi.hoisted(() => ({ limitMock: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: limitMock, rateLimitResponse: () => new Response("", { status: 429 }) }));

import { POST } from "./route";

const fetchMock = vi.fn<typeof fetch>();
const ask = (body: unknown) => POST(new NextRequest("https://onda.example/api/translate", { method: "POST", body: JSON.stringify(body) }));

describe("POST /api/translate", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    limitMock.mockReset().mockResolvedValue({ allowed: true });
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockImplementation(async (url) => {
      const line = new URL(String(url)).searchParams.get("q")!;
      return line.includes("falla") ? new Response("", { status: 500 }) : Response.json([[[`ES:${line}`]]]);
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("marca con null las líneas que no se pudieron traducir", async () => {
    const response = await ask({ lines: ["uno", "falla", "tres"], to: "es" });
    expect(await response.json()).toEqual({ ok: true, texts: ["ES:uno", null, "ES:tres"], translated: 2 });
  });

  it("si no se traduce nada lo dice, y no llama a Google sin líneas o sin permiso", async () => {
    expect((await ask({ lines: ["falla"] })).status).toBe(502);
    fetchMock.mockClear();
    expect((await ask({ lines: ["  ", 3] })).status).toBe(400);
    limitMock.mockResolvedValue({ allowed: false });
    expect((await ask({ lines: ["uno"] })).status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
