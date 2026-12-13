import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, it, expect, vi } from "vitest";

function worker(hit?: Response) {
  const match = vi.fn(async () => hit?.clone());
  const fetch = vi.fn(async () => new Response("network"));
  const context = {
    self: { addEventListener: vi.fn(), location: { origin: "https://onda.example" } },
    caches: { open: vi.fn(async () => ({ match })) }, Response, fetch,
    parseRangeForTest: undefined as unknown, serveMediaForTest: undefined as unknown,
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8") + "\nglobalThis.parseRangeForTest = parseRange; globalThis.serveMediaForTest = serveMedia;", context);
  return { parse: context.parseRangeForTest as (header: string, total: number) => { start: number; end: number } | null,
    serve: context.serveMediaForTest as (request: Request) => Promise<Response>, fetch, match, context };
}
describe("seek de audio guardado", () => {
  it.each([["bytes=0-3", 10, 0, 3], ["bytes=2-", 10, 2, 9], ["bytes=-3", 10, 7, 9], ["bytes=-100", 10, 0, 9], ["bytes=4-99", 10, 4, 9]])("%s", (header, size, start, end) => {
    expect(worker().parse(String(header), Number(size))).toEqual({ start, end });
  });
  it.each(["bytes=10-", "bytes=5-2", "bytes=-0", "bytes=-", "bytes=0-1,4-5", "items=1-2", "bytes=999999999999999999999-"])("rechaza rango %s", (header) => {
    expect(worker().parse(header, 10)).toBeNull();
  });
  it("sirve el sufijo real del archivo sin llamar a internet", async () => {
    const w = worker(new Response("0123456789", { headers: { "Content-Type": "audio/mpeg" } }));
    const response = await w.serve(new Request("https://onda.example/offline-media/key", { headers: { Range: "bytes=-3" } }));
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(response.headers.get("content-length")).toBe("3");
    expect(await response.text()).toBe("789");
    expect(w.fetch).not.toHaveBeenCalled();
  });
  it("devuelve 416, no el archivo completo, para rangos fuera de los bytes", async () => {
    const response = await worker(new Response("0123")).serve(new Request("https://onda.example/offline-media/key", { headers: { Range: "bytes=4-" } }));
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */4");
  });
  it("usa la red cuando la canción no está descargada", async () => {
    const w = worker();
    expect(await (await w.serve(new Request("https://media.example/audio"))).text()).toBe("network");
    expect(w.fetch).toHaveBeenCalledTimes(1);
  });
  it("no conserva cachés de APIs con sesiones privadas", () => {
    const source = readFileSync("public/sw.js", "utf8");
    expect(source).not.toContain("netFirst(request, C_API");
    expect(source).toContain('url.pathname.indexOf("/offline-media/")');
  });
});
