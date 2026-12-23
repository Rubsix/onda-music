import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpArtist, Track } from "@/lib/types";

const mocks = vi.hoisted(() => ({
  cancelDownload: vi.fn(async (_key: string) => undefined),
  dismissDownload: vi.fn(async (_key: string) => undefined),
  getDownloadJobs: vi.fn(() => [] as any[]),
  queueDownloads: vi.fn(async () => 0),
  refreshDownloadSnapshot: vi.fn(async () => [] as any[]),
  removeDownloadFromPlaylist: vi.fn(async (_key: string, _playlistId: string) => undefined),
  getOfflineEntries: vi.fn(() => [] as any[]),
  getOfflineTrack: vi.fn(() => undefined as any),
  removeTrackOffline: vi.fn(async (_key: string) => undefined),
  fetchSmartRecommendations: vi.fn(async () => [] as Track[]),
  sp: vi.fn(async () => ({ tracks: [] as any[] })),
  offlineKeys: new Set<string>(),
}));

vi.mock("@/lib/downloads", () => ({
  cancelDownload: mocks.cancelDownload,
  dismissDownload: mocks.dismissDownload,
  getDownloadJobs: mocks.getDownloadJobs,
  queueDownloads: mocks.queueDownloads,
  refreshDownloadSnapshot: mocks.refreshDownloadSnapshot,
  removeDownloadFromPlaylist: mocks.removeDownloadFromPlaylist,
}));
vi.mock("@/lib/offline", () => ({
  getOfflineEntries: mocks.getOfflineEntries,
  getOfflineTrack: (key: string) => mocks.offlineKeys.has(key) ? { key } : undefined,
  removeTrackOffline: mocks.removeTrackOffline,
}));
vi.mock("@/lib/download-collections", () => ({
  downloadPlaylistFor: (playlists: { id: string }[] | undefined, id: string) => playlists?.find((playlist) => playlist.id === id),
  mergeDownloadPlaylists: (current: any[] | undefined, playlist: any) => {
    if (!playlist) return current ?? [];
    return [...(current ?? []).filter((item) => item.id !== playlist.id), playlist];
  },
}));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));
vi.mock("@/lib/connectivity", () => ({ isOnline: () => true }));
vi.mock("@/lib/api", () => ({ sp: mocks.sp }));
vi.mock("@/lib/shuffle-modes", () => ({
  fetchSmartRecommendations: mocks.fetchSmartRecommendations,
  normTrackSignature: (track: Track) => `${track.title.toLowerCase()}|${track.artists.map((artist) => artist.name.toLowerCase()).join("|")}`,
}));
vi.mock("@/lib/types", () => ({ toTrack: (track: Track) => track }));

const makeTrack = (key: string, title = key): Track => ({
  key,
  spotifyId: `spotify-${key}`,
  uri: `spotify:track:${key}`,
  title,
  artists: [{ id: "artist-1", name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
});
const weekly = { id: "onda:weekly-offline", name: "Sin conexión", image: null };

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  mocks.cancelDownload.mockReset().mockResolvedValue(undefined);
  mocks.dismissDownload.mockReset().mockResolvedValue(undefined);
  mocks.getDownloadJobs.mockReset().mockReturnValue([]);
  mocks.queueDownloads.mockReset().mockResolvedValue(0);
  mocks.refreshDownloadSnapshot.mockReset().mockResolvedValue([]);
  mocks.removeDownloadFromPlaylist.mockReset().mockResolvedValue(undefined);
  mocks.getOfflineEntries.mockReset().mockReturnValue([]);
  mocks.removeTrackOffline.mockReset().mockResolvedValue(undefined);
  mocks.fetchSmartRecommendations.mockReset().mockResolvedValue([]);
  mocks.sp.mockReset().mockResolvedValue({ tracks: [] });
  mocks.offlineKeys.clear();
});

