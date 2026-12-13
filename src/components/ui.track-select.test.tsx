import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { addToQueueMock } = vi.hoisted(() => ({ addToQueueMock: vi.fn() }));

vi.mock("@/lib/api", () => ({ sp: vi.fn(), spAllFast: vi.fn(async () => []) }));
vi.mock("@/lib/session-client", () => ({
  getClientSession: () => ({ userId: "test-user" }),
  subscribeClientSession: () => () => {},
  useClientSession: () => ({ userId: "test-user" }),
}));
vi.mock("swr", () => ({ default: () => ({ data: undefined }) }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/DedicateModal", () => ({ openDedicate: vi.fn() }));
vi.mock("@/hooks/player", () => ({
  primeVideoIds: vi.fn(),
  usePlayer: () => ({
    current: null,
    paused: false,
    prefetch: vi.fn(),
    addToQueue: addToQueueMock,
    flash: vi.fn(),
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

import { TrackTable } from "./ui";
import { toast } from "@/lib/toast";
import type { Track } from "@/lib/types";

function makeTrack(key: string, title: string): Track {
  return {
    key,
    title,
    artists: [{ name: "Artista", id: `${key}-artist` }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
  } as unknown as Track;
}

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function dispatchTouchPointer(target: HTMLElement, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "touch" },
    isPrimary: { value: true },
    button: { value: 0 },
  });
  target.dispatchEvent(event);
}

describe("TrackTable: icono de borrado táctil y selección por pulsación larga", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    addToQueueMock.mockClear();
    vi.mocked(toast).mockClear();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  function rows(): HTMLElement[] {
    return [...container.querySelectorAll("[role='button']")].filter(
      (el) => el instanceof HTMLElement,
    ) as HTMLElement[];
  }

  it("con exposeRemove la papelera se ve siempre, no solo al hover", () => {
    const tracks = [makeTrack("k1", "Tema uno")];
    act(() => {
      root.render(
        <TrackTable tracks={tracks} onPlayRow={() => {}} onRemoveTrack={() => {}} exposeRemove />,
      );
    });
    const trash = [...container.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label")?.includes("Quitar"),
    ) as HTMLButtonElement | undefined;
    expect(trash).toBeDefined();
    expect(trash!.className).not.toContain("opacity-0");
  });

  it("mantener pulsado 450 ms dispara onLongPress y el toque posterior no reproduce", () => {
    vi.useFakeTimers();
    const tracks = [makeTrack("k1", "Tema uno")];
    const onLongPress = vi.fn();
    const onPlayRow = vi.fn();
    act(() => {
      root.render(
        <TrackTable tracks={tracks} onPlayRow={onPlayRow} onLongPress={onLongPress} />,
      );
    });
    const row = rows()[0];
    act(() => {
      row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
      vi.advanceTimersByTime(500);
      row.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 10, clientY: 10 }));
    });
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress.mock.calls[0][0].key).toBe("k1");
    act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onPlayRow).not.toHaveBeenCalled();
  });

  it("mover el dedo más de 12 px cancela la pulsación larga", () => {
    vi.useFakeTimers();
    const tracks = [makeTrack("k1", "Tema uno")];
    const onLongPress = vi.fn();
    act(() => {
      root.render(
        <TrackTable tracks={tracks} onPlayRow={() => {}} onLongPress={onLongPress} />,
      );
    });
    const row = rows()[0];
    act(() => {
      row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10 }));
      row.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 10, clientY: 40 }));
      vi.advanceTimersByTime(500);
      row.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("en modo selección el toque marca/desmarca y no reproduce", () => {
    const tracks = [makeTrack("k1", "Tema uno"), makeTrack("k2", "Tema dos")];
    const onToggleSelect = vi.fn();
    const onPlayRow = vi.fn();
    act(() => {
      root.render(
        <TrackTable
          tracks={tracks}
          onPlayRow={onPlayRow}
          selectMode
          selectedKeys={new Set(["k1"])}
          onToggleSelect={onToggleSelect}
        />,
      );
    });
    const rowList = rows();
    expect(container.querySelector("[data-selected='true']")).not.toBeNull();
    expect(container.querySelector("[role='checkbox']")).not.toBeNull();
    act(() => {
      rowList[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    expect(onToggleSelect.mock.calls[0][0].key).toBe("k2");
    expect(onPlayRow).not.toHaveBeenCalled();
  });

  it("deslizar una canción de izquierda a derecha la agrega a la cola sin reproducirla", () => {
    const track = makeTrack("k1", "Tema uno");
    const onPlayRow = vi.fn();
    act(() => {
      root.render(<TrackTable tracks={[track]} onPlayRow={onPlayRow} />);
    });
    const row = rows()[0];
    const swipeAction = row.parentElement?.querySelector<HTMLElement>("[data-queue-swipe-action]");
    expect(swipeAction?.dataset.queueSwipeAction).toBe("left");
    expect(swipeAction?.className).toContain("left-0");
    expect(swipeAction?.className).not.toContain("right-0");
    expect(swipeAction?.style.width).toBe("0px");
    act(() => dispatchTouchPointer(row, "pointerdown", 170, 28));
    act(() => dispatchTouchPointer(row, "pointermove", 280, 30));
    expect(swipeAction?.style.width).toBe("110px");
    expect(row.style.transform).toBe("translateX(110px)");
    act(() => dispatchTouchPointer(row, "pointerup", 280, 30));
    expect(swipeAction?.style.width).toBe("112px");
    expect(row.style.transform).toBe("translateX(112px)");
    expect(addToQueueMock).toHaveBeenCalledTimes(1);
    expect(addToQueueMock).toHaveBeenCalledWith(track);
    expect(vi.mocked(toast)).toHaveBeenCalledWith("Se agregó a la fila de reproducción");
    act(() => row.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPlayRow).not.toHaveBeenCalled();
  });

  it("no revela la acción ni agrega canciones al deslizar de derecha a izquierda", () => {
    const track = makeTrack("k1", "Tema uno");
    act(() => {
      root.render(<TrackTable tracks={[track]} onPlayRow={() => {}} />);
    });
    const row = rows()[0];
    const swipeAction = row.parentElement?.querySelector<HTMLElement>("[data-queue-swipe-action]");
    expect(swipeAction?.style.width).toBe("0px");
    act(() => dispatchTouchPointer(row, "pointerdown", 280, 28));
    act(() => dispatchTouchPointer(row, "pointermove", 170, 30));
    expect(swipeAction?.style.width).toBe("0px");
    act(() => dispatchTouchPointer(row, "pointerup", 170, 30));
    expect(swipeAction?.style.width).toBe("0px");
    expect(addToQueueMock).not.toHaveBeenCalled();
  });

  it("no convierte el desplazamiento vertical de la lista en una acción de cola", () => {
    const track = makeTrack("k1", "Tema uno");
    act(() => {
      root.render(<TrackTable tracks={[track]} onPlayRow={() => {}} />);
    });
    const row = rows()[0];
    act(() => {
      dispatchTouchPointer(row, "pointerdown", 100, 20);
      dispatchTouchPointer(row, "pointermove", 104, 55);
      dispatchTouchPointer(row, "pointerup", 104, 55);
    });
    expect(addToQueueMock).not.toHaveBeenCalled();
  });
});
