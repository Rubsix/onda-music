import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const nativeBridge = vi.hoisted(() => ({
  enqueueDownload: vi.fn(async () => undefined),
  listDownloads: vi.fn(async () => ({ downloads: [] })),
}));

vi.mock("@capacitor/app", () => ({ App: {} }));
vi.mock("@/lib/native", () => ({ isAndroid: () => true, Onda: nativeBridge }));
vi.mock("@/lib/backend", () => ({ getBackendUrl: () => "https://spotv3.vercel.app" }));
vi.mock("@/lib/audio-source", () => ({ resolveDownloadSource: vi.fn() }));
vi.mock("@/lib/connectivity", () => ({ isOnline: () => true }));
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
  key: `native-${index}`,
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
  nativeBridge.enqueueDownload.mockReset().mockResolvedValue(undefined);
  nativeBridge.listDownloads.mockReset().mockResolvedValue({ downloads: [] });
});

describe("cola nativa de descargas", () => {
  it("acepta más de 1.000 pistas; la cola no impone un tope de cantidad", async () => {
    const { queueDownloads } = await import("@/lib/downloads");
    const tracks = Array.from({ length: 1_001 }, (_, index) => makeTrack(index));

    expect(await queueDownloads(tracks)).toBe(1_001);
    expect(nativeBridge.enqueueDownload).toHaveBeenCalledTimes(1_001);
    expect(nativeBridge.listDownloads).toHaveBeenCalledTimes(1);
  });
});