describe("weekly offline playlist", () => {
  it("deduplicates by track identity, prioritizes recommendations, and annotates saved tracks", async () => {
    const { selectWeeklyOfflineTracks } = await import("@/lib/offline-weekly");
    const recommended = [makeTrack("one", "Same Song"), makeTrack("duplicate", "Same Song"), makeTrack("two", "Another")];
    const fallback = [makeTrack("three", "Third")];

    const selected = selectWeeklyOfflineTracks(recommended, fallback, 3);

    expect(selected.map((track) => track.key)).toEqual(["one", "two", "three"]);
    expect(selected.every((track) => track.isRecommended && track.recommendBadge === "Sin conexión")).toBe(true);
    expect(selected[0].recommendationReason).toContain("artistas afines");
    expect(selected.every((track) => track.themeTag === undefined)).toBe(true);
  });

  it("scopes the seven-day refresh marker to the user", async () => {
    const { getWeeklyOfflineLastRefresh, isWeeklyOfflineRefreshDue, WEEKLY_OFFLINE_REFRESH_MS } = await import("@/lib/offline-weekly");
    const now = 1_800_000_000_000;
    localStorage.setItem("onda.weeklyOffline.v1:user%2Fone", String(now));

    expect(getWeeklyOfflineLastRefresh("user/one")).toBe(now);
    expect(isWeeklyOfflineRefreshDue("user/one", now + WEEKLY_OFFLINE_REFRESH_MS - 1)).toBe(false);
    expect(isWeeklyOfflineRefreshDue("user/one", now + WEEKLY_OFFLINE_REFRESH_MS)).toBe(true);
    expect(isWeeklyOfflineRefreshDue("user/two", now)).toBe(true);
  });

  it("keeps the previous week untouched when fewer than 30 unique tracks are available", async () => {
    const { refreshWeeklyOfflinePlaylist } = await import("@/lib/offline-weekly");
    mocks.fetchSmartRecommendations.mockResolvedValue([makeTrack("one"), makeTrack("two")]);

    const result = await refreshWeeklyOfflinePlaylist({
      userId: "listener",
      seedTracks: [makeTrack("seed")],
      topArtists: [],
      online: true,
      now: 123_000,
    });

    expect(result.status).toBe("insufficient");
    expect(result.status === "insufficient" && result.available).toBe(3);
    expect(mocks.refreshDownloadSnapshot).toHaveBeenCalledOnce();
    expect(mocks.queueDownloads).not.toHaveBeenCalled();
    expect(mocks.dismissDownload).not.toHaveBeenCalled();
    expect(localStorage.getItem("onda.weeklyOffline.v1:listener")).toBeNull();
  });

  it("con la descarga automática apagada pregunta antes y, si dice «Ahora no», no descarga nada", async () => {
    const { refreshWeeklyOfflinePlaylist, setWeeklyOfflineAutoDownload } = await import("@/lib/offline-weekly");
    mocks.fetchSmartRecommendations.mockResolvedValue(Array.from({ length: 30 }, (_, index) => makeTrack(`ask-${index}`)));
    setWeeklyOfflineAutoDownload(false);
    const confirm = vi.fn(async () => false);

    const result = await refreshWeeklyOfflinePlaylist({ userId: "asker", seedTracks: [], topArtists: [], online: true, now: 55_000, confirm });

    expect(confirm).toHaveBeenCalledWith(30);
    expect(result.status).toBe("declined");
    expect(mocks.queueDownloads).not.toHaveBeenCalled();
    expect(mocks.dismissDownload).not.toHaveBeenCalled();
    expect(localStorage.getItem("onda.weeklyOffline.v1:asker")).toBe("55000");

    // Si acepta, descarga como siempre.
    localStorage.removeItem("onda.weeklyOffline.v1:asker");
    const accept = vi.fn(async () => true);
    const accepted = await refreshWeeklyOfflinePlaylist({ userId: "asker", seedTracks: [], topArtists: [], online: true, now: 56_000, confirm: accept });
    expect(accept).toHaveBeenCalledOnce();
    expect(accepted.status).toBe("updated");
    expect(mocks.queueDownloads).toHaveBeenCalledOnce();
    setWeeklyOfflineAutoDownload(true);
  });

  it("replaces stale automatic files but only removes weekly membership from manual and legacy downloads", async () => {
    const { refreshWeeklyOfflinePlaylist, WEEKLY_OFFLINE_PLAYLIST } = await import("@/lib/offline-weekly");
    const tracks = Array.from({ length: 30 }, (_, index) => makeTrack(`new-${index}`));
    mocks.fetchSmartRecommendations.mockResolvedValue(tracks);
    mocks.getOfflineEntries.mockReturnValue([
      { key: "manual-old", origin: "manual", playlists: [{ ...weekly, position: 0 }] },
      { key: "legacy-old", playlists: [{ ...weekly, position: 1 }] },
      { key: "automatic-old", origin: "automatic", playlists: [{ ...weekly, position: 2 }] },
    ]);
    mocks.getDownloadJobs.mockReturnValue([
      { key: "automatic-queued", origin: "automatic", status: "queued", playlists: [{ ...weekly, position: 3 }] },
    ]);
    mocks.offlineKeys.add("automatic-old");
    mocks.queueDownloads.mockResolvedValue(30);

    const result = await refreshWeeklyOfflinePlaylist({
      userId: "listener",
      seedTracks: [],
      topArtists: [] as SpArtist[],
      online: true,
      now: 987_654,
    });

    expect(result.status).toBe("updated");
    expect(mocks.removeDownloadFromPlaylist).toHaveBeenCalledWith("manual-old", WEEKLY_OFFLINE_PLAYLIST.id);
    expect(mocks.removeDownloadFromPlaylist).toHaveBeenCalledWith("legacy-old", WEEKLY_OFFLINE_PLAYLIST.id);
    expect(mocks.dismissDownload).toHaveBeenCalledWith("automatic-old");
    expect(mocks.removeTrackOffline).toHaveBeenCalledWith("automatic-old");
    expect(mocks.cancelDownload).toHaveBeenCalledWith("automatic-queued");
    expect(mocks.dismissDownload).toHaveBeenCalledWith("automatic-queued");
    expect(mocks.removeTrackOffline).not.toHaveBeenCalledWith("manual-old");
    expect(mocks.removeTrackOffline).not.toHaveBeenCalledWith("legacy-old");
    expect(mocks.queueDownloads).toHaveBeenCalledWith(
      tracks.map((track) => expect.objectContaining({ key: track.key })),
      expect.objectContaining({ id: WEEKLY_OFFLINE_PLAYLIST.id, name: WEEKLY_OFFLINE_PLAYLIST.name }),
      { origin: "automatic" },
    );
    expect(localStorage.getItem("onda.weeklyOffline.v1:listener")).toBe("987654");
  });
});

