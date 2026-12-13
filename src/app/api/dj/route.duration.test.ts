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

const ARTISTS: Record<string, string> = {
  shakira: "Shakira",
  feid: "Feid",
  "bad bunny": "Bad Bunny",
  morat: "Morat",
};

function resultTrack(id: string, title: string, artist: string) {
  return {
    id,
    name: title,
    uri: `spotify:track:${id}`,
    duration_ms: 240_000,
    artists: [{ id: `${id}-artist`, name: artist }],
    album: null,
  };
}

/** Buscador simulado: resolución de artista (limit 3) y páginas de temas únicos. */
function mockCatalog(uniquePerArtist = 40) {
  engineMocks.spotuiSearch.mockImplementation(async (_token: string, query: string, limit = 10) => {
    const norm = query.replace(/^artist:"|"$/g, "").toLowerCase().trim();
    const canonical = ARTISTS[norm];
    if (!canonical) return { artists: { items: [] }, tracks: { items: [] } };
    if (limit <= 3) {
      return { artists: { items: [{ id: `${norm}-id`, name: canonical }] }, tracks: { items: [] } };
    }
    const tracks = Array.from({ length: uniquePerArtist }, (_, i) =>
      resultTrack(`${norm}-t${i}`, `${canonical} tema ${i}`, canonical));
    return { artists: { items: [] }, tracks: { items: tracks } };
  });
}

function djRequest(prompt: string): Promise<Response> {
  return POST(new NextRequest("https://onda.example/api/dj", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, userName: "Rubén", favoriteArtists: [], favoriteTracks: [] }),
  })) as Promise<Response>;
}

beforeEach(() => {
  for (const mock of Object.values(engineMocks)) mock.mockReset();
  engineMocks.resolveSpotuiSession.mockResolvedValue({ token: "test-token" });
  engineMocks.spotuiGetTopArtists.mockResolvedValue({ items: [] });
  engineMocks.spotuiGetTopTracks.mockResolvedValue({ items: [] });
  engineMocks.spotuiGetArtistOverview.mockResolvedValue({ relatedArtists: [], topTracks: [], albums: [] });
  engineMocks.spotuiGetAlbum.mockResolvedValue({ tracks: { items: [] } });
  engineMocks.spotuiGetLikedTracks.mockResolvedValue({ items: [] });
  engineMocks.spotuiGetMostPlayedTracks.mockResolvedValue({ items: [], source: "spotify-top" });
  engineMocks.spotuiGetTrackRadio.mockResolvedValue([]);
  mockCatalog();
});

describe("DJ por duración: «pon X horas de…»", () => {
  it("funciona con UN artista y rotula las horas estimadas", async () => {
    const response = await djRequest("pon 2 horas de shakira");
    const body = await response.json() as {
      tracks: { title: string; artists: { name: string }[] }[];
      reply: string;
      speech: string;
      action?: string;
    };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(30); // 2 h ≈ 30 temas de ~4 min
    expect(body.action).toBeUndefined(); // suena al instante, no crea playlist
    expect(body.reply).toContain("aprox. 2 horas");
  });

  it("funciona con VARIOS artistas en mezcla equilibrada", async () => {
    const response = await djRequest("pon 2 horas de canciones de shakira, feid y bad bunny");
    const body = await response.json() as {
      tracks: { title: string; artists: { name: string }[] }[];
      reply: string;
      sessionTitle: string;
      action?: string;
    };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(30);
    expect(body.action).toBeUndefined();
    expect(body.reply).toContain("aprox. 2 horas");
    const present = new Set(body.tracks.map((t) => t.artists[0]?.name));
    expect(present.has("Shakira")).toBe(true);
    expect(present.has("Feid")).toBe(true);
    expect(present.has("Bad Bunny")).toBe(true);
  });

  it("una hora con un artista da ~15 temas", async () => {
    const response = await djRequest("ponme una hora de morat");
    const body = await response.json() as { tracks: unknown[]; reply: string };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(15);
    expect(body.reply).toContain("aprox. 1 hora");
  });

  it("8 horas con UN artista entrega las 120 canciones necesarias", async () => {
    mockCatalog(200); // catálogo holgado para este caso
    const response = await djRequest("pon 8 horas de shakira");
    const body = await response.json() as { tracks: { title: string }[]; reply: string };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(120); // 8 h ≈ 120 temas de ~4 min
    expect(body.reply).toContain("aprox. 8 horas");
    expect(body.reply).not.toContain("es todo lo que puedo juntar");
  });

  it("8 horas con VARIOS artistas mezcla 120 canciones sin dejar fuera a nadie", async () => {
    mockCatalog(100);
    const response = await djRequest("pon 8 horas de canciones de shakira, feid y bad bunny");
    const body = await response.json() as {
      tracks: { artists: { name: string }[] }[];
      reply: string;
    };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(120);
    const present = new Set(body.tracks.map((t) => t.artists[0]?.name));
    expect(present.has("Shakira")).toBe(true);
    expect(present.has("Feid")).toBe(true);
    expect(present.has("Bad Bunny")).toBe(true);
    expect(body.reply).toContain("aprox. 8 horas");
  });

  it("si el catálogo no da para las 8 horas, avisa honestamente", async () => {
    // catálogo por defecto: 40 temas únicos → no alcanza para 8 horas
    const response = await djRequest("pon 8 horas de shakira");
    const body = await response.json() as { tracks: unknown[]; reply: string };
    expect(response.status).toBe(200);
    expect(body.tracks.length).toBe(40);
    expect(body.reply).toContain("aprox. ");
    expect(body.reply).toMatch(/es todo lo que puedo juntar/i);
  });
});
