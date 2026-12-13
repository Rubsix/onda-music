import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const { apiFetchMock, apiUrlMock, fetchLyricsMock, getCachedLyricsMock, invalidateStreamMock, peekStreamMock, resolveStreamMock } = vi.hoisted(() => ({
  apiFetchMock: vi.fn(),
  apiUrlMock: vi.fn((path: string) => path),
  fetchLyricsMock: vi.fn(),
  getCachedLyricsMock: vi.fn(),
  invalidateStreamMock: vi.fn(),
  peekStreamMock: vi.fn(),
  resolveStreamMock: vi.fn(),
}));

vi.mock("@/lib/backend", () => ({ apiFetch: apiFetchMock, apiUrl: apiUrlMock }));
vi.mock("@/lib/lyrics", () => ({ fetchLyrics: fetchLyricsMock, getCachedLyrics: getCachedLyricsMock }));
vi.mock("@/lib/stream-race", () => ({
  invalidateStreamUrl: invalidateStreamMock,
  peekStreamUrl: peekStreamMock,
  resolveStreamUrl: resolveStreamMock,
}));

import {
  getCachedWrappedAudioUrl,
  getCachedWrappedHighlightRange,
  getWrappedAudioProxyUrl,
  getWrappedLyricalHighlightRange,
  getWrappedPreviewRange,
  resolveWrappedAudioUrl,
  resolveWrappedHighlightRange,
} from "@/lib/wrapped-audio";

