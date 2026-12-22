import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const engineMocks = vi.hoisted(() => ({
  resolveSpotuiSession: vi.fn(),
  spotuiGetAlbum: vi.fn(),
  spotuiGetArtistOverview: vi.fn(),
  spotuiGetLikedTracks: vi.fn(),
  spotuiGetMostPlayedTracks: vi.fn(),
  spotuiGetTopArtists: vi.fn(),
  spotuiGetTopTracks: vi.fn(),
  spotuiGetTrackRadio: vi.fn(),
  spotuiSearch: vi.fn(),
}));

vi.mock("@/lib/spotui-engine", () => ({
  resolveSpotuiSession: engineMocks.resolveSpotuiSession,
  spotuiGetAlbum: engineMocks.spotuiGetAlbum,
  spotuiGetArtistOverview: engineMocks.spotuiGetArtistOverview,
  spotuiGetLikedTracks: engineMocks.spotuiGetLikedTracks,
  spotuiGetMostPlayedTracks: engineMocks.spotuiGetMostPlayedTracks,
  spotuiGetTopArtists: engineMocks.spotuiGetTopArtists,
  spotuiGetTopTracks: engineMocks.spotuiGetTopTracks,
  spotuiGetTrackRadio: engineMocks.spotuiGetTrackRadio,
  spotuiSearch: engineMocks.spotuiSearch,
}));

import { POST } from "./route";

const seed = {
  key: "spotify:track:seed-track",
  spotifyId: "seed-track-id",
  uri: "spotify:track:seed-track-id",
  title: "Seed song",
  artists: [{ id: "seed-artist-id", name: "Seed Artist" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
};

function resultTrack(id: string, title: string, artist: string) {
  return {
    id,
    name: title,
    uri: `spotify:track:${id}`,
    duration_ms: 180_000,
    artists: [{ id: `${id}-artist`, name: artist }],
    album: null,
  };
}

async function requestSongRoute(discoveryMode: "unexpected" | "influence") {
  return POST(new NextRequest("https://onda.example/api/dj", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      discoveryMode,
      // This copy used to be parsed as a song query ending in "partida".
      prompt: `No repitas la canción de partida para ${discoveryMode}.`,
      currentTrack: { spotifyId: seed.spotifyId, title: seed.title, artist: "Seed Artist" },
      favoriteTracks: [seed],
    }),
  }));
}

beforeEach(() => {
  for (const mock of Object.values(engineMocks)) mock.mockReset();
  engineMocks.resolveSpotuiSession.mockResolvedValue({ token: "test-token" });
  engineMocks.spotuiGetTopArtists.mockResolvedValue({ items: [{ id: "listener-artist-id", name: "Listener Star" }] });
  engineMocks.spotuiGetArtistOverview.mockResolvedValue({
    relatedArtists: [
      { id: "related-a-id", name: "Related A" },
      { id: "related-b-id", name: "Related B" },
    ],
    topTracks: [],
    albums: [],
  });
  engineMocks.spotuiGetTrackRadio.mockResolvedValue([
    resultTrack("influence-track-id", "Influence Pick", "Influence Artist"),
  ]);
  engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string) => {
    if (query === "Listener Star") {
      return { artists: { items: [{ id: "listener-artist-id", name: "Listener Star" }] }, tracks: { items: [] } };
    }
    const artist = query.includes("Related B") ? "Related B" : "Related A";
    const id = artist === "Related B" ? "discovery-track-b" : "discovery-track-a";
    return { artists: { items: [] }, tracks: { items: [resultTrack(id, `Discovery ${artist}`, artist)] } };
  });
});

describe("song-route recommendations", () => {
  it("uses personalized discovery for unexpected routes instead of treating prompt copy as a song title", async () => {
    const response = await requestSongRoute("unexpected");
    const body = await response.json() as { tracks: { title: string }[] };

    expect(response.status).toBe(200);
    expect(engineMocks.spotuiGetArtistOverview).toHaveBeenCalledWith("test-token", "listener-artist-id");
    expect(engineMocks.spotuiGetTrackRadio).not.toHaveBeenCalled();
    expect(body.tracks.map((track) => track.title)).toEqual(expect.arrayContaining(["Discovery Related A", "Discovery Related B"]));
    expect(body.tracks.map((track) => track.title)).not.toContain("Influence Pick");
  });

  it("uses the selected track's inspired-by radio for influence routes", async () => {
    const response = await requestSongRoute("influence");
    const body = await response.json() as { tracks: { title: string }[] };

    expect(response.status).toBe(200);
    expect(engineMocks.spotuiGetTrackRadio).toHaveBeenCalledWith("test-token", "seed-track-id");
    expect(engineMocks.spotuiGetArtistOverview).not.toHaveBeenCalled();
    expect(body.tracks.map((track) => track.title)).toEqual(["Influence Pick"]);
    expect(body.tracks.map((track) => track.title)).not.toContain("Discovery Related A");
  });
});

