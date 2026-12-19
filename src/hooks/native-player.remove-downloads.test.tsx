// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

/**
 * Bug reportado: borrar una canción de Descargas la dejaba en la cola. Ahora
 * sale de la cola; si era la que sonaba, sigue la próxima.
 */

const ondaMock = vi.hoisted(() => {
  const listeners: Array<(snapshot: unknown) => void> = [];
  let persisted: { queue: unknown[]; queueIndex: number; contextId: string | null } = {
    queue: [], queueIndex: 0, contextId: null,
  };
  const emit = (patch: Record<string, unknown>) => {
    for (const listener of [...listeners]) listener(patch);
  };
  const snapshot = () => ({
    queue: persisted.queue as Track[], queueIndex: persisted.queueIndex, paused: true,
    buffering: false, positionMs: 0, durationMs: 0, volume: 0.8, repeatMode: 0,
    shuffleEnabled: false, liked: false, sleepAt: null, crossfadeSec: 0, crossfading: false,
    playbackSpeed: 1, pitchSemitones: 0, error: null, contextId: persisted.contextId,
  });
  return {
    listeners,
    snapshot,
    resetPersisted() { persisted = { queue: [], queueIndex: 0, contextId: null }; },
    seedPersisted(state: { queue: Track[]; queueIndex: number; contextId: string | null }) { persisted = state; },
    addListener: (event: string, cb: (snapshot: unknown) => void) => {
      if (event === "playerState") listeners.push(cb);
      return Promise.resolve({ remove: vi.fn() });
    },
    getState: () => Promise.resolve(snapshot()),
    setQueue: vi.fn((o: { tracks: Track[]; index: number; contextId?: string | null }) => {
      persisted = { queue: o.tracks, queueIndex: o.index, contextId: o.contextId ?? null };
      emit({ ...snapshot(), paused: false });
      return Promise.resolve();
    }),
    updateQueue: vi.fn((o: { tracks: Track[]; index: number; contextId?: string | null }) => {
      persisted = { queue: o.tracks, queueIndex: o.index, contextId: o.contextId ?? persisted.contextId };
      emit(snapshot());
      return Promise.resolve();
    }),
    control: vi.fn<(o: unknown) => Promise<void>>().mockResolvedValue(undefined),
    getRadio: vi.fn().mockResolvedValue({ tracks: [] }),
    prefetch: vi.fn().mockResolvedValue(undefined),
    setPlaybackParameters: vi.fn().mockResolvedValue(undefined),
    getPendingNotificationActions: vi.fn().mockResolvedValue({ actions: [] }),
    ackNotificationAction: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/lib/native", () => ({ Onda: ondaMock }));
vi.mock("@capacitor/app", () => ({ App: { addListener: () => Promise.resolve({ remove: vi.fn() }) } }));
vi.mock("@/lib/backend", () => ({ apiFetch: vi.fn(), getBackendUrl: () => "https://t" }));
vi.mock("@/lib/api", () => ({ sp: vi.fn(), sessionHeaders: () => ({}) }));
vi.mock("@/lib/downloads", () => ({ queueDownloads: vi.fn() }));
vi.mock("@/lib/offline", () => ({ removeTrackOffline: vi.fn() }));
vi.mock("@/lib/smart-continuation", () => ({ buildSmartContinuation: vi.fn().mockResolvedValue([]) }));
const fullRandomMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/shuffle-modes", async () => {
  const real = await vi.importActual<typeof import("@/lib/shuffle-modes")>("@/lib/shuffle-modes");
  return { ...real, fetchFullRandomTracks: fullRandomMock, fetchSmartRecommendations: vi.fn().mockResolvedValue([]) };
});
vi.mock("@/lib/taste-profile", () => ({ recordEarlySkip: vi.fn(), recordTrackPlay: vi.fn() }));
vi.mock("@/lib/prefetch-batcher", () => ({ createPrefetchBatcher: () => ({ cancel: vi.fn(), schedule: vi.fn() }) }));
vi.mock("@/lib/equalizer", () => ({ syncNativeEqualizer: vi.fn() }));
vi.mock("@/lib/spatial-audio", () => ({ syncNativeSpatial8D: vi.fn() }));
vi.mock("@/hooks/useLikes", () => ({ useLikes: () => ({ likedOf: () => false, setLiked: vi.fn() }) }));

import { NativePlayerProvider } from "@/hooks/native-player";
import { removeTrackOffline } from "@/lib/offline";
import { PlayerContext, type PlayerApi } from "@/hooks/player-context";
import { useContext } from "react";

const track = (id: string, title: string): Track => ({
  key: id, spotifyId: id, uri: `spotify:track:${id}`, title, artists: [{ id: "a1", name: "Artista" }],
  album: { id: "al1", name: "Album A" }, image: null, durationMs: 200_000, explicit: false,
});

const LINEUP = [
  track("t1", "Sol de Verano"),
  track("t2", "Lluvia suave"),
  track("t3", "Noche urbana"),
  track("t4", "Sol brilla"),
  track("t5", "Lluvia triste"),
  track("t6", "Noche bella"),
];

let api: PlayerApi;
function Probe() {
  // Patrón de sonda de test: publica el contexto para aserciones externas.
  // eslint-disable-next-line react-hooks/globals
  api = useContext(PlayerContext)!;
  return null;
}

describe("Borrar descargas quita esas canciones de la cola", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    ondaMock.resetPersisted();
    ondaMock.setQueue.mockClear();
    ondaMock.updateQueue.mockClear();
    ondaMock.control.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<NativePlayerProvider><Probe /></NativePlayerProvider>); });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const keys = (list: Track[]) => list.map((t) => t.key);

  it("quitar las que siguen no corta la que suena", async () => {
    await act(async () => { api.play(LINEUP, 1, "offline"); });
    ondaMock.setQueue.mockClear();
    let removed = 0;
    await act(async () => { removed = await api.removeTracksFromQueue(["t4", "t6"]); });
    expect(removed).toBe(2);
    expect(ondaMock.setQueue).not.toHaveBeenCalled();
    const sent = ondaMock.updateQueue.mock.calls.at(-1)![0];
    expect(keys(sent.tracks)).toEqual(["t1", "t2", "t3", "t5"]);
    expect(sent.index).toBe(1);
    expect(api.current?.key).toBe("t2");
  });

  it("si se borra la que suena, pasa a la siguiente que queda", async () => {
    await act(async () => { api.play(LINEUP, 1, "offline"); });
    ondaMock.setQueue.mockClear();
    await act(async () => { api.removeTracksFromQueue(["t2", "t3"]); });
    const sent = ondaMock.setQueue.mock.calls.at(-1)![0] as { tracks: Track[]; index: number; play: boolean; contextId: string | null };
    expect(keys(sent.tracks)).toEqual(["t1", "t4", "t5", "t6"]);
    expect(sent.index).toBe(1);
    expect(sent.play).toBe(true);
    expect(sent.contextId).toBe("offline");
    expect(api.current?.key).toBe("t4");
  });

  it("si se borran todas, la cola queda vacía", async () => {
    await act(async () => { api.play(LINEUP.slice(0, 2), 0, "offline"); });
    ondaMock.setQueue.mockClear();
    await act(async () => { api.removeTracksFromQueue(["t1", "t2"]); });
    expect(ondaMock.setQueue).not.toHaveBeenCalled();
    expect(ondaMock.control).toHaveBeenCalledWith({ action: "clearQueue" });
    expect(api.queue).toEqual([]);
    expect(api.current).toBeNull();
  });

  it("canciones que no están en la cola no cambian nada", async () => {
    await act(async () => { api.play(LINEUP, 0, "offline"); });
    ondaMock.setQueue.mockClear();
    ondaMock.updateQueue.mockClear();
    let removed = -1;
    await act(async () => { removed = await api.removeTracksFromQueue(["otra"]); });
    expect(removed).toBe(0);
    expect(ondaMock.setQueue).not.toHaveBeenCalled();
    expect(ondaMock.updateQueue).not.toHaveBeenCalled();
  });

  it("quitar la descarga de la que suena la saca de la cola antes de borrar el archivo", async () => {
    await act(async () => { api.play(LINEUP, 2, "offline"); });
    ondaMock.setQueue.mockClear();
    const removeFile = vi.mocked(removeTrackOffline);
    removeFile.mockClear();
    await act(async () => { await api.removeOfflineCurrent(); });
    const sent = ondaMock.setQueue.mock.calls.at(-1)![0] as { tracks: Track[]; index: number };
    expect(keys(sent.tracks)).toEqual(["t1", "t2", "t4", "t5", "t6"]);
    expect(sent.index).toBe(2);
    expect(api.current?.key).toBe("t4");
    expect(removeFile).toHaveBeenCalledWith("t3");
    expect(ondaMock.setQueue.mock.invocationCallOrder[0]).toBeLessThan(removeFile.mock.invocationCallOrder[0]);
  });

  it("al apagar el aleatorio, las borradas no vuelven a la cola", async () => {
    await act(async () => { api.play(LINEUP, 0, "offline"); });
    await act(async () => { await api.setShuffleMode("shuffle"); });
    const playing = api.current!.key;
    const gone = LINEUP.map((t) => t.key).filter((key) => key !== playing).slice(0, 2);
    await act(async () => { api.removeTracksFromQueue(gone); });
    await act(async () => { await api.setShuffleMode("off"); });
    const restored = keys(ondaMock.updateQueue.mock.calls.at(-1)![0].tracks);
    expect(restored).toHaveLength(4);
    for (const key of gone) expect(restored).not.toContain(key);
  });
});
