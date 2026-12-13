import { afterEach, describe, expect, it, vi } from "vitest";

const { innertubeCreateMock, innertubeSearchMock } = vi.hoisted(() => {
  const search = vi.fn();
  return {
    innertubeSearchMock: search,
    innertubeCreateMock: vi.fn(async () => ({ search })),
  };
});
vi.mock("youtubei.js", () => ({ Innertube: { create: innertubeCreateMock } }));

import { searchQueryVariants, searchYouTubeTracks } from "@/lib/youtube-server";

function ytMusicSearchResult(videoId: string) {
  return {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: {
                                      runs: [
                                        {
                                          text: "Cuesta abajo",
                                          navigationEndpoint: { watchEndpoint: { videoId } },
                                        },
                                      ],
                                    },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: {
                                      runs: [
                                        {
                                          text: "Morat",
                                          navigationEndpoint: {
                                            browseEndpoint: {
                                              browseId: "UCmorat",
                                              browseEndpointContextSupportedConfigs: {
                                                browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ARTIST" },
                                              },
                                            },
                                          },
                                        },
                                        { text: " • " },
                                        {
                                          text: "Lados B",
                                          navigationEndpoint: {
                                            browseEndpoint: {
                                              browseId: "MPREalbum",
                                              browseEndpointContextSupportedConfigs: {
                                                browseEndpointContextMusicConfig: { pageType: "MUSIC_PAGE_TYPE_ALBUM" },
                                              },
                                            },
                                          },
                                        },
                                        { text: " • " },
                                        { text: "3:20" },
                                      ],
                                    },
                                  },
                                },
                              ],
                              thumbnail: {
                                musicThumbnailRenderer: {
                                  thumbnail: { thumbnails: [{ url: "https://img.youtube.test/cuesta.jpg" }] },
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
}

function ytWebSearchResult(videoId: string) {
  return {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            itemSectionRenderer: {
              contents: [
                {
                  videoRenderer: {
                    videoId,
                    title: { runs: [{ text: "Cuesta abajo" }] },
                    ownerText: { runs: [{ text: "Morat" }] },
                    lengthText: { simpleText: "3:20" },
                    thumbnail: { thumbnails: [{ url: "https://img.youtube.test/web-cuesta.jpg" }] },
                  },
                },
              ],
            },
          },
        ],
      },
    },
  };
}