describe("complete artist catalog queue", () => {
  it("paginates search and album tracks, filters other artists, then enqueues every song", async () => {
    const moratTracks = Array.from({ length: 51 }, (_, index) =>
      resultTrack(`morat-${index}`, `Canción Morat ${index}`, "Morat"),
    );
    const unrelated = resultTrack("other-artist-track", "Otra canción", "Otro artista");
    const album = { id: "morat-album", name: "Discografía", artists: [{ id: "morat-id", name: "Morat" }] };

    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 50, offset = 0) => ({
      artists: { items: offset === 0 ? [{ id: "morat-id", name: "Morat" }] : [] },
      tracks: {
        items: [...moratTracks, ...(offset === 0 ? [unrelated] : [])].slice(offset, offset + limit),
        total: 51,
      },
      albums: { items: offset === 0 ? [album] : [], total: 1 },
    }));
    engineMocks.spotuiGetArtistOverview.mockResolvedValue({
      topTracks: [moratTracks[0]],
      albums: [album],
    });
    engineMocks.spotuiGetAlbum.mockImplementation(async (_token: string, albumId: string, offset = 0, limit = 50) => ({
      id: albumId,
      total_tracks: moratTracks.length,
      tracks: {
        items: moratTracks.slice(offset, offset + limit),
        total: moratTracks.length,
        next: offset + limit < moratTracks.length ? String(offset + limit) : null,
      },
    }));

    const response = await POST(new NextRequest("https://onda.example/api/dj", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "all for morat",
        userName: "Ana",
        favoriteArtists: ["Morat"],
        favoriteTracks: [seed],
      }),
    }));
    const body = await response.json() as {
      action: string;
      tracks: { title: string; artists: { name: string }[] }[];
      reply: string;
    };

    expect(response.status).toBe(200);
    expect(body.action).toBe("enqueue");
    expect(body.tracks).toHaveLength(51);
    expect(body.tracks.every((track) => track.artists.some((artist) => artist.name === "Morat"))).toBe(true);
    expect(body.tracks.map((track) => track.title)).not.toContain("Otra canción");
    expect(body.reply).toContain("51 canciones");
    expect(engineMocks.spotuiGetAlbum).toHaveBeenCalledWith("test-token", "morat-album", 0, 50);
    expect(engineMocks.spotuiGetAlbum).toHaveBeenCalledWith("test-token", "morat-album", 50, 50);
  });
});

describe("new-release selections", () => {
  it("orders full Spotify release dates and ignores compilations, future dates, and stale albums", async () => {
    const dayMs = 24 * 60 * 60 * 1_000;
    const now = Date.now();
    const dateFromNow = (days: number) => new Date(now + days * dayMs).toISOString().slice(0, 10);
    const albums = [
      { id: "older-release", name: "Older release", release_date: dateFromNow(-10), album_type: "album" },
      { id: "stale-release", name: "Stale release", release_date: dateFromNow(-400), album_type: "album" },
      { id: "newest-release", name: "Newest release", release_date: dateFromNow(-1), album_type: "single" },
      { id: "compilation", name: "Compilation", release_date: dateFromNow(-1), album_type: "compilation" },
      { id: "future-release", name: "Future release", release_date: dateFromNow(2), album_type: "album" },
    ];

    engineMocks.spotuiSearch.mockResolvedValue({
      artists: { items: [{ id: "feid-id", name: "Feid" }] },
      tracks: { items: [] },
    });
    engineMocks.spotuiGetArtistOverview.mockResolvedValue({ albums });
    engineMocks.spotuiGetAlbum.mockImplementation(async (_token: string, albumId: string) => ({
      tracks: { items: [resultTrack(`track-${albumId}`, `Track ${albumId}`, "Feid")] },
    }));

    const response = await POST(new NextRequest("https://onda.example/api/dj", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "lo nuevo de Feid",
        userName: "Ana",
        favoriteArtists: ["Feid"],
        favoriteTracks: [seed],
      }),
    }));
    const body = await response.json() as { tracks: { title: string }[]; reply: string };

    expect(response.status).toBe(200);
    expect(body.tracks.map((track) => track.title)).toEqual([
      "Track newest-release",
      "Track older-release",
    ]);
    expect(body.reply).toContain("lo más nuevo de Feid");
    expect(engineMocks.spotuiGetArtistOverview).toHaveBeenCalledWith("test-token", "feid-id");
  });
});

