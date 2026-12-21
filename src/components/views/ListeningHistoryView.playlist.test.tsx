import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const mocks = vi.hoisted(() => ({
  history: [] as { id: string; track: Track; playedAt: number }[],
  createPlaylist: vi.fn(async () => "history-playlist"),
  addTracksToPlaylist: vi.fn(async () => undefined),
  toast: vi.fn(),
}));

vi.mock("@/hooks/player", () => ({
  usePlayer: () => ({
    current: null,
    buffering: false,
    paused: true,
    play: vi.fn(),
    seek: vi.fn(),
    toggle: vi.fn(),
  }),
}));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  useLocalPlaylists: () => ({
    createPlaylist: mocks.createPlaylist,
    addTracksToPlaylist: mocks.addTracksToPlaylist,
  }),
}));
vi.mock("@/lib/listening-history", () => ({
  clearListeningHistory: vi.fn(),
  exportListeningHistoryBackup: vi.fn(() => "{}"),
  importListeningHistoryBackup: vi.fn(),
  LISTENING_HISTORY_LIMIT: 1000,
  previewListeningHistoryBackup: vi.fn(),
  removeListeningEntry: vi.fn(),
  useListeningHistory: () => mocks.history,
}));
vi.mock("@/components/ui", () => ({ Cover: ({ alt = "" }: { alt?: string }) => <span aria-label={alt} /> }));
vi.mock("@/components/ConfirmDialog", () => ({ default: () => null }));
vi.mock("@/lib/toast", () => ({ toast: mocks.toast }));
vi.mock("@/lib/listening-archive", () => ({ useListeningArchive: () => [] }));
vi.mock("@/lib/annual-wrapped", () => ({
  buildAnnualWrappedStats: () => null,
  isAnnualWrappedAvailable: () => false,
}));
vi.mock("@/lib/wrapped", () => ({
  buildWrappedStats: () => null,
  latestWrappedMonth: () => null,
  monthLabelOf: () => "",
}));
vi.mock("@/components/WrappedStory", () => ({ default: () => null }));
vi.mock("@/lib/session-client", () => ({ useClientSession: () => null }));
vi.mock("@/lib/saved-moments", () => ({
  deleteSavedMoment: vi.fn(),
  useSavedMoments: () => [],
}));
vi.mock("@/lib/music-cloud-sync", () => ({
  checkMusicCloudSyncAvailability: vi.fn(async () => ({ available: false, authenticated: false })),
  deleteMusicCloudCopy: vi.fn(),
  enableMusicCloudSync: vi.fn(),
  setMusicCloudSyncEnabled: vi.fn(),
  syncMusicCloudNow: vi.fn(),
  useMusicCloudSyncEnabled: () => false,
  useMusicCloudSyncStatus: () => ({ state: "idle", message: "" }),
}));

import ListeningHistoryView from "./ListeningHistoryView";

const makeTrack = (key: string, title: string): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title,
  artists: [{ id: `artist-${key}`, name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
});
const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("ListeningHistoryView playlist action", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    mocks.history = [
      { id: "a-latest", track: makeTrack("a", "Canción A"), playedAt: 30 },
      { id: "b", track: makeTrack("b", "Canción B"), playedAt: 20 },
      { id: "a-older", track: makeTrack("a", "Canción A"), playedAt: 10 },
    ];
    mocks.createPlaylist.mockReset().mockResolvedValue("history-playlist");
    mocks.addTracksToPlaylist.mockReset().mockResolvedValue(undefined);
    mocks.toast.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("saves the most-replayed unique tracks from history into a playlist", async () => {
    await act(async () => root.render(<ListeningHistoryView />));
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Guardar selección en playlist"));
    expect(save).toBeDefined();

    await act(async () => {
      save?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.createPlaylist).toHaveBeenCalledWith(
      "ONDA · Más escuchadas del historial",
      expect.stringContaining("historial de escucha"),
      null,
      // Canciones de Spotify: la lista puede vincularse a Spotify.
      { localOnly: false },
    );
    expect(mocks.addTracksToPlaylist).toHaveBeenCalledWith("history-playlist", [
      expect.objectContaining({ key: "a" }),
      expect.objectContaining({ key: "b" }),
    ]);
    expect(container.textContent).toContain("Guardada en Mis playlists");
  });
});
