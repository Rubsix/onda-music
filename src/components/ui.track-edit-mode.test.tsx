import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    addToQueue: vi.fn(),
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

describe("TrackTable en modo «Editar» (como «Editar playlist» de Spotify)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("cada fila tiene ⊖ para quitarla y tocar la fila no reproduce", () => {
    const tracks = [makeTrack("k1", "Tema uno"), makeTrack("k2", "Tema dos")];
    const onPlayRow = vi.fn();
    const onRemoveTrack = vi.fn();
    act(() => {
      root.render(<TrackTable tracks={tracks} onPlayRow={onPlayRow} onRemoveTrack={onRemoveTrack} editMode />);
    });
    const remove = container.querySelector("button[aria-label='Quitar Tema dos']") as HTMLButtonElement | null;
    expect(remove).not.toBeNull();
    act(() => remove!.click());
    expect(onRemoveTrack).toHaveBeenCalledTimes(1);
    expect(onRemoveTrack.mock.calls[0][0].key).toBe("k2");

    const row = [...container.querySelectorAll("[role='button']")][0] as HTMLElement;
    act(() => row.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPlayRow).not.toHaveBeenCalled();
    // En «Editar» no queda el menú «⋮» de cada canción: solo ⊖ y ≡.
    expect(container.querySelector("button[aria-label='Opciones de Tema uno']")).toBeNull();
  });

  it("con orden manual, el asa ≡ queda a la derecha de cada fila", () => {
    const tracks = [makeTrack("k1", "Tema uno"), makeTrack("k2", "Tema dos")];
    act(() => {
      root.render(
        <TrackTable
          tracks={tracks}
          onPlayRow={() => {}}
          onRemoveTrack={() => {}}
          onReorder={() => {}}
          onReorderEnd={() => {}}
          editMode
        />,
      );
    });
    expect(container.querySelectorAll("[data-track-drag-handle]")).toHaveLength(2);
  });

  it("fuera de «Editar» la fila reproduce como siempre", () => {
    const tracks = [makeTrack("k1", "Tema uno")];
    const onPlayRow = vi.fn();
    act(() => {
      root.render(<TrackTable tracks={tracks} onPlayRow={onPlayRow} onRemoveTrack={() => {}} />);
    });
    expect(container.querySelector("button[aria-label='Quitar Tema uno']")).toBeNull();
    const row = [...container.querySelectorAll("[role='button']")][0] as HTMLElement;
    act(() => row.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onPlayRow).toHaveBeenCalledWith(0);
  });
});
