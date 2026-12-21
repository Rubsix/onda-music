import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  removeTrackOffline: vi.fn(async (_key: string) => {}),
  removeTracksFromQueue: vi.fn(async (_keys: readonly string[]) => 0),
  flash: vi.fn(),
  play: vi.fn(),
  offlineEntries: null as unknown[] | null,
}));

vi.mock("@/lib/api", () => ({ sp: vi.fn(), spAllFast: vi.fn(async () => []) }));
vi.mock("@/lib/session-client", () => ({
  getClientSession: () => ({ userId: "test-user" }),
  subscribeClientSession: () => () => {},
  useClientSession: () => ({ userId: "test-user" }),
}));
vi.mock("swr", () => ({ default: () => ({ data: undefined }) }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/DedicateModal", () => ({ openDedicate: vi.fn() }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));
vi.mock("@/lib/download-background", () => ({ getDownloadBackgroundIgnored: () => new Promise<boolean>(() => {}) }));
vi.mock("@/lib/offline", () => ({
  exportTrackOffline: vi.fn(async () => {}),
  humanBytes: (n: number) => `${n} B`,
  removeTrackOffline: mocks.removeTrackOffline,
  useOfflineIndex: () => mocks.offlineEntries ?? [
    { key: "k1", videoId: "vid1", url: "file://a", opaque: null, bytes: 100, at: 1, verified: true, playlists: null, track: trackOf("k1", "Una") },
    { key: "k2", videoId: "vid2", url: "file://b", opaque: null, bytes: 100, at: 2, verified: true, playlists: null, track: trackOf("k2", "Dos") },
    { key: "k3", videoId: "vid3", url: "file://c", opaque: null, bytes: 100, at: 3, verified: true, playlists: null, track: trackOf("k3", "Tres") },
  ],
}));
vi.mock("@/lib/downloads", () => ({
  cancelDownload: vi.fn(async () => {}),
  dismissDownload: vi.fn(async () => {}),
  getWifiOnly: () => false,
  getChargingOnly: () => false,
  setChargingOnly: vi.fn(),
  queueDownloads: vi.fn(async () => {}),
  removeDownloadFromPlaylist: vi.fn(async () => {}),
  setWifiOnly: vi.fn(),
  useDownloads: () => [],
}));
vi.mock("@/lib/download-collections", () => ({
  downloadPlaylistFor: () => undefined,
  isDownloadedAlbumCollection: (id: string) => id.startsWith("album:"),
}));
vi.mock("@/hooks/player", () => ({
  primeOfflineCors: vi.fn(),
  primeOfflineStream: vi.fn(),
  primeVideoIds: vi.fn(),
  usePlayer: () => ({
    current: null,
    paused: false,
    prefetch: vi.fn(),
    flash: mocks.flash,
    play: mocks.play,
    removeTracksFromQueue: mocks.removeTracksFromQueue,
  }),
}));
vi.mock("@/hooks/useLikes", () => ({
  canLike: () => false,
  useLikes: () => ({ likedOf: () => false, toggle: vi.fn() }),
}));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  getLocalPlaylistById: () => null,
  useLocalPlaylists: () => ({ playlists: [], addTrackToPlaylist: vi.fn() }),
}));

import OfflineView from "./OfflineView";

