// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const item = (videoId: string) => ({
  playlistPanelVideoRenderer: {
    videoId,
    title: { runs: [{ text: "Otra canción" }] },
    longBylineText: { runs: [{ text: "Artista" }] },
    shortBylineText: { runs: [{ text: "Artista" }] },
    lengthText: { runs: [{ text: "3:20" }] },
  },
});
const youtube = (...items: unknown[]) => new Response(JSON.stringify({ contents: items }), { status: 200 });

describe("GET /api/yt/radio", () => {
  const fetchMock = vi.fn<typeof fetch>();
  let ask: (query: string) => Promise<Response>;

  beforeEach(async () => {
    vi.resetModules();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("./route");
    ask = (query) => GET(new NextRequest(`https://onda.test/api/yt/radio?${query}`));
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["", "&kind=videos"])("no guarda una lista vacía y vuelve a preguntar (%s)", async (kind) => {
    fetchMock.mockImplementation(async () => youtube());
    const empty = await ask(`v=aaaaaaaaaaa${kind}`);
    expect((await empty.json()).tracks).toEqual([]);
    expect(empty.headers.get("cache-control")).toBe("no-store");

    fetchMock.mockImplementation(async () => youtube(item("bbbbbbbbbbb")));
    const full = await ask(`v=aaaaaaaaaaa${kind}`);
    expect((await full.json()).tracks.map((track: { videoId: string }) => track.videoId)).toEqual(["bbbbbbbbbbb"]);
    expect(full.headers.get("cache-control")).toContain("s-maxage=3600");
  });

  it("un fallo de YouTube tampoco se guarda", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 500 }));
    expect((await ask("v=aaaaaaaaaaa")).headers.get("cache-control")).toBe("no-store");
  });

  it("rechaza un identificador inválido sin llamar a YouTube", async () => {
    expect((await ask("v=corto")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
