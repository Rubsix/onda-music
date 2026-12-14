// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

/**
 * Bug reportado: con el aleatorio activo, elegir otra lista o canción
 * mantenía el botón encendido pero la cola nueva sonaba en orden normal.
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

const BIG = Array.from({ length: 12 }, (_, i) => track(`n${i}`, `Nueva ${i}`));
const isOrdered = (queue: Track[]) => queue.every((t, i) => t.key === BIG[i]?.key);

describe("Aleatorio activo + lista nueva", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    ondaMock.resetPersisted();
    ondaMock.setQueue.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<NativePlayerProvider><Probe /></NativePlayerProvider>); });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const lastQueue = () => ondaMock.setQueue.mock.calls.at(-1)![0] as { tracks: Track[]; index: number; contextId?: string | null };

  it("con Aleatorio, la lista nueva entra barajada y empieza por la canción tocada", async () => {
    await act(async () => { api.play(LINEUP, 0, "playlist:vieja"); });
    await act(async () => { await api.setShuffleMode("shuffle"); });
    await act(async () => { api.play(BIG, 4, "playlist:nueva"); });
    const sent = lastQueue();
    expect(api.shuffleMode).toBe("shuffle");
    expect(sent.contextId).toBe("playlist:nueva");
    expect(sent.index).toBe(0);
    expect(sent.tracks[0].key).toBe("n4");
    expect(sent.tracks).toHaveLength(12);
    expect(new Set(sent.tracks.map((t) => t.key)).size).toBe(12);
    expect(isOrdered(sent.tracks)).toBe(false);
  });

  it("apagar el aleatorio después restaura el orden de la lista NUEVA", async () => {
    await act(async () => { api.play(LINEUP, 0, "playlist:vieja"); });
    await act(async () => { await api.setShuffleMode("shuffle"); });
    await act(async () => { api.play(BIG, 0, "playlist:nueva"); });
    await act(async () => { await api.setShuffleMode("off"); });
    expect(ondaMock.updateQueue.mock.calls.at(-1)![0].tracks.map((t: Track) => t.key)).toEqual(BIG.map((t) => t.key));
  });

  it("sin aleatorio, la lista sigue en orden", async () => {
    await act(async () => { api.play(BIG, 3, "playlist:nueva"); });
    expect(lastQueue().index).toBe(3);
    expect(isOrdered(lastQueue().tracks)).toBe(true);
  });
});