const track: Track = {
  key: "wrapped-audio-test",
  spotifyId: "wrapped-audio-test",
  uri: "spotify:track:wrapped-audio-test",
  title: "Audio de prueba",
  artists: [{ id: "artist-test", name: "Artista de prueba" }],
  album: { id: "album-test", name: "Álbum de prueba" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};

describe("Wrapped private audio resolution", () => {
  beforeEach(() => {
    localStorage.clear();
    apiFetchMock.mockReset();
    apiUrlMock.mockReset().mockImplementation((path) => path);
    fetchLyricsMock.mockReset().mockResolvedValue({ synced: false, lines: [] });
    getCachedLyricsMock.mockReset().mockReturnValue(undefined);
    invalidateStreamMock.mockReset();
    peekStreamMock.mockReset();
    resolveStreamMock.mockReset().mockResolvedValue("https://audio.example.test/song.m4a");
  });

  it("starts a 30-second preview near the likely first-chorus window", () => {
    expect(getWrappedPreviewRange(track)).toEqual({ startMs: 54_000, endMs: 84_000 });
  });

  it("uses the whole song for short tracks and a safe start when duration is unknown", () => {
    expect(getWrappedPreviewRange({ durationMs: 20_000 })).toEqual({ startMs: 0, endMs: 20_000 });
    expect(getWrappedPreviewRange({ durationMs: 0 })).toEqual({ startMs: 0, endMs: 0 });
    expect(getWrappedPreviewRange({ durationMs: Number.NaN })).toEqual({ startMs: 0, endMs: 0 });
  });

  it("finds a repeated chorus phrase in synchronized lyrics", () => {
    const lyrics = {
      synced: true,
      lines: [
        { startMs: 51_000, words: "Quédate conmigo" },
        { startMs: 54_000, words: "No me dejes caer" },
        { startMs: 111_000, words: "QUEDATE CONMIGO!" },
        { startMs: 114_000, words: "No me dejes caer" },
      ],
    };

    expect(getWrappedLyricalHighlightRange(track, lyrics)).toEqual({ startMs: 47_000, endMs: 77_000 });
    expect(getWrappedLyricalHighlightRange(track, { ...lyrics, synced: false })).toBeNull();
    expect(getWrappedLyricalHighlightRange(track, { synced: true, lines: [] })).toBeNull();
  });

  it("uses cached or fetched synchronized lyrics to resolve a likely chorus", async () => {
    const lyrics = {
      synced: true,
      lines: [
        { startMs: 51_000, words: "Quédate conmigo" },
        { startMs: 54_000, words: "No me dejes caer" },
        { startMs: 111_000, words: "QUEDATE CONMIGO!" },
        { startMs: 114_000, words: "No me dejes caer" },
      ],
    };
    getCachedLyricsMock.mockReturnValue(lyrics);
    expect(getCachedWrappedHighlightRange(track)).toEqual({ startMs: 47_000, endMs: 77_000 });

    getCachedLyricsMock.mockReturnValue(undefined);
    fetchLyricsMock.mockResolvedValue(lyrics);
    const first = resolveWrappedHighlightRange(track);
    const second = resolveWrappedHighlightRange(track);
    expect(fetchLyricsMock).toHaveBeenCalledTimes(1);
    await expect(first).resolves.toEqual({ startMs: 47_000, endMs: 77_000 });
    await expect(second).resolves.toEqual({ startMs: 47_000, endMs: 77_000 });
  });

  it("returns a valid cached stream synchronously", () => {
    localStorage.setItem(`onda.v2.${track.key}`, "abcdefghijk");
    peekStreamMock.mockReturnValue("https://audio.example.test/cached.m4a");

    expect(getCachedWrappedAudioUrl(track)).toBe("https://audio.example.test/cached.m4a");
    expect(peekStreamMock).toHaveBeenCalledWith("abcdefghijk");
  });

  it("builds the private server-proxy URL with the cached video candidate", () => {
    localStorage.setItem(`onda.v2.${track.key}`, "abcdefghijk");

    const source = getWrappedAudioProxyUrl(track);
    const [path] = apiUrlMock.mock.calls[0] as [string];
    const params = new URLSearchParams(path.split("?")[1]);

    expect(source).toBe(path);
    expect(path).toContain("/api/wrapped/audio?");
    expect(params.get("t")).toBe(track.title);
    expect(params.get("a")).toBe("Artista de prueba");
    expect(params.get("al")).toBe("Álbum de prueba");
    expect(params.get("d")).toBe(String(track.durationMs));
    expect(params.get("videoId")).toBe("abcdefghijk");
  });

  it("excludes a failed cached video when building a proxy retry URL", () => {
    localStorage.setItem(`onda.v2.${track.key}`, "abcdefghijk");

    const source = getWrappedAudioProxyUrl(track, { retry: true });
    const [path] = apiUrlMock.mock.calls[0] as [string];
    const params = new URLSearchParams(path.split("?")[1]);

    expect(source).toBe(path);
    expect(params.get("retry")).toBe("1");
    expect(params.get("exclude")).toBe("abcdefghijk");
    expect(params.has("videoId")).toBe(false);
  });

  it("invalidates a failed stream before forcing a fresh URL", async () => {
    localStorage.setItem(`onda.v2.${track.key}`, "abcdefghijk");

    await expect(resolveWrappedAudioUrl(track, { refresh: true })).resolves.toBe("https://audio.example.test/song.m4a");
    expect(invalidateStreamMock).toHaveBeenCalledWith("abcdefghijk");
    expect(resolveStreamMock).toHaveBeenCalledWith("abcdefghijk", { force: true });
  });

  it("searches a replacement VK Blanka video after the cached match fails", async () => {
    const vkTrack: Track = {
      ...track,
      key: "wrapped-vk-blanka",
      title: "Black Catcher",
      artists: [{ id: "vk-blanka", name: "VK Blanka" }],
    };
    localStorage.setItem(`onda.v2.${vkTrack.key}`, "abcdefghijk");
    apiFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ videoId: "lmnopqrstuv" }),
    });

    await expect(resolveWrappedAudioUrl(vkTrack, { refresh: true, retryVideo: true })).resolves.toBe("https://audio.example.test/song.m4a");

    const [path] = apiFetchMock.mock.calls[0] as [string];
    const params = new URLSearchParams(path.split("?")[1]);
    expect(params.get("retry")).toBe("1");
    expect(params.get("exclude")).toBe("abcdefghijk");
    expect(params.get("t")).toBe("Black Catcher");
    expect(params.get("a")).toBe("VK Blanka");
    expect(localStorage.getItem(`onda.v2.${vkTrack.key}`)).toBe("lmnopqrstuv");
    expect(invalidateStreamMock).toHaveBeenCalledWith("lmnopqrstuv");
    expect(resolveStreamMock).toHaveBeenCalledWith("lmnopqrstuv", { force: true });
  });
});
