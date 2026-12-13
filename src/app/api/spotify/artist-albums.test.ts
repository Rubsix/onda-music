import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { engineMocks } = vi.hoisted(() => ({
  engineMocks: {
    resolveSpotuiSession: vi.fn(),
    spotuiAreInLibrary: vi.fn(),
    spotuiGetAlbum: vi.fn(),
    spotuiGetArtistOverview: vi.fn(),
    spotuiGetHomeFeed: vi.fn(),
    spotuiGetLikedTracks: vi.fn(),
    spotuiGetLyrics: vi.fn(),
    spotuiGetMe: vi.fn(),
    spotuiGetMostPlayedTracks: vi.fn(),
    spotuiGetMyAlbums: vi.fn(),
    spotuiGetMyArtists: vi.fn(),
    spotuiGetMyPlaylists: vi.fn(),
    spotuiGetPlaylist: vi.fn(),
    spotuiGetPlaylistItems: vi.fn(),
    spotuiGetRecentlyPlayed: vi.fn(),
    spotuiGetTopArtists: vi.fn(),
    spotuiGetTopTracks: vi.fn(),
    spotuiGetTrackRadio: vi.fn(),
    spotuiModifyLibrary: vi.fn(),
    spotuiSearch: vi.fn(),
  },
}));

vi.mock("@/lib/spotui-engine", () => engineMocks);

import { GET } from "./[...path]/route";

describe("GET /artists/:id/albums", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    engineMocks.resolveSpotuiSession.mockReset();
    engineMocks.spotuiGetArtistOverview.mockReset();
    engineMocks.spotuiGetMostPlayedTracks.mockReset();
    engineMocks.resolveSpotuiSession.mockResolvedValue({ token: "spotify-token", mode: "sp_dc" });
  });

  it("incluye lanzamientos históricos aunque otra vista haya marcado la REST como limitada", async () => {
    engineMocks.spotuiGetMostPlayedTracks.mockResolvedValueOnce({ quotaExceeded: true });
    const quotaRequest = new NextRequest("https://onda.example/api/spotify/me/top/tracks?aggregate=1");
    const quotaResponse = await GET(quotaRequest, {
      params: Promise.resolve({ path: ["me", "top", "tracks"] }),
    });
    expect(quotaResponse.status).toBe(200);

    const debut = {
      id: "taylor-swift-debut",
      name: "Taylor Swift",
      uri: "spotify:album:taylor-swift-debut",
      album_type: "album",
      release_date: "2006-10-24",
      artists: [{ id: "artist-id", name: "Taylor Swift" }],
      images: [],
    };
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [debut], total: 81, limit: 50, offset: 50, next: null }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    // La discografía es catálogo público: también se consulta con el token anónimo
    // usado por una sesión de invitado/perfil, no solo con cuentas completas.
    engineMocks.resolveSpotuiSession.mockResolvedValueOnce({ token: "anonymous-token", mode: "guest" });

    const request = new NextRequest(
      "https://onda.example/api/spotify/artists/artist-id/albums?include_groups=album%2Csingle%2Ccompilation%2Cep&limit=50&offset=50&market=from_token",
    );
    const response = await GET(request, { params: Promise.resolve({ path: ["artists", "artist-id", "albums"] }) });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      items: [expect.objectContaining({ id: "taylor-swift-debut", release_date: "2006-10-24" })],
      total: 81,
      offset: 50,
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledOnce();
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toContain("api.spotify.com/v1/artists/artist-id/albums");
    expect(new URL(String(url)).searchParams.get("include_groups")).toBe("album,single,compilation");
    expect(String(url)).toContain("limit=50");
    expect(String(url)).toContain("offset=50");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer anonymous-token");
    expect(engineMocks.spotuiGetArtistOverview).not.toHaveBeenCalled();
  });
});
