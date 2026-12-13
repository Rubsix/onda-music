// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

/**
 * El usuario reporta: tras cambiar del «Modo Temática» la cola queda
 * agrupada por temas para siempre. Reproducimos la secuencia entera
 * (play → temática → off) con el puente nativo simulado.
 */

const ondaMock = vi.hoisted(() => {
  const listeners: Array<(snapshot: unknown) => void> = [];
  const emit = (patch: Record<string, unknown>) => {
    for (const listener of [...listeners]) listener(patch);
  };
  return {
    listeners,
    emit,
    addListener: (event: string, cb: (snapshot: unknown) => void) => {
      if (event === "playerState") listeners.push(cb);
      return Promise.resolve({ remove: vi.fn() });
    },
    getState: () => Promise.resolve({
      queue: [], queueIndex: 0, paused: true, buffering: false, positionMs: 0, durationMs: 0,
      volume: 0.8, repeatMode: 0, shuffleEnabled: false, liked: false, sleepAt: null,
      crossfadeSec: 0, crossfading: false, playbackSpeed: 1, pitchSemitones: 0,
      error: null, contextId: null,
    }),
    // El servicio real confirma la cola con un evento playerState; el hook no
    // actualiza el estado React en play()/setQueue() hasta recibirlo.
    setQueue: vi.fn((o: { tracks: unknown[]; index: number; contextId?: string | null }) => {
      emit({ queue: o.tracks, queueIndex: o.index, contextId: o.contextId, paused: false });
      return Promise.resolve();
    }),
    updateQueue: vi.fn((o: { tracks: unknown[]; index: number; contextId?: string | null }) => {
      emit({ queue: o.tracks, queueIndex: o.index, contextId: o.contextId });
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
vi.mock("@/lib/shuffle-modes", async () => {
  const real = await vi.importActual<typeof import("@/lib/shuffle-modes")>("@/lib/shuffle-modes");
  return { ...real, fetchFullRandomTracks: vi.fn().mockResolvedValue([]), fetchSmartRecommendations: vi.fn().mockResolvedValue([]) };
});
vi.mock("@/lib/taste-profile", () => ({ recordEarlySkip: vi.fn(), recordTrackPlay: vi.fn() }));
vi.mock("@/lib/prefetch-batcher", () => ({ createPrefetchBatcher: () => ({ cancel: vi.fn(), schedule: vi.fn() }) }));
vi.mock("@/lib/equalizer", () => ({ syncNativeEqualizer: vi.fn() }));
vi.mock("@/lib/spatial-audio", () => ({ syncNativeSpatial8D: vi.fn() }));
vi.mock("@/hooks/useLikes", () => ({ useLikes: () => ({ likedOf: () => false, setLiked: vi.fn() }) }));

import { NativePlayerProvider } from "@/hooks/native-player";
import { PlayerContext, usePlayerControls, type PlayerApi } from "@/hooks/player-context";
import { memo, useContext } from "react";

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
let playerRenderCount = 0;
let controlsRenderCount = 0;
const ControlsProbe = memo(function ControlsProbe() {
  usePlayerControls();
  // eslint-disable-next-line react-hooks/globals
  controlsRenderCount += 1;
  return null;
});
function Probe() {
  // Patrón de sonda de test: publica el contexto para aserciones externas.
  // eslint-disable-next-line react-hooks/globals
  api = useContext(PlayerContext)!;
  // eslint-disable-next-line react-hooks/globals
  playerRenderCount += 1;
  return <ControlsProbe />;
}

describe("Modo Temática: salir restaura la cola original", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    vi.clearAllMocks();
    playerRenderCount = 0;
    controlsRenderCount = 0;
    ondaMock.listeners.length = 0;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<NativePlayerProvider><Probe /></NativePlayerProvider>);
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("does not rerender controls subscribers for position-only clock updates", async () => {
    const playerRendersBefore = playerRenderCount;
    const controlRendersBefore = controlsRenderCount;

    await act(async () => ondaMock.emit({ positionMs: 1_000 }));

    expect(api.positionMs).toBe(1_000);
    expect(playerRenderCount).toBeGreaterThan(playerRendersBefore);
    expect(controlsRenderCount).toBe(controlRendersBefore);
  });

  it("one tap retries audio when Android says playing but Media3 is not outputting", async () => {
    await act(async () => ondaMock.emit({
      queue: [LINEUP[0]], queueIndex: 0, contextId: "djlivi:session",
      paused: false, buffering: false, playing: false,
    }));

    await act(async () => {
      api.toggle();
      await Promise.resolve();
    });

    expect(ondaMock.control).toHaveBeenCalledWith(expect.objectContaining({ action: "play" }));
  });

  it("play → temática → off: la cola vuelve al orden original del contexto", async () => {
    // 1) El usuario reproduce sus descargas/gustos tal cual están.
    await act(async () => api.play(LINEUP, 0, "offline:all"));
    expect(api.queue.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);

    // 2) Activa el modo temática: la cola se reordena en bloques por tema.
    await act(async () => { await api.setShuffleMode("thematic", LINEUP, "offline:all", true); });
    const themed = api.queue.map((t) => t.key);
    expect(api.shuffleMode).toBe("thematic");
    expect(api.thematicSections.length).toBeGreaterThan(0);
    expect(themed).not.toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(new Set(themed)).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));

    // 3) Desactiva el modo: la barra siembra siempre la lista CANÓNICA de la
    // vista (su orden real, nunca la cola transformada), así la restauración
    // reinstala el orden real y regraba limpia la base guardada.
    await act(async () => { await api.setShuffleMode("off", LINEUP, "offline:all", false); });
    expect(api.shuffleMode).toBe("off");
    expect(api.thematicSections).toEqual([]);
    expect(api.queue.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
  });

  it("temática → shuffle con la lista canónica: ni bloques ni etiquetas temáticas", async () => {
    await act(async () => api.play(LINEUP, 0, "liked:me"));
    await act(async () => { await api.setShuffleMode("thematic", LINEUP, "liked:me", true); });
    expect(api.thematicSections.length).toBeGreaterThan(0);
    await act(async () => { await api.setShuffleMode("shuffle", LINEUP, "liked:me", true); });
    expect(api.shuffleMode).toBe("shuffle");
    expect(api.thematicSections).toEqual([]);
    expect(new Set(api.queue.map((t) => t.key))).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
  });

  it("defensa: aunque llegue una semilla contaminada, off nunca deja etiquetas temáticas", async () => {
    await act(async () => api.play(LINEUP, 0, "offline")); 
    await act(async () => { await api.setShuffleMode("thematic", LINEUP, "offline", true); });
    expect(api.queue.some((t) => Boolean(t.themeTag))).toBe(true);
    // Semilla contaminada (la propia cola temática, como hacía la barra antes).
    const contaminatedSeed = api.queue;
    await act(async () => { await api.setShuffleMode("off", contaminatedSeed, "offline", false); });
    expect(api.shuffleMode).toBe("off");
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
    expect(new Set(api.queue.map((t) => t.key))).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));
  });
});