describe("searchYouTubeTracks", () => {
  it("prueba el orden inverso cuando la búsqueda viene como artista - canción", () => {
    expect(searchQueryVariants("Morat - Cuesta abajo")).toEqual([
      "Morat - Cuesta abajo",
      "Cuesta abajo Morat",
    ]);
  });

  it("simplifica títulos repetidos separados por x para ampliar la búsqueda", () => {
    expect(searchQueryVariants("feel it x feel it")).toEqual([
      "feel it x feel it",
      "feel it",
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    innertubeSearchMock.mockReset();
  });

  it("convierte resultados de YouTube Music en pistas reproducibles con su videoId", async () => {
    const videoId = "CuestaAbajo";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
          return { ok: true, json: async () => ytMusicSearchResult(videoId) };
        }
        return { ok: true, text: async () => "" };
      }),
    );

    const tracks = await searchYouTubeTracks("morat cuesta abajo test-feature");

    expect(tracks[0]).toMatchObject({
      key: `yt:${videoId}`,
      spotifyId: null,
      uri: null,
      title: "Cuesta abajo",
      artists: [{ id: null, name: "Morat" }],
      album: { id: null, name: "Lados B" },
      image: "https://img.youtube.test/cuesta.jpg",
      durationMs: 200_000,
      videoId,
      source: "youtube",
    });
  });

  it("comparte una búsqueda en curso entre el autocomplete y la vista", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
        return { ok: true, json: async () => ytMusicSearchResult("InFlight001") };
      }
      return { ok: true, text: async () => "" };
    });
    vi.stubGlobal("fetch", fetchMock);

    const [autocompleteTracks, pageTracks] = await Promise.all([
      searchYouTubeTracks("morat cuesta abajo inflight-check"),
      searchYouTubeTracks("morat cuesta abajo inflight-check"),
    ]);

    expect(autocompleteTracks).toEqual(pageTracks);
    expect(autocompleteTracks[0]).toMatchObject({ title: "Cuesta abajo", source: "youtube" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("parsea ytInitialData asignado a window y muestra el título real del video", async () => {
    const videoId = "WebCuesta11";
    const html = `<script>window["ytInitialData"] = ${JSON.stringify(ytWebSearchResult(videoId))};</script>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
          return { ok: true, json: async () => ({}) };
        }
        return { ok: true, text: async () => html };
      }),
    );

    const tracks = await searchYouTubeTracks("Cuesta abajo de Morat scrape-test");

    expect(tracks[0]).toMatchObject({
      key: `yt:${videoId}`,
      title: "Cuesta abajo",
      artists: [{ id: null, name: "Morat" }],
      durationMs: 200_000,
      image: "https://img.youtube.test/web-cuesta.jpg",
      source: "youtube",
    });
  });

  it("reintenta quitando palabras de enlace del query para encontrar el tema", async () => {
    const searchedQueries = new Set<string>();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
          const body = typeof init?.body === "string" ? JSON.parse(init.body) as { query?: string } : {};
          if (body.query) searchedQueries.add(body.query);
          return {
            ok: true,
            json: async () => body.query === "Cuesta abajo Morat"
              ? ytMusicSearchResult("VariantCuesta")
              : {},
          };
        }
        return { ok: true, text: async () => "" };
      }),
    );

    const tracks = await searchYouTubeTracks("Cuesta abajo de Morat");

    expect(searchedQueries).toContain("Cuesta abajo Morat");
    expect(tracks[0]).toMatchObject({
      title: "Cuesta abajo",
      artists: [{ id: null, name: "Morat" }],
      source: "youtube",
    });
  });

  it("amplía una página escasa con el parser alternativo para devolver más canciones", async () => {
    innertubeSearchMock.mockResolvedValueOnce({
      results: [
        {
          video_id: "SparEx00001",
          title: "Cuesta abajo",
          author: { name: "Morat" },
          duration: { seconds: 200 },
        },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
          return { ok: true, json: async () => ytMusicSearchResult("SparDi00001") };
        }
        return { ok: true, text: async () => "" };
      }),
    );

    const tracks = await searchYouTubeTracks("Cuesta abajo Morat sparse results");

    expect(innertubeSearchMock).toHaveBeenCalled();
    expect(tracks.map((track) => track.videoId)).toContain("SparEx00001");
    expect(tracks.map((track) => track.videoId)).toContain("SparDi00001");
  });

  it("usa youtubei.js como último respaldo cuando fallan los parsers directos", async () => {
    innertubeSearchMock.mockResolvedValueOnce({
      results: [
        {
          video_id: "Fallback111",
          title: "Cuesta abajo",
          author: { name: "Morat" },
          duration: { seconds: 200 },
          thumbnails: [{ url: "https://img.youtube.test/fallback.jpg" }],
        },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("https://music.youtube.com/youtubei/v1/search")) {
          return { ok: true, json: async () => ({}) };
        }
        return { ok: true, text: async () => "" };
      }),
    );

    const tracks = await searchYouTubeTracks("Cuesta abajo de Morat youtubei-fallback");

    expect(innertubeSearchMock).toHaveBeenCalledWith(
      "Cuesta abajo de Morat youtubei-fallback",
      { type: "video" },
    );
    expect(tracks[0]).toMatchObject({
      title: "Cuesta abajo",
      artists: [{ id: null, name: "Morat" }],
      image: "https://img.youtube.test/fallback.jpg",
      durationMs: 200_000,
      source: "youtube",
    });
  });
});
