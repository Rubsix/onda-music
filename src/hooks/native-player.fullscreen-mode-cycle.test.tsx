// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

/**
 * Segunda hornada del bug temático. El usuario: «En descargas no funciona y
 * en el resto la solución es momentánea: al volver a la lista vuelve el bug».
 *
 * Flujos confirmados con el usuario:
 *  - En Descargas cambia de modo desde la pantalla «Sonando» (fullscreen),
 *    que CICLA modos sin semilla: off→shuffle→smart→thematic→fullrandom→off.
 *  - El bug vuelve al cambiar de pantalla y regresar a la lista.
 *  - Lo agrupado se ve EN LA PROPIA LISTA (cabeceras de tema).
 *
 * Este test reproduce esos flujos con el puente nativo simulado, con la cola
 * persistida entre "arranques" como hace el servicio Android.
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

describe("Modo Temática: ciclo fullscreen «Sonando» (Descargas y offline)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const mount = async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<NativePlayerProvider><Probe /></NativePlayerProvider>);
    });
  };
  const unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  beforeEach(async () => {
    vi.clearAllMocks();
    ondaMock.listeners.length = 0;
    ondaMock.resetPersisted();
    fullRandomMock.mockReset();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await mount();
  });
  afterEach(unmount);

  it("fullscreen sin red: thematic→fullrandom falla y NO bloquea la salida a off", async () => {
    ondaMock.resetPersisted();
    await act(async () => api.play(LINEUP, 0, "offline"));
    await act(async () => { await api.setShuffleMode("thematic"); });
    expect(api.shuffleMode).toBe("thematic");
    // Sin conexión (Descargas): Full Random no puede buscar en Spotify.
    fullRandomMock.mockRejectedValue(new Error("sin red"));
    await act(async () => { await api.setShuffleMode("fullrandom"); });
    expect(api.shuffleMode).toBe("thematic"); // rollback: sigue el modo anterior
    // El usuario aún puede salir a off cuando cycle vuelva a intentarlo:
    await act(async () => { await api.setShuffleMode("off"); });
    expect(api.shuffleMode).toBe("off");
    expect(api.queue.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
  });

  it("fullscreen con red: tras off, un remount del provider (navegar y volver) NO reagrupa", async () => {
    fullRandomMock.mockResolvedValue([track("r1", "Random 1"), track("r2", "Random 2")]);
    await act(async () => api.play(LINEUP, 0, "liked"));
    await act(async () => { await api.setShuffleMode("thematic"); });
    await act(async () => { await api.setShuffleMode("fullrandom"); });
    expect(api.shuffleMode).toBe("fullrandom");
    await act(async () => { await api.setShuffleMode("off"); });
    expect(api.queue.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);

    // Navegar y volver: la vista se remonta; el provider persiste. Pero si el
    // servicio reenvía su estado persistido (appStateChange / playerState), el
    // ref local no debe volver a contaminarse con una cola temática vieja.
    await unmount();
    await act(async () => {
      for (const cb of [...ondaMock.listeners]) cb(ondaMock.snapshot());
    });
    await mount();
    expect(api.shuffleMode).toBe("off");
    expect(api.queue.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
  });

  it("arranque con cola persistida etiquetada: la base nace limpia y off no regresa etiquetas", async () => {
    // El servicio restaura la última cola (temática, con etiquetas) del cierre.
    await unmount();
    const tagged = LINEUP.map((t, i) => ({ ...t, themeTag: i % 2 ? "🌧️ Lluvia" : "🌞 Verano" }));
    ondaMock.seedPersisted({ queue: [...tagged].reverse(), queueIndex: 0, contextId: "liked" });
    await mount();
    // Activa temática sin semilla (panel «Sonando») y vuelve a off:
    await act(async () => { await api.setShuffleMode("thematic"); });
    await act(async () => { await api.setShuffleMode("off"); });
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
    expect(new Set(api.queue.map((t) => t.key))).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));
  });

  it("tocar una canción con el modo activo no siembra etiquetas en la base", async () => {
    // Con temática activo el usuario toca una canción: la vista le pasa al
    // reproductor la lista transformada, etiquetas incluidas.
    await act(async () => api.play(LINEUP, 0, "liked"));
    await act(async () => { await api.setShuffleMode("thematic", LINEUP, "liked", true); });
    const themedVisible = api.queue; // lo que la vista está mostrando (con themeTag)
    await act(async () => api.play(themedVisible, 2, "liked"));
    await act(async () => { await api.setShuffleMode("off"); });
    expect(api.shuffleMode).toBe("off");
    expect(api.queue.every((t) => !t.themeTag)).toBe(true);
    expect(new Set(api.queue.map((t) => t.key))).toEqual(new Set(["t1", "t2", "t3", "t4", "t5", "t6"]));
  });
});
