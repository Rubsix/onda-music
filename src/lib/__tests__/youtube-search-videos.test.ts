import { beforeEach, describe, expect, it, vi } from "vitest";

const { youtubeiSearchMock } = vi.hoisted(() => ({
  youtubeiSearchMock: vi.fn(async () => ({ results: [] })),
}));

vi.mock("youtubei.js", () => ({
  Innertube: { create: vi.fn(async () => ({ search: youtubeiSearchMock })) },
}));

import { searchYouTubeVideos } from "@/lib/youtube-server";

function videoResult(index: number) {
  const id = `VIDEO00000${index}`;
  return {
    videoRenderer: {
      videoId: id,
      title: { runs: [{ text: `Cuesta abajo Morat video ${index}` }] },
      ownerText: { runs: [{ text: "Morat" }] },
      lengthText: { simpleText: "3:20" },
      thumbnail: { thumbnails: [{ url: `https://img.youtube.test/video-${index}.jpg` }] },
    },
  };
}

const searchResults = {
  contents: Array.from({ length: 5 }, (_, index) => videoResult(index + 1)),
};

describe("búsqueda de videos de YouTube", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
        return { ok: true, json: async () => searchResults };
      }
      if (url.startsWith("https://www.youtube.com/results?")) {
        return {
          ok: true,
          text: async () => `<script>window["ytInitialData"] = ${JSON.stringify(searchResults)};</script>`,
        };
      }
      return { ok: false, text: async () => "" };
    }));
  });

  it("devuelve resultados reproducibles con sus títulos, canales e imágenes", async () => {
    const videos = await searchYouTubeVideos("Cuesta abajo Morat");
    expect(videos).toHaveLength(5);
    expect(videos[0]).toMatchObject({
      key: "yt:VIDEO000001",
      title: "Cuesta abajo Morat video 1",
      artists: [{ id: null, name: "Morat" }],
      image: "https://img.youtube.test/video-1.jpg",
      durationMs: 200_000,
      videoId: "VIDEO000001",
      source: "youtube",
    });
  });

  it("encuentra el video Feel It X Feel It en la búsqueda general sin filtros", async () => {
    const feelItVideo = {
      contents: [{
        itemSectionRenderer: {
          contents: [{
            videoRenderer: {
              videoId: "zNYBMZh6EhA",
              title: { runs: [{ text: "FEEL IT X FEEL IT (original speed) [D4VD]" }] },
              ownerText: { runs: [{ text: "Goathan" }] },
              lengthText: { simpleText: "2:42" },
              thumbnail: { thumbnails: [{ url: "https://img.youtube.test/feel-it-x-feel-it.jpg" }] },
            },
          }],
        },
      }],
    };
    const pageUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://www.youtube.com/results?")) {
        pageUrls.push(url);
        return {
          ok: true,
          text: async () => `<script>window["ytInitialData"] = ${JSON.stringify(feelItVideo)};</script>`,
        };
      }
      if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
        return { ok: true, json: async () => ({}) };
      }
      return { ok: false, text: async () => "" };
    }));

    const videos = await searchYouTubeVideos("feel it x feel it");

    expect(pageUrls.length).toBeGreaterThan(0);
    expect(pageUrls.every((url) => !url.includes("sp="))).toBe(true);
    expect(videos[0]).toMatchObject({
      key: "yt:zNYBMZh6EhA",
      title: "FEEL IT X FEEL IT (original speed) [D4VD]",
      artists: [{ id: null, name: "Goathan" }],
      image: "https://img.youtube.test/feel-it-x-feel-it.jpg",
      durationMs: 162_000,
      videoId: "zNYBMZh6EhA",
    });
  });

  it("simplifica consultas repetidas con x y encuentra videos por sus palabras únicas", async () => {
    const feelItResults = {
      contents: Array.from({ length: 5 }, (_, index) => ({
        videoRenderer: {
          videoId: `FEELVIDEO0${index + 1}`,
          title: { runs: [{ text: `Feel It ${index + 1}` }] },
          ownerText: { runs: [{ text: "Feel It" }] },
          lengthText: { simpleText: "3:20" },
          thumbnail: { thumbnails: [{ url: `https://img.youtube.test/feel-it-${index + 1}.jpg` }] },
        },
      })),
    };
    const queries: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) as { query?: string } : {};
        if (body.query) queries.push(body.query);
        return { ok: true, json: async () => body.query === "feel it compacttag" ? feelItResults : {} };
      }
      if (url.startsWith("https://www.youtube.com/results?")) {
        const query = new URL(url).searchParams.get("search_query");
        const html = query === "feel it compacttag"
          ? `<script>window["ytInitialData"] = ${JSON.stringify(feelItResults)};</script>`
          : "";
        return { ok: true, text: async () => html };
      }
      return { ok: false, text: async () => "" };
    }));

    const videos = await searchYouTubeVideos("feel it x feel it compacttag");

    expect(queries).toContain("feel it compacttag");
    expect(videos).toHaveLength(5);
    expect(videos[0]).toMatchObject({
      title: "Feel It 1",
      artists: [{ id: null, name: "Feel It" }],
      videoId: "FEELVIDEO01",
    });
  });
});