function trackOf(key: string, title: string) {
  return {
    key,
    title,
    artists: [{ name: "Artista", id: `${key}-a` }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
  };
}

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("Descargas: eliminar una y selección múltiple por pulsación larga", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    mocks.removeTrackOffline.mockClear();
    mocks.removeTracksFromQueue.mockClear();
    mocks.removeTracksFromQueue.mockResolvedValue(0);
    mocks.flash.mockClear();
    mocks.offlineEntries = null;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  function rowEls(): HTMLElement[] {
    return [...container.querySelectorAll("[role='button']")] as HTMLElement[];
  }
  function buttonWith(text: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  }

  it("al buscar, suena la canción que tocas y después las demás descargas", () => {
    act(() => { root.render(<OfflineView />); });
    const search = container.querySelector("input[aria-label='Buscar canciones descargadas']") as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "tres");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rowEls()).toHaveLength(1);
    mocks.play.mockClear();
    act(() => { rowEls()[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(mocks.play).toHaveBeenCalledTimes(1);
    const [queue, index] = mocks.play.mock.calls[0] as [{ key: string }[], number];
    expect(queue[index].key).toBe("k3");
    expect(queue.map((track) => track.key)).toEqual(["k1", "k2", "k3"]);
  });

  it("la papelera de cada fila está visible sin hover y abre la confirmación propia", () => {
    act(() => { root.render(<OfflineView />); });
    const trash = container.querySelector("button[aria-label='Eliminar archivo descargado']") as HTMLButtonElement | null;
    expect(trash).not.toBeNull();
    expect(trash!.className).not.toContain("opacity-0");
    act(() => { trash!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(container.textContent).toContain("¿Eliminar esta descarga?");
  });

  it("borrar una descarga también la quita de la cola", async () => {
    mocks.removeTracksFromQueue.mockResolvedValue(1);
    act(() => { root.render(<OfflineView />); });
    const trash = container.querySelector("button[aria-label='Eliminar archivo descargado']") as HTMLButtonElement;
    act(() => { trash.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const confirmBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Eliminar")!;
    await act(async () => {
      confirmBtn.click();
      await Promise.resolve();
    });
    expect(mocks.removeTrackOffline).toHaveBeenCalledTimes(1);
    const deleted = mocks.removeTrackOffline.mock.calls[0][0];
    expect(mocks.removeTracksFromQueue).toHaveBeenCalledWith([deleted]);
    // Sale de la cola antes de borrar el archivo: la que sonaba no se corta a medias.
    expect(mocks.removeTracksFromQueue.mock.invocationCallOrder[0]).toBeLessThan(mocks.removeTrackOffline.mock.invocationCallOrder[0]);
    expect(mocks.flash).toHaveBeenCalledWith("Descarga eliminada; también se quitó de la cola.");
  });

  it("muestra los álbumes descargados en una sección propia y conserva el detalle", () => {
    mocks.offlineEntries = [{
      key: "album-track", videoId: "album-video", url: "file://album", opaque: null,
      bytes: 180, at: 1, verified: true,
      playlists: [{ id: "album:album-42", name: "Disco de prueba", image: null, position: 0 }],
      track: trackOf("album-track", "Canción del álbum"),
    }];
    act(() => { root.render(<OfflineView />); });

    act(() => { buttonWith("Playlists")!.click(); });
    expect(container.textContent).toContain("Sin conexión");
    expect(container.textContent).toContain("0/30 canciones guardadas");
    expect(container.textContent).not.toContain("Disco de prueba");
    act(() => { buttonWith("Álbumes")!.click(); });
    expect(container.textContent).toContain("Disco de prueba");
    act(() => { buttonWith("Disco de prueba")!.click(); });
    expect(container.textContent).toContain("Álbum descargado");
    expect(container.textContent).toContain("Canción del álbum");
  });

  it("mantener pulsada una canción entra a selección y borra las elegidas", async () => {
    vi.useFakeTimers();
    act(() => { root.render(<OfflineView />); });
    const row = rowEls()[0];
    act(() => {
      row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 8, clientY: 8 }));
      vi.advanceTimersByTime(500);
      row.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 8, clientY: 8 }));
    });
    expect(container.textContent).toContain("1 seleccionada");

    act(() => { buttonWith("Seleccionar todo")!.click(); });
    expect(container.textContent).toContain("3 seleccionadas");

    act(() => { buttonWith("Eliminar (3)")!.click(); });
    expect(container.textContent).toContain("¿Eliminar las 3 descargas elegidas?");

    const confirmBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Eliminar")!;
    await act(async () => {
      confirmBtn.click();
      await Promise.resolve();
    });
    expect(mocks.removeTrackOffline).toHaveBeenCalledTimes(3);
    const deletedKeys = mocks.removeTrackOffline.mock.calls.map((c) => c[0]);
    expect(deletedKeys).toEqual(expect.arrayContaining(["k1", "k2", "k3"]));
    expect(mocks.removeTracksFromQueue).toHaveBeenCalledTimes(1);
    expect([...mocks.removeTracksFromQueue.mock.calls[0][0]].sort()).toEqual(["k1", "k2", "k3"]);
    vi.useRealTimers();
  });
});
