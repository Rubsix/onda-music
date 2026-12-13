import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock, albumApiMock } = vi.hoisted(() => ({
  playerMock: {
    contextId: null as string | null,
    shuffleMode: "off",
    queue: [] as Array<Record<string, unknown>>,
    queueIndex: 0,
    paused: true,
    current: null as Record<string, unknown> | null,
    positionMs: 0,
    durationMs: 0,
    volume: 0.7,
    setShuffleMode: vi.fn().mockResolvedValue(undefined),
    play: vi.fn(),
    playAt: vi.fn(),
    toggle: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
  },
  albumApiMock: vi.fn(),
}));

vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock }));
vi.mock("@/hooks/useDominantColor", () => ({ useDominantColor: () => "rgb(30, 80, 50)" }));
vi.mock("@/hooks/useSaved", () => ({ useSaved: () => ({ saved: false, toggle: vi.fn() }) }));
vi.mock("@/lib/api", () => ({ sp: albumApiMock, spAllFast: vi.fn() }));
vi.mock("@/components/ui", () => ({
  Cover: ({ alt }: { alt: string }) => <span>{alt}</span>,
  DetailHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
  ErrorState: ({ title }: { title: string }) => <p>{title}</p>,
  HeaderSkeleton: () => <p>Loading album</p>,
  HeartBtn: () => <button type="button">Like</button>,
  PlayButton: ({ onClick }: { onClick: () => void }) => <button type="button" onClick={onClick}>Play album</button>,
  PlaylistModeBar: () => <div>Playlist modes</div>,
  TableSkeleton: () => <p>Loading tracks</p>,
  TrackTable: () => <div>Track table</div>,
}));
vi.mock("framer-motion", () => {
  function MotionDiv({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) {
    const { initial: _initial, animate: _animate, exit: _exit, transition: _transition, ...domProps } = props;
    return <div {...domProps as React.HTMLAttributes<HTMLDivElement>}>{children}</div>;
  }
  function MotionSpan({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) {
    const { initial: _initial, animate: _animate, exit: _exit, transition: _transition, ...domProps } = props;
    return <span {...domProps as React.HTMLAttributes<HTMLSpanElement>}>{children}</span>;
  }
  return { AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>, motion: { div: MotionDiv, span: MotionSpan } };
});

import AlbumView from "./AlbumView";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const album = {
  id: "album-1",
  uri: "spotify:album:album-1",
  name: "Noche de prueba",
  images: [],
  artists: [{ id: "artist-1", name: "Artista" }],
  release_date: "2025-01-01",
  album_type: "album",
  tracks: {
    items: [{
      id: "track-1",
      uri: "spotify:track:track-1",
      name: "Tema uno",
      duration_ms: 180_000,
      artists: [{ id: "artist-1", name: "Artista" }],
      album: { id: "album-1", name: "Noche de prueba", images: [] },
    }],
    total: 1,
    limit: 50,
    next: null,
  },
};

describe("modo de álbum inmersivo", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    playerMock.contextId = null;
    playerMock.shuffleMode = "off";
    playerMock.queue = [];
    playerMock.queueIndex = 0;
    playerMock.current = null;
    playerMock.setShuffleMode.mockClear();
    playerMock.play.mockClear();
    albumApiMock.mockReset().mockResolvedValue(album);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.querySelectorAll('[role="dialog"]').forEach((dialog) => dialog.remove());
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function renderAlbum() {
    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false }}>
          <AlbumView id="album-1" navigate={vi.fn()} />
        </SWRConfig>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("starts the full album in order and mounts the immersive screen in a portal", async () => {
    await renderAlbum();
    await act(async () => {
      [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Escuchar álbum completo"))?.click();
    });
    expect(playerMock.setShuffleMode).toHaveBeenCalledWith("off", expect.arrayContaining([expect.objectContaining({ title: "Tema uno" })]), "album-mode:album-1", true);

    const immersiveButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Experiencia inmersiva"));
    expect(immersiveButton).toBeDefined();
    await act(async () => immersiveButton?.click());
    expect(document.body.querySelector('[role="dialog"][aria-label="Experiencia inmersiva: Noche de prueba"]')).not.toBeNull();
  });

  it("offers an explicit exit that returns to the regular album context", async () => {
    playerMock.contextId = "album-mode:album-1";
    await renderAlbum();
    const exitButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Salir del modo álbum"));
    expect(exitButton).toBeDefined();
    await act(async () => exitButton?.click());
    expect(playerMock.setShuffleMode).toHaveBeenCalledWith("off", expect.any(Array), "album-1", false);
  });
});
