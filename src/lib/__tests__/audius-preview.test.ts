import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveAudiusPreviewUrl } from "@/lib/audius-preview";

const matchingTrack = {
  id: "trackABC123",
  title: "Una canción escondida",
  duration: 203,
  is_streamable: true,
  is_available: true,
  is_deleted: false,
  is_stream_gated: false,
  access: { stream: true },
  user: { name: "Artista secreto" },
};

function response(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("Audius secret-mail previews", () => {
  it("requires an exact title/artist match and asks Audius for a preview stream", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/tracks/search")) return response({ data: [matchingTrack] });
      return response({ data: "https://audius-content-3.figment.io/tracks/preview" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const url = await resolveAudiusPreviewUrl("Una canción escondida", "Artista secreto", 200_000);

    expect(url).toBe("https://audius-content-3.figment.io/tracks/preview");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const streamRequest = new URL(String(fetchMock.mock.calls[1][0]));
    expect(streamRequest.pathname).toBe("/v1/tracks/trackABC123/stream");
    expect(streamRequest.searchParams.get("preview")).toBe("true");
    expect(streamRequest.searchParams.get("no_redirect")).toBe("true");
  });

  it("no usa covers ni canciones de otro artista aunque compartan título", async () => {
    const fetchMock = vi.fn(async () =>
      response({
        data: [
          { ...matchingTrack, user: { name: "Otro artista" } },
          {
            ...matchingTrack,
            id: "coverTrack123",
            title: "Una canción escondida (cover)",
            user: { name: "Artista ausente" },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const url = await resolveAudiusPreviewUrl("Una canción escondida", "Artista ausente", 200_000);

    expect(url).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rechaza streams que no vienen de hosts de Audius", async () => {
    const track = {
      ...matchingTrack,
      id: "thirdUniqueTrack",
      title: "Prueba de URL",
      user: { name: "Artista tres" },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/tracks/search")) return response({ data: [track] });
      return response({ data: "https://example.com/audio.mp3" });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      resolveAudiusPreviewUrl("Prueba de URL", "Artista tres", 200_000),
    ).resolves.toBeNull();
  });
});