describe("long sessions by duration", () => {
  function stTrack(id: string, title: string, artist: string, durationMs = 180_000) {
    return {
      id,
      name: title,
      uri: `spotify:track:${id}`,
      duration_ms: durationMs,
      // Como en Spotify: el mismo artista tiene el mismo id en todas sus canciones.
      artists: [{ id: `${artist.toLowerCase().replace(/\s+/g, "-")}-id`, name: artist }],
      album: { id: `${id}-album`, name: "Álbum", images: [] },
    };
  }

  function catalog(artist: string, count: number, prefix: string) {
    return Array.from({ length: count }, (_, i) => stTrack(`${prefix}-${i}`, `${artist} Song ${i}`, artist));
  }

  beforeEach(() => {
    // Sin gustos previos en el cuerpo: el DJ consulta los tops (vacíos aquí).
    engineMocks.spotuiGetTopArtists.mockResolvedValue({ items: [] });
    engineMocks.spotuiGetTopTracks.mockResolvedValue({ items: [] });
    engineMocks.spotuiGetLikedTracks.mockResolvedValue({ items: [] });
  });

  async function requestHours(prompt: string) {
    return POST(
      new NextRequest("https://onda.example/api/dj", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, userName: "Ana" }),
      }),
    );
  }

  it("builds a multi-hour queue from several artists, alternating them", async () => {
    // Catálogo de sobra por artista: 60 pistas de 3 minutos = 3 h por artista.
    const feid = catalog("Feid", 60, "feid");
    const karol = catalog("Karol G", 60, "karol");

    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20) => {
      const byQuery = /feid/i.test(query) ? feid : karol;
      const name = /feid/i.test(query) ? "Feid" : "Karol G";
      return {
        artists: { items: [{ id: `${name.toLowerCase().replace(/\s+/g, "-")}-id`, name }] },
        tracks: { items: byQuery.slice(0, limit) },
      };
    });

    const response = await requestHours("pon 2 horas de feid y karol g");
    const body = (await response.json()) as {
      action?: string;
      tracks: { title: string; isRecommended: boolean; themeTag?: string }[];
      sessionTitle: string;
      reply: string;
      sessionArtists: string[];
    };

    expect(response.status).toBe(200);
    expect(body.action).toBeUndefined();
    // 2 h con pistas de 3 min ≈ 40 canciones (la última cierra la duración).
    expect(body.tracks.length).toBeGreaterThanOrEqual(40);
    expect(body.tracks.length).toBeLessThan(45);
    expect(body.sessionTitle).toContain("2 h");
    expect(body.reply).toContain("2 h");
    expect(body.sessionArtists).toEqual(["Feid", "Karol G"]);
    expect(body.tracks.every((t) => t.themeTag?.startsWith("⏱️ 2 h"))).toBe(true);
    // Round-robin: los dos artistas aparecen ya en las primeras cuatro pistas.
    const firstFour = body.tracks.slice(0, 4).map((t) => t.title);
    expect(firstFour.some((t) => t.startsWith("Feid"))).toBe(true);
    expect(firstFour.some((t) => t.startsWith("Karol G"))).toBe(true);
  });

  it("walks the discography when search alone cannot cover the duration", async () => {
    // La búsqueda solo devuelve 4 pistas por artista; los álbumes traen el resto.
    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20) => ({
      artists: { items: [{ id: "queen-id", name: "Queen" }] },
      tracks: { items: /artist:/i.test(query) ? catalog("Queen", 4, "queen-hit").slice(0, limit) : [] },
    }));
    engineMocks.spotuiGetAlbum.mockImplementation(async (_token: string, albumId: string) => ({
      id: albumId,
      name: `Álbum ${albumId}`,
      uri: `spotify:album:${albumId}`,
      images: [],
      release_date: "2010-01-01",
      tracks: {
        items: Array.from({ length: 12 }, (_, i) => stTrack(`${albumId}-${i}`, `${albumId} Track ${i}`, "Queen")),
        total: 12,
        limit: 50,
        next: null,
      },
    }));
    engineMocks.spotuiGetArtistOverview.mockResolvedValue({
      relatedArtists: [],
      topTracks: [],
      albums: Array.from({ length: 8 }, (_, i) => ({
        id: `queen-album-${i}`,
        name: `Queen Álbum ${i}`,
        uri: `spotify:album:queen-album-${i}`,
        release_date: `19${90 + i}-06-01`,
      })),
    });

    const response = await requestHours("pon 4 horas de queen");
    const body = (await response.json()) as {
      tracks: { title: string }[];
      reply: string;
      speech: string;
    };

    expect(response.status).toBe(200);
    expect(engineMocks.spotuiGetAlbum).toHaveBeenCalled();
    // 4 h con pistas de 3 min ≈ 80 canciones, imposibles solo con la búsqueda.
    expect(body.tracks.length).toBeGreaterThan(70);
    expect(body.tracks.some((t) => t.title.includes("Track"))).toBe(true);
    expect(body.reply).toContain("4 h");
    expect(body.reply).toContain("Queen");
  });

  it("covers more than a full day of music (30 h) with several artists", async () => {
    // 400 pistas de 3 min por artista = 20 h cada uno; dos artistas cubren 30 h.
    const bad = catalog("Bad Bunny", 400, "bad");
    const feid = catalog("Feid", 400, "feid");

    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20, offset = 0) => {
      const isFeid = /feid/i.test(query);
      const tracks = isFeid ? feid : bad;
      return {
        artists: { items: [{ id: isFeid ? "feid-id" : "bad-bunny-id", name: isFeid ? "Feid" : "Bad Bunny" }] },
        tracks: { items: tracks.slice(offset, offset + limit) },
      };
    });
    // Cada artista tiene su propia discografía (álbumes y pistas distintas).
    engineMocks.spotuiGetArtistOverview.mockImplementation(async (_token: string, artistId: string) => ({
      relatedArtists: [],
      topTracks: [],
      albums: Array.from({ length: 30 }, (_, i) => ({
        id: `${artistId}-album-${i}`,
        name: `${artistId} Álbum ${i}`,
        uri: `spotify:album:${artistId}-album-${i}`,
        release_date: `20${String(10 + (i % 15)).padStart(2, "0")}-01-01`,
      })),
    }));
    engineMocks.spotuiGetAlbum.mockImplementation(async (_token: string, albumId: string) => {
      const artist = albumId.startsWith("feid") ? "Feid" : "Bad Bunny";
      return {
        id: albumId,
        name: albumId,
        uri: `spotify:album:${albumId}`,
        images: [],
        release_date: "2015-01-01",
        tracks: {
          items: Array.from({ length: 25 }, (_, i) => stTrack(`${albumId}-${i}`, `${albumId} Song ${i}`, artist)),
          total: 25,
          limit: 50,
          next: null,
        },
      };
    });

    const response = await requestHours("pon 30 horas de bad bunny y feid");
    const body = (await response.json()) as {
      tracks: { title: string; themeTag?: string; artists: { name: string }[] }[];
      sessionTitle: string;
      reply: string;
      sessionArtists: string[];
    };

    expect(response.status).toBe(200);
    // 30 h con pistas de 3 min = 600 canciones: muy por encima del tope de 200.
    expect(body.tracks.length).toBeGreaterThanOrEqual(600);
    expect(body.tracks.length).toBeLessThanOrEqual(1200);
    expect(body.sessionTitle).toContain("30 h");
    expect(body.sessionArtists).toEqual(["Bad Bunny", "Feid"]);
    const artistsInQueue = new Set(body.tracks.slice(0, 10).map((track) => track.artists[0]?.name));
    expect(artistsInQueue.size).toBe(2);
  });

  it("saves the long list when the request asks for a playlist", async () => {
    const feid = catalog("Feid", 80, "feid-pl");
    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20, offset = 0) => ({
      artists: { items: [{ id: "feid-id", name: "Feid" }] },
      tracks: { items: /feid/i.test(query) ? feid.slice(offset, offset + limit) : [] },
    }));

    const response = await requestHours("crea una lista de reproducción de 2 horas de feid");
    const body = (await response.json()) as {
      action?: string;
      playlistName?: string;
      tracks: unknown[];
      sessionTitle: string;
    };

    expect(response.status).toBe(200);
    expect(body.action).toBe("create_playlist");
    expect(body.playlistName).toBe("2 h · Feid");
    expect(body.sessionTitle).toContain("2 h");
    expect(body.tracks.length).toBeGreaterThanOrEqual(40);
  });

  it("leaves out other artists' songs from compilations in the discography", async () => {
    // «2 horas de Queen» traía canciones nada que ver: los recopilatorios donde aparece el
    // artista entraban enteros. Ahora solo entran las canciones que lo acreditan.
    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20) => ({
      artists: { items: [{ id: "queen-id", name: "Queen" }] },
      tracks: { items: /artist:/i.test(query) ? catalog("Queen", 2, "queen-hit").slice(0, limit) : [] },
    }));
    engineMocks.spotuiGetAlbum.mockImplementation(async (_token: string, albumId: string) => ({
      id: albumId,
      name: `Éxitos ${albumId}`,
      uri: `spotify:album:${albumId}`,
      images: [],
      release_date: "2010-01-01",
      tracks: {
        items: Array.from({ length: 12 }, (_, i) =>
          stTrack(`${albumId}-${i}`, `${albumId} Track ${i}`, i % 3 === 0 ? "Queen" : `Otro Artista ${i}`)),
        total: 12,
        limit: 50,
        next: null,
      },
    }));
    engineMocks.spotuiGetArtistOverview.mockResolvedValue({
      relatedArtists: [],
      topTracks: [],
      albums: Array.from({ length: 4 }, (_, i) => ({ id: `comp-${i}`, name: `Recopilatorio ${i}`, uri: `spotify:album:comp-${i}`, release_date: "2015-01-01" })),
    });

    const response = await requestHours("pon 2 horas de queen");
    const body = (await response.json()) as { tracks: { artists: { name: string }[] }[] };

    expect(response.status).toBe(200);
    expect(body.tracks.length).toBeGreaterThan(5);
    expect(body.tracks.every((track) => track.artists.some((artist) => artist.name === "Queen"))).toBe(true);
  });

  it("reports honestly when the catalogue cannot cover the requested hours", async () => {
    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20) => ({
      artists: { items: [{ id: "rare-artist-id", name: "Rare Artist" }] },
      tracks: { items: /artist:/i.test(query) ? catalog("Rare Artist", 5, "rare").slice(0, limit) : [] },
    }));
    engineMocks.spotuiGetAlbum.mockResolvedValue(null);
    engineMocks.spotuiGetArtistOverview.mockResolvedValue({ relatedArtists: [], topTracks: [], albums: [] });

    const response = await requestHours("pon 30 horas de rare artist");
    const body = (await response.json()) as { tracks: unknown[]; reply: string };

    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(5);
    expect(body.reply).toMatch(/es todo lo que puedo juntar/i);
  });

  it("uses themed collections when no artist is named", async () => {
    engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 20) => ({
      artists: { items: [] },
      tracks: { items: catalog(`Rock ${query}`, 30, `rock-${query.replace(/\W+/g, "-")}`).slice(0, limit) },
    }));

    const response = await requestHours("arma 3 horas de rock");
    const body = (await response.json()) as { tracks: { title: string }[]; sessionTitle: string };

    expect(response.status).toBe(200);
    expect(body.tracks.length).toBeGreaterThanOrEqual(60);
    expect(body.sessionTitle).toContain("3 h");
    expect(body.sessionTitle).toContain("rock");
  });
});

