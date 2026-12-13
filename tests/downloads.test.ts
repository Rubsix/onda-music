// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

vi.mock("@capacitor/app", () => ({ App: {} }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));
vi.mock("@/lib/backend", () => ({ getBackendUrl: () => "https://spotv3.vercel.app" }));
vi.mock("@/lib/audio-source", () => ({ resolveDownloadSource: vi.fn() }));
vi.mock("@/lib/connectivity", () => ({ isOnline: () => false }));
vi.mock("@/lib/offline", () => ({
  addOfflinePlaylistMembership: vi.fn(),
  getOfflineEntries: () => [],
  getOfflineTrack: () => undefined,
  removeOfflinePlaylistMembership: vi.fn(),
  replaceNativeOffline: vi.fn(),
  saveTrackOffline: vi.fn(),
}));
vi.mock("@/lib/lyrics", () => ({ cacheDownloadLyrics: vi.fn(async () => undefined) }));

const makeTrack = (index: number): Track => ({
  key: `track-${index}`,
  spotifyId: null,
  uri: null,
  title: `Canción ${index}`,
  artists: [{ id: null, name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
});

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});

describe("cola de descargas web", () => {
  it("persiste más de 300 trabajos sin limitar el total; la concurrencia sigue separada", async () => {
    const { queueDownloads } = await import("@/lib/downloads");
    const tracks = Array.from({ length: 320 }, (_, index) => makeTrack(index));

    expect(await queueDownloads(tracks)).toBe(320);
    const saved = JSON.parse(localStorage.getItem("onda.downloads.v1") || "[]") as { key: string }[];
    expect(saved).toHaveLength(320);
    expect(saved[0].key).toBe("track-319");
    expect(saved.at(-1)?.key).toBe("track-0");
  });
});
