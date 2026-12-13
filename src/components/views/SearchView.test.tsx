import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock } = vi.hoisted(() => ({
  playerMock: { prefetch: vi.fn(), play: vi.fn() },
}));
vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock }));
vi.mock("@/lib/search-history", () => ({
  clearSearchHistory: vi.fn(),
  recordSearch: vi.fn(),
  useSearchHistory: () => [],
}));
vi.mock("@/components/ui", () => ({
  CardGrid: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Cover: () => <span />,
  EntityCard: ({ title }: { title: string }) => <span>{title}</span>,
  ErrorState: ({ title }: { title: string }) => <p>{title}</p>,
  SectionHead: ({ title }: { title: string }) => <h2>{title}</h2>,
  TrackTable: ({
    tracks,
    onPlayRow,
  }: {
    tracks: Array<{ key: string; title: string; artists: Array<{ name: string }> }>;
    onPlayRow?: (index: number) => void;
  }) => (
    <ul>
      {tracks.map((track, index) => (
        <li key={track.key}>
          {track.title} · {track.artists.map((artist) => artist.name).join(", ")}
          <button type="button" data-track-key={track.key} onClick={() => onPlayRow?.(index)}>Reproducir</button>
        </li>
      ))}
    </ul>
  ),
}));

import SearchView from "./SearchView";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("SearchView con Modo YouTube", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    localStorage.setItem("onda.youtube-mode.v1", "enabled");
    playerMock.prefetch.mockClear();
    playerMock.play.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    vi.unstubAllGlobals();
  });

  it("muestra una sola sección a la vez y cambia a Videos al deslizar a la derecha", async () => {
    const spotifyResults = {
      tracks: {
        items: [{
          id: "spotify-cuesta",
          uri: "spotify:track:spotify-cuesta",
          name: "Cuesta abajo",
          duration_ms: 200_000,
          explicit: false,
          artists: [{ id: "morat", name: "Morat" }],
          album: { id: "album", name: "Lados B", images: [] },
        }],
        total: 1,
        limit: 20,
        next: null,
      },
    };
    const youtubeTrack = {
      key: "yt:cuesta-abajo",
      spotifyId: null,
      uri: null,
      title: "Cuesta abajo",
      artists: [{ id: null, name: "Morat" }],
      album: null,
      image: null,
      durationMs: 200_000,
      explicit: false,
      videoId: "CuestaAbajo1",
      source: "youtube" as const,
    };
    const youtubeVideo = {
      ...youtubeTrack,
      key: "yt:cuesta-video",
      title: "Morat - Cuesta abajo (video oficial)",
      videoId: "CuestaVideo1",
    };
    const youtubeFetch = vi.fn(async (_input: string) => ({
      ok: true,
      json: async () => ({ tracks: [youtubeTrack], videos: [youtubeVideo] }),
    }));
    vi.stubGlobal("fetch", youtubeFetch);

    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map(), fetcher: async () => spotifyResults }}>
          <SearchView query="Cuesta abajo" setQuery={vi.fn()} navigate={vi.fn()} />
        </SWRConfig>,
      );
      await new Promise((resolve) => setTimeout(resolve, 280));
    });

    expect(youtubeFetch).toHaveBeenCalledTimes(1);
    expect(youtubeFetch.mock.calls[0]?.[0]).toContain("kind=songs");
    const headingTexts = Array.from(container.querySelectorAll("h2")).map((heading) => heading.textContent);
    const youtubeHeading = headingTexts.indexOf("Canciones de YouTube Music");
    const spotifyHeading = headingTexts.indexOf("Canciones");
    expect(youtubeHeading).toBeGreaterThanOrEqual(0);
    expect(spotifyHeading).toBeGreaterThan(youtubeHeading);
    expect(headingTexts).not.toContain("Videos de YouTube");
    expect(container.textContent).not.toContain("Morat - Cuesta abajo (video oficial)");
    expect(container.textContent?.match(/Cuesta abajo/g)).toHaveLength(2);
    expect(container.textContent).toContain("solo en ONDA");

    const playYouTube = container.querySelector<HTMLButtonElement>('button[data-track-key="yt:cuesta-abajo"]');
    expect(playYouTube).not.toBeNull();
    await act(async () => playYouTube?.click());
    expect(playerMock.play).toHaveBeenCalledWith(
      [expect.objectContaining({ key: "yt:cuesta-abajo", videoId: "CuestaAbajo1" })],
      0,
      expect.stringMatching(/^youtube-search:/),
    );

    const resultsPane = container.firstElementChild as HTMLDivElement;
    const touchEvent = (type: "touchstart" | "touchend", x: number, y: number) => {
      const event = new Event(type, { bubbles: true });
      Object.defineProperty(event, type === "touchstart" ? "touches" : "changedTouches", {
        value: [{ clientX: x, clientY: y }],
      });
      return event;
    };
    await act(async () => {
      resultsPane.dispatchEvent(touchEvent("touchstart", 20, 100));
      resultsPane.dispatchEvent(touchEvent("touchend", 180, 104));
    });

    const videoHeadings = Array.from(container.querySelectorAll("h2")).map((heading) => heading.textContent);
    expect(youtubeFetch).toHaveBeenCalledTimes(2);
    expect(youtubeFetch.mock.calls[1]?.[0]).toContain("kind=videos");
    expect(videoHeadings).toContain("Videos de YouTube");
    expect(videoHeadings).not.toContain("Canciones de YouTube Music");
    expect(videoHeadings).not.toContain("Canciones");
    expect(container.textContent).toContain("Morat - Cuesta abajo (video oficial)");

    const playVideo = container.querySelector<HTMLButtonElement>('button[data-track-key="yt:cuesta-video"]');
    expect(playVideo).not.toBeNull();
    await act(async () => playVideo?.click());
    expect(playerMock.play).toHaveBeenLastCalledWith(
      [expect.objectContaining({ key: "yt:cuesta-video", videoId: "CuestaVideo1" })],
      0,
      expect.stringMatching(/^youtube-search:.*:videos$/),
    );

    await act(async () => {
      resultsPane.dispatchEvent(touchEvent("touchstart", 180, 100));
      resultsPane.dispatchEvent(touchEvent("touchend", 20, 104));
    });
    expect(Array.from(container.querySelectorAll("h2")).map((heading) => heading.textContent))
      .toContain("Canciones de YouTube Music");
    expect(container.textContent).not.toContain("Morat - Cuesta abajo (video oficial)");
  });
});
