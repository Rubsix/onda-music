import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track, View } from "@/lib/types";

/**
 * El usuario pidió que tocar la barra de reproducción abra un menú de la
 * canción estilo Spotify. Contrato del menú: muestra las acciones ya
 * implementadas (compartir, playlist, fila, álbum/artista, jam, descarga,
 * dedicatoria, apagado automático y radio) y cada fila ejecuta la acción
 * real y cierra la hoja.
 */

vi.mock("@/lib/api", () => ({ sp: vi.fn(), spAllFast: vi.fn(async () => []) }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/DedicateModal", () => ({ openDedicate: vi.fn() }));
vi.mock("@/lib/downloads", () => ({ queueDownloads: vi.fn(async () => 1) }));
vi.mock("@/lib/offline", () => ({
  removeTrackOffline: vi.fn(async () => undefined),
  useOfflineIndex: () => [],
  useOnline: () => true,
}));
vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/useLikes", () => ({
  canLike: () => true,
  useLikes: () => ({ likedOf: () => false, toggle: vi.fn() }),
}));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  getLocalPlaylistById: () => null,
  useLocalPlaylists: () => ({ playlists: [], addTrackToPlaylist: vi.fn() }),
}));
vi.mock("swr", () => ({ default: () => ({ data: undefined }), useSWRConfig: () => ({ mutate: vi.fn() }) }));

const { addToQueue, startRadio, playerStub } = vi.hoisted(() => {
  const addToQueue = vi.fn();
  const startRadio = vi.fn(async () => undefined);
  const playerStub = {
    addToQueue,
    startRadio,
    setSleepTimer: vi.fn(),
    sleepAt: null as number | null,
    positionMs: 0,
  };
  return { addToQueue, startRadio, playerStub };
});

vi.mock("@/hooks/player", () => ({
  primeVideoIds: vi.fn(),
  usePlayer: () => playerStub,
}));

import TrackSheet from "./TrackSheet";

const track: Track = {
  key: "sp:here-to-stay",
  spotifyId: "0abcdefghijklmnopqrstu",
  uri: "spotify:track:0abcdefghijklmnopqrstu",
  title: "here to stay",
  artists: [{ id: "artist-1", name: "Shiro SAGISU" }],
  album: { id: "album-1", name: "Bleach OST 2" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};

let host: HTMLDivElement;
let root: Root;
const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function buttonByText(text: string): HTMLButtonElement | null {
  return (
    Array.from(document.querySelectorAll("button")).find((button) =>
      (button.textContent ?? "").includes(text),
    ) ?? null
  );
}

describe("menú de la canción (hoja estilo Spotify)", () => {
  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    vi.clearAllMocks();
  });

  it("muestra las opciones implementadas con la canción en cabecera", () => {
    const onClose = vi.fn();
    const navigate = vi.fn();
    act(() => root.render(<TrackSheet track={track} onClose={onClose} navigate={navigate} canJam />));

    expect(document.body.textContent).toContain("here to stay");
    expect(document.body.textContent).toContain("Shiro SAGISU");
    for (const option of [
      "Compartir",
      "Agregar a playlist",
      "Agregar a la fila",
      "Ir a fila",
      "Ir al álbum",
      "Ir al artista",
      "Empezar una jam",
      "Descargar sin conexión",
      "Dedicar esta canción",
      "Apagado automático",
      "Ir a radio de la canción",
    ]) {
      expect(buttonByText(option), option).toBeTruthy();
    }
  });

  it("agrega a la fila, navega al artista y lanza la radio cerrando la hoja", () => {
    const onClose = vi.fn();
    const navigated: View[] = [];
    act(() => root.render(
      <TrackSheet track={track} onClose={onClose} navigate={(v) => navigated.push(v)} canJam />,
    ));

    act(() => buttonByText("Agregar a la fila")!.click());
    expect(addToQueue).toHaveBeenCalledWith(track);

    act(() => buttonByText("Ir al artista")!.click());
    expect(navigated).toContainEqual({ type: "artist", id: "artist-1" });

    act(() => buttonByText("Ir a radio de la canción")!.click());
    expect(startRadio).toHaveBeenCalled();

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("sin navegación (modo offline) oculta las filas que cambian de vista", () => {
    act(() => root.render(<TrackSheet track={track} onClose={vi.fn()} />));

    expect(buttonByText("Compartir")).toBeTruthy();
    expect(buttonByText("Ir a fila")).toBeNull();
    expect(buttonByText("Ir al álbum")).toBeNull();
    expect(buttonByText("Ir al artista")).toBeNull();
    expect(buttonByText("Empezar una jam")).toBeNull();
  });
});