describe("nombre de artista pedido como canción", () => {
  it("«crea una cola de martin garrix» arma la sesión del artista, sin radio de otros", async () => {
    const garrix = Array.from({ length: 12 }, (_, index) => ({
      ...resultTrack(`garrix-${index}`, `Garrix ${index}`, "Martin Garrix"),
      artists: [{ id: "garrix-id", name: "Martin Garrix" }],
    }));
    const others = [
      resultTrack("tao", "MARTINWHITE Turreo", "DJ Tao"),
      resultTrack("mike", "Toma Tu Martillo", "Mikecrack"),
      resultTrack("elias", "Problema Tuyo", "El Gran Martín Elías"),
    ];
    engineMocks.spotuiSearch.mockImplementation(async () => ({
      artists: { items: [{ id: "garrix-id", name: "Martin Garrix" }] },
      tracks: { items: [...others, ...garrix] },
    }));
    engineMocks.spotuiGetTopTracks.mockResolvedValue({ items: [] });
    engineMocks.spotuiGetLikedTracks.mockResolvedValue({ items: [] });
    engineMocks.spotuiGetAlbum.mockResolvedValue(null);
    const response = await POST(new NextRequest("https://onda.example/api/dj", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Ayúdame a crear una cola de martin garrix" }),
    }));
    const body = await response.json() as { tracks: { artists: { name: string }[] }[]; error?: string };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBeGreaterThan(0);
    expect(body.tracks.every((track) => track.artists.some((artist) => artist.name === "Martin Garrix"))).toBe(true);
    expect(engineMocks.spotuiGetTrackRadio).not.toHaveBeenCalled();
  });
});
