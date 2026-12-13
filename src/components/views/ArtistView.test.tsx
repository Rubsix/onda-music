import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock, artistTracksMock } = vi.hoisted(() => ({
  playerMock: {
    contextId: null as string | null,
    paused: true,
    play: vi.fn(),
    toggle: vi.fn(),
    startRadio: vi.fn(),
  },
  artistTracksMock: vi.fn(),
}));

vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock }));
vi.mock("@/hooks/useSaved", () => ({ useSaved: () => ({ saved: false, ready: false, toggle: vi.fn() }) }));
vi.mock("@/lib/reco", () => ({ artistTracks: artistTracksMock }));
vi.mock("@/lib/artist-discography", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/artist-discography")>();
  return { ...actual, loadArtistDiscography: vi.fn() };
});
vi.mock("@/components/ui", () => ({
  CardGrid: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Cover: () => <span />,
  EntityCard: ({ title }: { title: string }) => <span>{title}</span>,
  ErrorState: ({ title }: { title: string }) => <p>{title}</p>,
  PlayButton: ({ onClick }: { onClick: () => void }) => <button type="button" onClick={onClick}>Play artist</button>,
  SectionHead: ({ title, action }: { title: string; action?: React.ReactNode }) => <div>{title}{action}</div>,
  TableSkeleton: () => <p>Loading</p>,
  TrackTable: ({
    tracks,
    onPlayRow,
  }: {
    tracks: Array<{ key: string; title: string }>;
    onPlayRow: (index: number) => void;
  }) => (
    <div>
      {tracks.map((track, index) => (
        <button key={track.key} type="button" data-track-key={track.key} onClick={() => onPlayRow(index)}>
          {track.title}
        </button>
      ))}
    </div>
  ),
}));

import ArtistView from "./ArtistView";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function spotifyTrack(id: string, title: string) {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: title,
    duration_ms: 180_000,
    explicit: false,
    artists: [{ id: "artist-1", name: "Morat" }],
    album: { id: `album-${id}`, name: "Álbum", images: [] },
  };
}

describe("canciones de la vista de artista", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    playerMock.contextId = null;
    playerMock.play.mockReset();
    playerMock.toggle.mockReset();
    playerMock.startRadio.mockReset();
    artistTracksMock.mockReset().mockResolvedValue([
      {
        key: "track-2",
        spotifyId: "track-2",
        uri: "spotify:track:track-2",
        title: "Tema 2",
        artists: [{ id: "artist-1", name: "Morat" }],
        album: { id: "album-2", name: "Álbum" },
        image: null,
        durationMs: 180_000,
        explicit: false,
      },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("si el catálogo resumido solo trae una canción, completa la lista y reproduce la elegida en contexto de artista", async () => {
    const artist = {
      id: "artist-1",
      name: "Morat",
      uri: "spotify:artist:artist-1",
      topTracks: [spotifyTrack("track-1", "Tema 1")],
      albums: [],
      relatedArtists: [],
    };

    await act(async () => {
      root.render(
        <SWRConfig
          value={{
            provider: () => new Map(),
            fetcher: async (key: string) => {
              if (key === "artists/artist-1") return artist;
              throw new Error(`fetcher inesperado: ${key}`);
            },
            revalidateOnFocus: false,
          }}
        >
          <ArtistView id="artist-1" navigate={vi.fn()} />
        </SWRConfig>,
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    expect(artistTracksMock).toHaveBeenCalledWith("Morat", 2);
    const selected = container.querySelector<HTMLButtonElement>('button[data-track-key="track-2"]');
    expect(selected).not.toBeNull();

    await act(async () => selected?.click());
    const [tracks, index, contextId] = playerMock.play.mock.calls[0] as [Array<{ key: string }>, number, string];
    expect(tracks.map((track) => track.key)).toEqual(["track-1", "track-2"]);
    expect(index).toBe(1);
    expect(contextId).toBe("artist:artist-1");
    expect(playerMock.startRadio).not.toHaveBeenCalled();
  });

  it("cancela la radio del botón de artista si se elige una canción antes del retardo", async () => {
    const artist = {
      id: "artist-1",
      name: "Morat",
      uri: "spotify:artist:artist-1",
      topTracks: [spotifyTrack("track-1", "Tema 1"), spotifyTrack("track-2", "Tema 2")],
      albums: [],
      relatedArtists: [],
    };

    await act(async () => {
      root.render(
        <SWRConfig
          value={{
            provider: () => new Map(),
            fetcher: async (key: string) => {
              if (key === "artists/artist-1") return artist;
              throw new Error(`fetcher inesperado: ${key}`);
            },
            revalidateOnFocus: false,
          }}
        >
          <ArtistView id="artist-1" navigate={vi.fn()} />
        </SWRConfig>,
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

    const radioButton = container.querySelector<HTMLButtonElement>('button[title="Radio del artista"]');
    const selected = container.querySelector<HTMLButtonElement>('button[data-track-key="track-2"]');
    expect(radioButton).not.toBeNull();
    expect(selected).not.toBeNull();

    vi.useFakeTimers();
    await act(async () => radioButton?.click());
    await act(async () => selected?.click());
    await act(async () => {
      vi.advanceTimersByTime(1600);
    });
    expect(playerMock.startRadio).not.toHaveBeenCalled();
  });
});
