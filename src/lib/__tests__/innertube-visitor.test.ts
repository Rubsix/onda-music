// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visClient } from "@/lib/innertube";
import { forgetVisitorData, visitorDataFor } from "@/lib/innertube-visitor";
import { verifyAudioUrl } from "@/lib/sigdecipher";

let asked = 0;
beforeEach(() => {
  asked = 0;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ responseContext: { visitorData: `identidad-${++asked}` } })));
});
afterEach(() => vi.unstubAllGlobals());

describe("identidad de YouTube en el servidor", () => {
  it("se reutiliza una hora y solo se suelta la que falló", async () => {
    const now = Date.now();
    const first = await visitorDataFor(visClient(), now);
    expect(await visitorDataFor(visClient(), now + 1000)).toBe(first);
    expect(asked).toBe(1);

    forgetVisitorData("otra-identidad");
    expect(await visitorDataFor(visClient(), now + 1000)).toBe(first);

    forgetVisitorData(first);
    const second = await visitorDataFor(visClient(), now + 2000);
    expect(second).not.toBe(first);
    expect(await visitorDataFor(visClient(), now + 2000 + 3600_000)).not.toBe(second);
    forgetVisitorData(`identidad-${asked}`);
  });

  it("sin respuesta de YouTube devuelve null y no interrumpe la petición", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("sin red"); }));
    expect(await visitorDataFor(visClient())).toBeNull();
  });
});

describe("comprobación del enlace", () => {
  it("pide el último byte, que es el que delata un enlace cortado", async () => {
    const ranges: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const range = (init.headers as Record<string, string>).Range;
      ranges.push(range);
      return new Response("", { status: range === "bytes=0-0" ? 206 : 403 });
    }));
    await expect(verifyAudioUrl("https://rr1.googlevideo.com/a?clen=4000000")).rejects.toThrow("verify403");
    await expect(verifyAudioUrl("https://rr1.googlevideo.com/a")).resolves.toBeUndefined();
    expect(ranges).toEqual(["bytes=3999999-3999999", "bytes=0-0"]);
  });
});
