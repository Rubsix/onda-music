// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { searchYouTubeTracksMock, searchYouTubeVideosMock } = vi.hoisted(() => ({
  searchYouTubeTracksMock: vi.fn(async () => [{ key: "song-1" }]),
  searchYouTubeVideosMock: vi.fn(async () => [{ key: "video-1" }]),
}));

vi.mock("@/lib/youtube-server", () => ({
  searchYouTubeTracks: searchYouTubeTracksMock,
  searchYouTubeVideos: searchYouTubeVideosMock,
}));

import { GET } from "./route";

beforeEach(() => {
  searchYouTubeTracksMock.mockClear();
  searchYouTubeVideosMock.mockClear();
});

describe("YouTube search API", () => {
  it("devuelve canciones y videos en colecciones separadas", async () => {
    const response = await GET(new NextRequest("https://onda.example/api/yt/search?q=Morat%20Cuesta"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      tracks: [{ key: "song-1" }],
      videos: [{ key: "video-1" }],
    });
    expect(searchYouTubeTracksMock).toHaveBeenCalledWith("Morat Cuesta");
    expect(searchYouTubeVideosMock).toHaveBeenCalledWith("Morat Cuesta");
  });

  it("en el typeahead de canciones omite la búsqueda separada de videos", async () => {
    const response = await GET(new NextRequest("https://onda.example/api/yt/search?q=Morat%20Cuesta&kind=songs"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tracks: [{ key: "song-1" }], videos: [] });
    expect(searchYouTubeTracksMock).toHaveBeenCalledWith("Morat Cuesta");
    expect(searchYouTubeVideosMock).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toContain("max-age=30");
  });

  it("en la pestaña Videos omite la búsqueda de canciones", async () => {
    const response = await GET(new NextRequest("https://onda.example/api/yt/search?q=Morat%20Cuesta&kind=videos"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tracks: [], videos: [{ key: "video-1" }] });
    expect(searchYouTubeTracksMock).not.toHaveBeenCalled();
    expect(searchYouTubeVideosMock).toHaveBeenCalledWith("Morat Cuesta");
  });

  it("no consulta YouTube con queries de menos de dos caracteres", async () => {
    const response = await GET(new NextRequest("https://onda.example/api/yt/search?q=a&kind=songs"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tracks: [], videos: [] });
    expect(searchYouTubeTracksMock).not.toHaveBeenCalled();
    expect(searchYouTubeVideosMock).not.toHaveBeenCalled();
  });
});