describe("cantidad y mezcla de «Sin conexión»", () => {
  const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => makeTrack(`${prefix}${i}`));

  it("respeta la proporción y las intercala", async () => {
    const { mixWeeklyOfflineTracks } = await import("@/lib/offline-weekly");
    const out = mixWeeklyOfflineTracks(many("gusta", 40), many("nueva", 40), 20, 30);
    expect(out).toHaveLength(20);
    expect(out.filter((t) => t.recommendBadge === "Nueva para ti")).toHaveLength(6);
    expect(out.filter((t) => t.recommendBadge === "Te gusta")).toHaveLength(14);
    // Intercaladas: las nuevas no quedan todas al principio ni al final.
    const firstHalf = out.slice(0, 10).filter((t) => t.recommendBadge === "Nueva para ti").length;
    expect(firstHalf).toBeGreaterThanOrEqual(2);
    expect(firstHalf).toBeLessThanOrEqual(4);
  });

  it("toda a la izquierda solo lo que te gusta; toda a la derecha solo nuevas", async () => {
    const { mixWeeklyOfflineTracks } = await import("@/lib/offline-weekly");
    expect(mixWeeklyOfflineTracks(many("g", 30), many("n", 30), 10, 0).every((t) => t.key.startsWith("g"))).toBe(true);
    expect(mixWeeklyOfflineTracks(many("g", 30), many("n", 30), 10, 100).every((t) => t.key.startsWith("n"))).toBe(true);
  });

  it("si un lado no alcanza, completa con el otro, y una canción que te gusta nunca cuenta como nueva", async () => {
    const { mixWeeklyOfflineTracks } = await import("@/lib/offline-weekly");
    const out = mixWeeklyOfflineTracks(many("g", 30), [makeTrack("g0"), makeTrack("n1")], 10, 100);
    expect(out).toHaveLength(10);
    expect(out.filter((t) => t.recommendBadge === "Nueva para ti").map((t) => t.key)).toEqual(["n1"]);
  });

  it("limita la configuración y la guarda", async () => {
    const { normalizeWeeklyOfflineSettings, saveWeeklyOfflineSettings, getWeeklyOfflineSettings } = await import("@/lib/offline-weekly");
    expect(normalizeWeeklyOfflineSettings({ count: 500, newShare: -20 })).toEqual({ enabled: true, count: 100, newShare: 0 });
    expect(normalizeWeeklyOfflineSettings({ count: 23, newShare: 47 })).toEqual({ enabled: true, count: 25, newShare: 50 });
    saveWeeklyOfflineSettings({ count: 40, newShare: 80 });
    expect(getWeeklyOfflineSettings()).toEqual({ enabled: true, count: 40, newShare: 80 });
  });

  it("apagada no descarga nada", async () => {
    const { refreshWeeklyOfflinePlaylist, saveWeeklyOfflineSettings } = await import("@/lib/offline-weekly");
    saveWeeklyOfflineSettings({ enabled: false });
    const result = await refreshWeeklyOfflinePlaylist({ userId: "listener", seedTracks: [], topArtists: [], online: true });
    expect(result.status).toBe("disabled");
    expect(mocks.queueDownloads).not.toHaveBeenCalled();
  });

  it("descarga la cantidad elegida mezclando lo que te gusta con lo nuevo", async () => {
    const { refreshWeeklyOfflinePlaylist, saveWeeklyOfflineSettings } = await import("@/lib/offline-weekly");
    saveWeeklyOfflineSettings({ count: 20, newShare: 50 });
    mocks.fetchSmartRecommendations.mockResolvedValue(many("nueva", 30));
    mocks.queueDownloads.mockResolvedValue(20);
    const result = await refreshWeeklyOfflinePlaylist({
      userId: "listener", seedTracks: many("gusta", 30), topArtists: [], online: true, now: 5_000, random: () => 0.5,
    });
    expect(result.status).toBe("updated");
    const tracks = result.status === "updated" ? result.tracks : [];
    expect(tracks).toHaveLength(20);
    expect(tracks.filter((t) => t.key.startsWith("nueva"))).toHaveLength(10);
  });
});
