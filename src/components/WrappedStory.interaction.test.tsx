import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import type { AnnualWrappedStats } from "@/lib/annual-wrapped";
import type { Track } from "@/lib/types";

const { playerMock, useAndroidBackMock, playlistMock, spotifyApiMock, appMock, isAndroidMock, cachedHighlightMock, resolveHighlightMock } = vi.hoisted(() => ({
  useAndroidBackMock: vi.fn(),
  spotifyApiMock: vi.fn(async () => ({ artists: [] as unknown[] })),
  appMock: { addListener: vi.fn() },
  isAndroidMock: vi.fn(() => false),
  cachedHighlightMock: vi.fn(),
  resolveHighlightMock: vi.fn(),
  playlistMock: {
    createPlaylist: vi.fn(async (..._args: unknown[]) => "wrapped-playlist"),
    addTracksToPlaylist: vi.fn(async (_id: string, _tracks: { key: string }[]): Promise<void> => undefined),
    /** Lo que quedó guardado de verdad (lo lee getLocalPlaylistById). */
    saved: new Map<string, { tracks: { key: string }[] }>(),
  },
  playerMock: {
    play: vi.fn(),
    seek: vi.fn(),
    getPositionMs: vi.fn(() => 0),
    setTransientGain: vi.fn(),
    toggle: vi.fn(),
    retryCurrent: vi.fn().mockResolvedValue(undefined),
    setPlaybackPaused: vi.fn(),
    current: null as Track | null,
    contextId: null as string | null,
    paused: true,
    buffering: false,
    manualPlaybackRequired: false,
    playbackError: null as string | null,
    positionMs: 0,
    queue: [] as Track[],
    queueIndex: 0,
  },
}));

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: useAndroidBackMock }));
vi.mock("@capacitor/app", () => ({ App: appMock }));
vi.mock("@/lib/native", () => ({ isAndroid: isAndroidMock }));
vi.mock("@/lib/annual-wrapped", () => ({ isAnnualWrappedAvailable: () => true }));
vi.mock("@/lib/wrapped-audio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wrapped-audio")>()),
  getCachedWrappedHighlightRange: cachedHighlightMock,
  resolveWrappedHighlightRange: resolveHighlightMock,
}));
vi.mock("@/components/ui", () => ({ Cover: ({ alt = "", src, className }: { alt?: string; src?: string | null; className?: string }) => <span aria-label={alt} className={className} data-src={src ?? ""} /> }));
vi.mock("@/lib/share-image", () => ({ sharePngImage: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/lib/artist-genres", () => ({
  subscribeArtistGenres: () => () => undefined,
  getArtistGenresVersion: () => 0,
  genresFor: () => ["pop latino", "rock alternativo"],
  requestArtistGenres: vi.fn(),
}));
vi.mock("@/hooks/player", () => ({ usePlayerControls: () => playerMock }));
vi.mock("@/lib/api", () => ({ sp: spotifyApiMock, spAllFast: vi.fn(async () => []) }));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  getLocalPlaylistById: vi.fn((id: string) => playlistMock.saved.get(id) ?? null),
  useLocalPlaylists: () => playlistMock,
}));

import WrappedStory from "./WrappedStory";
import { buildWrappedStats } from "@/lib/wrapped";

const track: Track = {
  key: "wrapped-track",
  spotifyId: "wrapped-track",
  uri: "spotify:track:wrapped-track",
  title: "Canción de prueba",
  artists: [{ id: "artist-1", name: "Artista de prueba" }],
  album: { id: "album-1", name: "Álbum de prueba" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};

const archive: ListeningArchiveSnapshot = {
  days: [{ date: "2026-09-03", plays: 4 }],
  months: [{
    month: "2026-09",
    plays: 4,
    tracks: [{ track, plays: 4 }],
    sourcePlays: { spotify: 4, youtube: 0 },
    sourceStatsComplete: true,
    trackListComplete: true,
    playlistPlays: [],
    playlistStatsComplete: false,
  }],
};
const stats = buildWrappedStats(archive, "2026-09")!;
const secondAlbumTrack: Track = {
  ...track,
  key: "wrapped-track-second-album",
  spotifyId: "wrapped-track-second-album",
  uri: "spotify:track:wrapped-track-second-album",
  title: "Otra canción",
  artists: [{ id: "artist-2", name: "Otro artista" }],
  album: { id: "album-2", name: "Otro álbum" },
};
const multipleAlbumArchive: ListeningArchiveSnapshot = {
  days: archive.days,
  months: [{
    ...archive.months[0],
    plays: 8,
    tracks: [{ track, plays: 5 }, { track: secondAlbumTrack, plays: 3 }],
  }],
};
const multipleAlbumStats = buildWrappedStats(multipleAlbumArchive, "2026-09")!;
const thirdTrack: Track = {
  ...track,
  key: "wrapped-track-third",
  spotifyId: "wrapped-track-third",
  uri: "spotify:track:wrapped-track-third",
  title: "Tercera canción",
  artists: [{ id: "artist-3", name: "Tercer artista" }],
  album: { id: "album-3", name: "Tercer álbum" },
};
const podiumArchive: ListeningArchiveSnapshot = {
  days: archive.days,
  months: [{
    ...archive.months[0],
    plays: 12,
    tracks: [{ track, plays: 6 }, { track: secondAlbumTrack, plays: 4 }, { track: thirdTrack, plays: 2 }],
  }],
};
const podiumStats = buildWrappedStats(podiumArchive, "2026-09")!;
const playlistArchive: ListeningArchiveSnapshot = {
  ...podiumArchive,
  months: podiumArchive.months.map((month) => ({
    ...month,
    playlistStatsComplete: true,
    playlistPlays: [
      { id: "playlist-1", name: "Palabras que no encontraron voz", image: "https://images.example.test/playlist-1.jpg", plays: 9 },
      { id: "playlist-2", name: "Música pa caminar", image: "https://images.example.test/playlist-2.jpg", plays: 8 },
      { id: "playlist-3", name: "Myself", image: "https://images.example.test/playlist-3.jpg", plays: 7 },
      { id: "playlist-4", name: "Combined Dynamic Playlist", image: "https://images.example.test/playlist-4.jpg", plays: 6 },
      { id: "playlist-5", name: "Songs for you", image: "https://images.example.test/playlist-5.jpg", plays: 5 },
    ],
  })),
};
const playlistStats = buildWrappedStats(playlistArchive, "2026-09")!;
const top30Tracks = Array.from({ length: 30 }, (_, index): Track => ({
  ...track,
  key: `wrapped-track-${index + 1}`,
  spotifyId: `wrapped-track-${index + 1}`,
  uri: `spotify:track:wrapped-track-${index + 1}`,
  title: `Canción de prueba ${index + 1}`,
}));
const top30Stats = {
  ...stats,
  topTracks: top30Tracks.slice(0, 5).map((item, index) => ({ track: item, plays: 30 - index })),
  topArtists: stats.topArtists.map((artist) => ({ ...artist, topTrack: top30Tracks[0] })),
  topAlbums: stats.topAlbums.map((album) => ({ ...album, topTrack: top30Tracks[0] })),
  queueTracks: top30Tracks,
};
const annualStoryStats: AnnualWrappedStats = {
  ...stats,
  year: 2026,
  yearLabel: "2026",
  monthBreakdown: Array.from({ length: 12 }, (_, index) => {
    const month = `2026-${String(index + 1).padStart(2, "0")}`;
    return {
      month,
      monthLabel: new Intl.DateTimeFormat("es-CO", { month: "long", year: "numeric" }).format(new Date(2026, index, 1)),
      plays: index === 8 ? 18 : index === 3 ? 7 : 0,
    };
  }),
  activeDays: 86,
  activeMonths: 2,
  bestMonth: { month: "2026-09", monthLabel: "septiembre de 2026", plays: 18 },
  sourcePlays: { spotify: 21, youtube: 4 },
  sourceStatsComplete: true,
  trackListComplete: true,
};
const storyContextId = "wrapped:2026-09:story";
const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type AppStateChange = (state: { isActive: boolean }) => void;
let appStateChangeHandler: AppStateChange | null = null;
const appListenerRemoveMock = vi.fn(() => Promise.resolve());

function pointerEvent(type: string, x = 100, y = 140): MouseEvent {
  return new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
}

function click(target: Element | null): void {
  target?.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
}

function swipe(target: Element, startX: number, endX: number): void {
  target.dispatchEvent(pointerEvent("pointerdown", startX, 220));
  target.dispatchEvent(pointerEvent("pointermove", endX, 220));
  target.dispatchEvent(pointerEvent("pointerup", endX, 220));
}

describe("WrappedStory interaction and global playback", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    useAndroidBackMock.mockReset();
    isAndroidMock.mockReset().mockReturnValue(false);
    appStateChangeHandler = null;
    appListenerRemoveMock.mockReset().mockResolvedValue(undefined);
    appMock.addListener.mockReset().mockImplementation((_event: string, callback: AppStateChange) => {
      appStateChangeHandler = callback;
      return Promise.resolve({ remove: appListenerRemoveMock });
    });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    playlistMock.createPlaylist.mockReset().mockResolvedValue("wrapped-playlist");
    playlistMock.saved.clear();
    playlistMock.addTracksToPlaylist.mockReset().mockImplementation(async (id: string, tracks: { key: string }[]) => {
      playlistMock.saved.set(id, { tracks: [...tracks] });
    });
    spotifyApiMock.mockReset().mockResolvedValue({ artists: [] });
    cachedHighlightMock.mockReset().mockReturnValue(null);
    resolveHighlightMock.mockReset().mockResolvedValue(null);
    playerMock.play.mockReset().mockImplementation((tracks: Track[], index = 0, contextId: string | null = null) => {
      playerMock.queue = tracks;
      playerMock.queueIndex = index;
      playerMock.current = tracks[index] ?? null;
      playerMock.contextId = contextId;
      playerMock.positionMs = 0;
      playerMock.paused = false;
      playerMock.buffering = false;
    });
    playerMock.seek.mockReset().mockImplementation((positionMs: number) => {
      playerMock.positionMs = positionMs;
    });
    playerMock.getPositionMs.mockReset().mockImplementation(() => playerMock.positionMs);
    playerMock.setTransientGain.mockReset();
    playerMock.toggle.mockReset().mockImplementation(() => {
      playerMock.paused = !playerMock.paused;
    });
    playerMock.retryCurrent.mockReset().mockResolvedValue(undefined);
    playerMock.setPlaybackPaused.mockReset().mockImplementation((paused: boolean) => {
      playerMock.paused = paused;
    });
    playerMock.current = null;
    playerMock.contextId = null;
    playerMock.queue = [];
    playerMock.queueIndex = 0;
    playerMock.positionMs = 0;
    playerMock.paused = true;
    playerMock.buffering = false;
    playerMock.manualPlaybackRequired = false;
    playerMock.playbackError = null;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("switches to each slide's contextual song and plays a 30-second excerpt", async () => {
    await act(async () => root.render(<WrappedStory stats={top30Stats} onClose={vi.fn()} />));
    expect(document.body.querySelector('[data-wrapped-kind="monthly"]')).not.toBeNull();
    expect(playerMock.play).toHaveBeenLastCalledWith([top30Tracks[0]], 0, storyContextId);
    expect(playerMock.seek).toHaveBeenLastCalledWith(54_000);
    expect(document.body.querySelector("audio")).toBeNull();

    const nextZone = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]')!;
    act(() => nextZone.dispatchEvent(pointerEvent("pointerdown", 220, 220)));
    act(() => nextZone.dispatchEvent(pointerEvent("pointermove", 222, 140)));
    act(() => nextZone.dispatchEvent(pointerEvent("pointerup", 222, 140)));
    expect(document.body.querySelector('[data-wrapped-slide="minutes"] .wrapped-metric__label')?.textContent).toBe("minutos");
    expect(document.body.querySelector('[data-wrapped-palette="lime"]')).not.toBeNull();
    expect(playerMock.play).toHaveBeenLastCalledWith([top30Tracks[1]], 0, storyContextId);
    expect(playerMock.seek).toHaveBeenLastCalledWith(54_000);

    act(() => click(nextZone)); // Consume the synthetic click a real swipe would generate.
    act(() => nextZone.dispatchEvent(pointerEvent("pointerdown", 220, 140)));
    act(() => nextZone.dispatchEvent(pointerEvent("pointermove", 222, 220)));
    act(() => nextZone.dispatchEvent(pointerEvent("pointerup", 222, 220)));
    expect(document.body.textContent).toContain("canciones sonaron en tu mes");
    expect(document.body.querySelector('[data-wrapped-slide="minutes"] .wrapped-metric__label')).toBeNull();
    expect(playerMock.play).toHaveBeenLastCalledWith([top30Tracks[0]], 0, storyContextId);
  });

  it("starts directly at a cached chorus highlight", async () => {
    cachedHighlightMock.mockReturnValue({ startMs: 42_000, endMs: 72_000 });
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));

    expect(playerMock.seek).toHaveBeenCalledWith(42_000);
    expect(document.body.textContent).toContain("Coro probable en bucle");
  });

  it("switches to a detected chorus and loops it with progressive fades", async () => {
    vi.useFakeTimers();
    resolveHighlightMock.mockResolvedValue({ startMs: 90_000, endMs: 120_000 });
    let anchorMs = 0;
    let anchorAt = Date.now();
    playerMock.seek.mockImplementation((positionMs: number) => {
      playerMock.positionMs = positionMs;
      anchorMs = positionMs;
      anchorAt = Date.now();
    });
    playerMock.getPositionMs.mockImplementation(() => playerMock.paused
      ? anchorMs
      : anchorMs + Date.now() - anchorAt);

    try {
      await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
      expect(playerMock.seek).toHaveBeenCalledWith(54_000);
      expect(playerMock.setTransientGain).toHaveBeenCalledWith(1);

      await act(async () => vi.advanceTimersByTime(2_000));
      expect(playerMock.seek).toHaveBeenCalledTimes(2);
      expect(playerMock.seek).toHaveBeenLastCalledWith(90_000);
      expect(playerMock.setTransientGain).toHaveBeenCalledWith(0);
      expect(playerMock.setTransientGain).toHaveBeenLastCalledWith(1);

      await act(async () => vi.advanceTimersByTime(31_000));
      expect(playerMock.setPlaybackPaused).not.toHaveBeenCalled();
      expect(playerMock.paused).toBe(false);
      expect(playerMock.seek).toHaveBeenCalledTimes(3);
      expect(playerMock.seek).toHaveBeenLastCalledWith(90_000);
      expect(document.body.textContent).toContain("Coro probable en bucle");
      expect(playerMock.setTransientGain).toHaveBeenLastCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("features one selectable playlist cover and switches between playlist story cards", async () => {
    await act(async () => root.render(<WrappedStory stats={playlistStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]')!;
    let guard = 0;
    while (story.dataset.wrappedSlide !== "playlist-count" && guard < 40) {
      await act(async () => click(next));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("playlist-count");
    expect(story.textContent).toContain("Hablando de playlists, escuchaste 5");

    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("playlists");
    let overview = document.body.querySelector<HTMLElement>('[data-testid="wrapped-playlist-overview"]');
    expect(overview?.textContent).toContain("Toca para explorar");
    expect(overview?.dataset.playlistRank).toBe("0");
    expect(overview?.querySelectorAll(".w26-playlists__cover")).toHaveLength(5);
    expect(overview?.textContent).toContain("1 Palabras que no encontraron voz");
    expect(overview?.querySelector(".w26-playlists__image")?.getAttribute("data-src"))
      .toBe("https://images.example.test/playlist-1.jpg");

    const coverLeft = (rank: number) => document.body.querySelector<HTMLElement>(`button[aria-label^="Explorar playlist TOP ${rank}:"]`)?.style.left;
    const overviewLeft = coverLeft(2);
    // Tocar una portada la trae al centro con sus datos, sin cambiar de lámina.
    await act(async () => click(document.body.querySelector('button[aria-label="Explorar playlist TOP 1: Palabras que no encontraron voz"]')));
    overview = document.body.querySelector<HTMLElement>('[data-testid="wrapped-playlist-overview"]');
    expect(story.dataset.wrappedSlide).toBe("playlists");
    expect(overview?.dataset.playlistRank).toBe("1");
    expect(overview?.querySelector(".w26-playlists__cover.is-focus")?.getAttribute("aria-label")).toContain("Palabras que no encontraron voz");
    expect(overview?.textContent).toContain("9 reproducciones totales");
    // Las demás conservan su lado del collage: la TOP 2 (arriba a la derecha) sigue a la derecha.
    const aroundLeft = parseFloat(coverLeft(2) ?? "0");
    expect(aroundLeft).toBeGreaterThan(50);
    expect(coverLeft(2)).not.toBe(overviewLeft);
    await act(async () => click(document.body.querySelector('button[aria-label^="Explorar playlist TOP 3:"]')));
    expect(parseFloat(coverLeft(2) ?? "0")).toBe(aroundLeft);
    await act(async () => click(document.body.querySelector('button[aria-label^="Explorar playlist TOP 1:"]')));

    await act(async () => {
      swipe(overview!, 270, 90);
      click(document.body.querySelector('button[aria-label="Siguiente lámina"]'));
    });
    overview = document.body.querySelector<HTMLElement>('[data-testid="wrapped-playlist-overview"]');
    expect(overview?.dataset.playlistRank).toBe("2");
    expect(overview?.querySelector(".wrapped-playlist-picker__title")?.textContent).toBe("2 Música pa caminar");

    await act(async () => click(document.body.querySelector('button[aria-label="Explorar playlist TOP 4: Combined Dynamic Playlist"]')));
    overview = document.body.querySelector<HTMLElement>('[data-testid="wrapped-playlist-overview"]');
    expect(overview?.dataset.playlistRank).toBe("4");
    expect(overview?.textContent).toContain("Combined Dynamic Playlist");
    expect(story.dataset.wrappedSlide).toBe("playlists");

    // El botón TOP abre directamente el ranking de playlists.
    await act(async () => click(document.body.querySelector('button[aria-label^="Abrir TOP 5"]')));
    expect(document.body.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Playlists");
  });

  it("gives the annual Wrapped a vivid cover, charts all 12 months, and animates in the travel direction", async () => {
    await act(async () => root.render(<WrappedStory stats={annualStoryStats} onClose={vi.fn()} />));

    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="annual"]');
    const intro = story?.querySelector<HTMLElement>('[data-testid="wrapped-annual-intro"]');
    expect(intro).not.toBeNull();
    expect(story?.textContent).toContain("ONDA Wrapped");
    expect(story?.dataset.wrappedPalette).toBe("violet");
    expect(story?.dataset.wrappedScene).toBe("waves");
    expect(story?.querySelector(".wrapped-waves")).not.toBeNull();

    const nextZone = document.body.querySelector('button[aria-label="Siguiente lámina"]');
    await act(async () => click(nextZone));
    let content = story?.querySelector<HTMLElement>("[data-wrapped-story-content]");
    expect(content?.dataset.transitionAxis).toBe("y");
    expect(content?.dataset.transitionDirection).toBe("forward");
    expect(story?.dataset.wrappedSlide).toBe("minutes");

    const backZone = document.body.querySelector('button[aria-label="Lámina anterior"]');
    await act(async () => click(backZone));
    content = story?.querySelector<HTMLElement>("[data-wrapped-story-content]");
    expect(content?.dataset.transitionDirection).toBe("back");
    expect(story?.dataset.wrappedSlide).toBe("intro");

    // Solo el anual cierra con créditos de película antes del «Uf, qué año».
    let guard = 0;
    while (story?.dataset.wrappedSlide !== "year-credits" && guard < 40) {
      await act(async () => click(document.body.querySelector('button[aria-label="Siguiente lámina"]')));
      guard += 1;
    }
    expect(story?.dataset.wrappedSlide).toBe("year-credits");
    const credits = story?.querySelector('[data-testid="wrapped-year-credits"]');
    expect(credits?.textContent).toContain("ONDA presenta");
    expect(credits?.textContent).toContain("Protagonista");
    expect(credits?.textContent).toContain("Mes estelar");
    expect(credits?.textContent).toContain("Continuará en 2027");
    await act(async () => click(document.body.querySelector('button[aria-label="Siguiente lámina"]')));
    expect(story?.dataset.wrappedSlide).toBe("outro");
    expect(story?.textContent).toContain("Uf, qué año");
  });

  it("opens TOP 20, keeps categories inside the viewport, and plays ranked songs globally", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    await act(async () => click(document.body.querySelector('button[aria-label^="Abrir TOP 20"]')));

    expect(document.body.textContent).toContain("ONDA · RANKING");
    expect(document.body.textContent).toContain("Canciones");
    const overlay = document.body.querySelector<HTMLElement>('[data-wrapped-overlay="true"]');
    const tabs = document.body.querySelector<HTMLElement>('[role="tablist"]');
    expect(overlay?.className).toContain("overflow-x-hidden");
    expect(tabs?.className).toContain("grid-cols-2");
    expect(tabs?.className).not.toContain("overflow-x-auto");
    expect(tabs?.querySelectorAll('[role="tab"]')).toHaveLength(4);

    const songRow = document.body.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    expect(songRow).not.toBeNull();
    await act(async () => click(songRow));
    expect(document.body.textContent).toContain("Desglose mensual");
    const monthChart = document.body.querySelector<HTMLElement>('[aria-label^="Reproducciones por mes:"]');
    expect(monthChart?.getAttribute("aria-label")).toContain("sept de 26");
    const playSong = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Escuchar canción"));
    expect(playSong).toBeDefined();
    await act(async () => click(playSong ?? null));
    expect(playerMock.play).toHaveBeenLastCalledWith([track], 0, "wrapped:2026-09:ranking");
  });

  it("animates the album deck and swipes through successive ranks up to TOP 1", async () => {
    await act(async () => root.render(<WrappedStory stats={podiumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "album-crate" && guard < 30) {
      await act(async () => click(next));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("album-crate");
    const crate = () => document.body.querySelector<HTMLElement>('[data-testid="wrapped-album-card"]')!;
    expect(crate().dataset.albumCount).toBe("3");
    expect(crate().dataset.albumRank).toBe("0");
    expect(crate().textContent).toContain("Reprodujiste");
    expect(crate().textContent).toContain("Desliza para explorar");

    // Deslizar a la izquierda saca los discos del n.º 3 al n.º 1 sin cambiar de lámina.
    await act(async () => swipe(crate(), 240, 160));
    expect(story.dataset.wrappedSlide).toBe("album-crate");
    expect(crate().dataset.albumRank).toBe("3");
    expect(document.body.querySelector('[data-wrapped-slide="album-crate"] .wrapped-slide-kicker')?.textContent).toBe("Tu álbum n.º 3");

    await act(async () => click(document.body.querySelector('button[aria-label="Disco siguiente"]')));
    expect(crate().dataset.albumRank).toBe("2");
    expect(crate().dataset.crateDirection).toBe("forward");
    await act(async () => swipe(crate(), 240, 160));
    expect(crate().dataset.albumRank).toBe("1");
    expect(document.body.querySelector('[data-wrapped-slide="album-crate"] .wrapped-slide-kicker')?.textContent).toBe("Tu top álbum");
    expect(document.body.querySelector('[data-wrapped-slide="album-crate"] .wrapped-album-spotlight__note')?.textContent).toContain("6 reproducciones");
    expect(playerMock.play).toHaveBeenLastCalledWith([track], 0, storyContextId);

    await act(async () => swipe(crate(), 160, 240));
    expect(crate().dataset.albumRank).toBe("2");
    expect(crate().dataset.crateDirection).toBe("back");
    await act(async () => click(document.body.querySelector('button[aria-label="Disco anterior"]')));
    await act(async () => click(document.body.querySelector('button[aria-label="Disco anterior"]')));
    expect(crate().dataset.albumRank).toBe("0");

    // Ciclo continuo: desde la caja hacia atrás aparece el TOP 1, y tras el TOP 1 vuelve la caja.
    await act(async () => click(document.body.querySelector('button[aria-label="Disco anterior"]')));
    expect(crate().dataset.albumRank).toBe("1");
    await act(async () => swipe(crate(), 240, 160));
    expect(crate().dataset.albumRank).toBe("0");
    await act(async () => swipe(crate(), 240, 160));
    expect(crate().dataset.albumRank).toBe("3");
    expect(story.dataset.wrappedSlide).toBe("album-crate");

    // El disco sigue al dedo mientras se arrastra.
    await act(async () => {
      crate().dispatchEvent(pointerEvent("pointerdown", 240, 220));
      crate().dispatchEvent(pointerEvent("pointermove", 180, 222));
    });
    expect(crate().dataset.dragging).toBe("true");
    expect(crate().style.getPropertyValue("--crate-drag-x")).toBe("-60px");
    await act(async () => crate().dispatchEvent(pointerEvent("pointerup", 180, 222)));
    expect(crate().dataset.dragging).toBeUndefined();
    expect(crate().dataset.albumRank).toBe("2");

    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("albums");
    expect(story.textContent).toContain("Tus top álbumes");
  });

  it("shows the requested genre count card before the vertical genre list", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "genre-intro" && guard < 14) {
      await act(async () => click(next));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("genre-intro");
    expect(story.textContent).toContain("Alternaste entre 2 géneros");
    expect(story.textContent).toContain("Te deben doler los brazos de tanto remar.");

    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("genres");
    expect(story.textContent).toContain("Tus top géneros");
    expect(story.querySelectorAll('[data-testid^="wrapped-genre-row-"]')).toHaveLength(2);
    expect(story.querySelector('[data-testid="wrapped-genre-row-1"]')?.textContent).toContain("pop latino");
    expect(story.querySelector('[data-testid="wrapped-genre-row-2"]')?.textContent).toContain("rock alternativo");
  });

  it("keeps the TOP genres card visible when artists do not have Spotify IDs", async () => {
    const trackWithoutSpotifyArtistId: Track = {
      ...track,
      key: "track-without-spotify-artist-id",
      artists: [{ id: null, name: "Artista local" }],
    };
    const noGenreStats = buildWrappedStats({
      ...archive,
      months: [{ ...archive.months[0], tracks: [{ track: trackWithoutSpotifyArtistId, plays: 4 }] }],
    }, "2026-09")!;
    await act(async () => root.render(<WrappedStory stats={noGenreStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "genres" && guard < 12) {
      await act(async () => click(next));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("genres");
    expect(story.textContent).toContain("Aún no hay géneros disponibles");
  });

  it("presents the artist envelope, count, top-five collage, and artist-specific playback", async () => {
    await act(async () => root.render(<WrappedStory stats={multipleAlbumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const nextSlide = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "artist-count" && guard < 30) {
      await act(async () => click(nextSlide));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("artist-count");
    expect(story.textContent).toContain("Escuchaste a 2 artistas");
    expect(story.textContent).toContain("Tus top cinco están guardados aquí.");
    expect(story.dataset.wrappedScene).toBe("violet");

    await act(async () => click(nextSlide));
    expect(story.dataset.wrappedSlide).toBe("artist-intro");
    expect(story.textContent).toContain("Tuartistatop");
    expect(story.textContent).toContain("SOBRE DE TARJETAS");
    expect(story.textContent).toContain("Desliza a la derecha para abrir");

    // El sobre se abre deslizando a la derecha; a la izquierda no hace nada.
    const envelope = story.querySelector('[data-envelope="true"]')!;
    await act(async () => swipe(envelope, 120, 20));
    expect(story.dataset.wrappedSlide).toBe("artist-intro");
    await act(async () => {
      swipe(envelope, 60, 240);
      // El navegador emite el clic sintético del gesto, que la historia se traga.
      click(envelope);
    });
    expect(story.dataset.wrappedSlide).toBe("artists");
    const carousel = story.querySelector<HTMLElement>('[data-testid="wrapped-artist-carousel"]');
    expect(carousel?.dataset.artistPage).toBe("0");
    // Cuenta regresiva: primero la tarjeta del último del TOP.
    expect(document.body.querySelector('[data-testid="wrapped-artist-card"]')?.getAttribute("data-artist-rank")).toBe("2");
    expect(carousel?.textContent).toContain("N.º 2");
    expect(playerMock.play).toHaveBeenLastCalledWith([secondAlbumTrack], 0, storyContextId);
    const secondArtistPlay = document.body.querySelector<HTMLButtonElement>('button[aria-label="Escuchar una canción de Otro artista"]');
    expect(secondArtistPlay).not.toBeNull();
    await act(async () => click(secondArtistPlay));
    expect(playerMock.play).toHaveBeenLastCalledWith([secondAlbumTrack], 0, "wrapped:2026-09:ranking");

    // The horizontal swipe is handled inside this carousel, not by the story pager.
    await act(async () => swipe(document.body.querySelector('[data-testid="wrapped-artist-carousel"]')!, 130, 230));
    expect(story.dataset.wrappedSlide).toBe("artists");
    expect(document.body.querySelector('[data-testid="wrapped-artist-card"]')?.getAttribute("data-artist-rank")).toBe("1");
    expect(story.textContent).toContain("Tu top artista");
    expect(playerMock.current?.key).toBe(track.key);
    const firstArtistPlay = document.body.querySelector<HTMLButtonElement>('button[aria-label="Escuchar una canción de Artista de prueba"]');
    await act(async () => click(firstArtistPlay));
    expect(playerMock.play).toHaveBeenLastCalledWith([track], 0, "wrapped:2026-09:ranking");

    await act(async () => swipe(document.body.querySelector('[data-testid="wrapped-artist-carousel"]')!, 130, 230));
    const summary = document.body.querySelector<HTMLElement>('[data-testid="wrapped-artist-carousel"]');
    expect(summary?.textContent).toContain("Tus top artistas");
    expect(summary?.textContent).toContain("1Artista de prueba");
    expect(summary?.textContent).toContain("2Otro artista");
  });

  it("uses the Spotify artist portrait without showing global follower metrics", async () => {
    spotifyApiMock.mockResolvedValue({
      artists: [{
        id: "artist-1",
        name: "Artista de prueba",
        uri: "spotify:artist:artist-1",
        images: [{ url: "https://images.example.test/artist-1.jpg", width: 640, height: 640 }],
        followers: { total: 234567 },
      }],
    });
    await act(async () => {
      root.render(<WrappedStory stats={multipleAlbumStats} onClose={vi.fn()} />);
      await Promise.resolve();
    });
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const nextSlide = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "artists" && guard < 30) {
      await act(async () => click(nextSlide));
      guard += 1;
    }
    await act(async () => click(document.body.querySelector('button[aria-label="Artista siguiente"]')));
    const card = document.body.querySelector<HTMLElement>('[data-testid="wrapped-artist-card"]');
    expect(card?.dataset.artistRank).toBe("1");
    expect(card?.textContent).not.toContain("SEGUIDORES GLOBALES");
    expect(card?.textContent).not.toContain("234.567");
    expect(card?.querySelector(".wrapped-artist-profile-card__portrait")?.getAttribute("data-src")).toBe("https://images.example.test/artist-1.jpg");
    expect(card?.textContent).toContain("PRIMERA REPRODUCCIÓN");
    expect(card?.textContent).toContain("TOP CANCIÓN");
  });

  it("shows the TOP 3, then TOP 2, then TOP 1 before the general songs and plays a selected song", async () => {
    await act(async () => root.render(<WrappedStory stats={podiumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "top-track-3" && guard < 20) {
      await act(async () => click(next));
      guard += 1;
    }
    expect(story.dataset.wrappedSlide).toBe("top-track-3");
    expect(document.body.querySelector('[data-wrapped-slide="top-track-3"] .wrapped-slide-kicker')?.textContent).toContain("N.º 3");

    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("top-track-2");
    expect(document.body.querySelector('[data-wrapped-slide="top-track-2"] .wrapped-slide-kicker')?.textContent).toContain("N.º 2");
    const playSecond = document.body.querySelector<HTMLElement>('[role="button"][aria-label="Escuchar TOP 2: Otra canción"]');
    await act(async () => click(playSecond));
    expect(playerMock.play).toHaveBeenLastCalledWith([secondAlbumTrack], 0, "wrapped:2026-09:ranking");
    expect(story.dataset.wrappedSlide).toBe("top-track-2");

    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("top-track-1");
    expect(document.body.querySelector('[data-wrapped-slide="top-track-1"] .wrapped-slide-kicker')?.textContent).toBe("Tu top canción");
    expect(story.dataset.wrappedScene).toBe("photo");
    await act(async () => click(next));
    expect(story.dataset.wrappedSlide).toBe("tracks");
    await act(async () => swipe(story, 240, 160));
    expect(story.dataset.wrappedSlide).toBe("tracks");
    const playSong = document.body.querySelector<HTMLElement>('[data-wrapped-slide="tracks"] [role="button"][aria-label="Escuchar Canción de prueba"]');
    await act(async () => click(playSong));
    expect(playerMock.play).toHaveBeenLastCalledWith([track], 0, "wrapped:2026-09:ranking");
    expect(story.dataset.wrappedSlide).toBe("tracks");
  });

  it("flips artist profile cards and swipes right through the six-page TOP 5 gallery", async () => {
    await act(async () => root.render(<WrappedStory stats={multipleAlbumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const nextSlide = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "artists" && guard < 30) {
      await act(async () => click(nextSlide));
      guard += 1;
    }

    expect(story.dataset.wrappedSlide).toBe("artists");
    let card = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-artist-card"]');
    expect(card?.dataset.artistRank).toBe("2");
    const pageDots = document.body.querySelectorAll<HTMLButtonElement>('.wrapped-artist-pagination__dots [role="tab"]');
    expect(pageDots).toHaveLength(3);
    expect(pageDots[0]?.getAttribute("aria-selected")).toBe("true");

    await act(async () => click(document.body.querySelector('button[aria-label="Artista siguiente"]')));
    card = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-artist-card"]');
    expect(card?.dataset.artistRank).toBe("1");
    expect(card?.textContent).toContain("PORCENTAJE DE TUS ESCUCHAS");
    expect(card?.className).toContain("pointer-events-auto");
    expect(card?.className).toContain("wrapped-artist-profile-card--top-one");
    const dotsAfter = document.body.querySelectorAll<HTMLButtonElement>('.wrapped-artist-pagination__dots [role="tab"]');
    expect(dotsAfter[1]?.getAttribute("aria-selected")).toBe("true");
    expect(dotsAfter[1]?.className).toContain("is-active");

    const carousel = document.body.querySelector<HTMLElement>('[data-testid="wrapped-artist-carousel"]')!;
    const captureOnTap = vi.fn();
    Object.assign(carousel, { setPointerCapture: captureOnTap });
    await act(async () => {
      card?.dispatchEvent(pointerEvent("pointerdown", 120, 220));
      card?.dispatchEvent(pointerEvent("pointerup", 120, 220));
      click(card ?? null);
    });
    expect(captureOnTap).not.toHaveBeenCalled();
    expect(card?.className).toContain("wrapped-artist-profile-card--flipped");
    await act(async () => click(card));
    expect(card?.className).not.toContain("wrapped-artist-profile-card--flipped");

    await act(async () => swipe(carousel, 230, 330));
    expect(story.dataset.wrappedSlide).toBe("artists");
    expect(document.body.querySelector('[data-testid="wrapped-artist-card"]')).toBeNull();
    expect(document.body.querySelectorAll(".wrapped-artist-summary-card__list li")).toHaveLength(2);

    await act(async () => swipe(document.body.querySelector('[data-testid="wrapped-artist-carousel"]')!, 330, 230));
    card = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-artist-card"]');
    expect(story.dataset.wrappedSlide).toBe("artists");
    expect(card?.dataset.artistRank).toBe("1");
    expect(card?.className).toContain("wrapped-artist-profile-card--enter-previous");

    await act(async () => swipe(document.body.querySelector('[data-testid="wrapped-artist-carousel"]')!, 330, 230));
    card = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-artist-card"]');
    expect(card?.dataset.artistRank).toBe("2");
    expect(card?.textContent).toContain("Otro artista");
    expect(card?.className).not.toContain("wrapped-artist-profile-card--top-one");
  });

  it("shows the listening place as a boarding pass and the musical self card before the outro", async () => {
    await act(async () => root.render(<WrappedStory stats={multipleAlbumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    const seen: string[] = [];
    let guard = 0;
    while (story.dataset.wrappedSlide !== "party" && guard < 50) {
      seen.push(story.dataset.wrappedSlide ?? "");
      if (story.dataset.wrappedSlide === "listening-place") {
        expect(document.body.textContent).toContain("Tu lugar musical");
      }
      if (story.dataset.wrappedSlide === "music-self") {
        expect(document.body.textContent).toContain("Tu yo musical");
        const self = document.body.querySelector<HTMLElement>("[data-self-card]");
        await act(async () => click(self));
        expect(self?.dataset.selfCard).toBe("1");
      }
      await act(async () => click(next));
      guard += 1;
    }
    expect(seen).toContain("listening-place");
    expect(seen.indexOf("listening-place")).toBeLessThan(seen.indexOf("artist-count"));
    expect(seen.slice(-2)).toEqual(["outro", "music-self"]);
    expect(story.textContent).toContain("Empieza una Wrapped Party");
    expect([...document.body.querySelectorAll("button")].some((button) => button.textContent?.includes("Empezar una fiesta"))).toBe(true);
  });

  it("plays from the active genre row, advances its queue, and switches genres", async () => {
    await act(async () => root.render(<WrappedStory stats={multipleAlbumStats} onClose={vi.fn()} />));
    const story = document.body.querySelector<HTMLElement>('[data-wrapped-kind="monthly"]')!;
    const next = document.body.querySelector<HTMLButtonElement>('button[aria-label="Siguiente lámina"]');
    let guard = 0;
    while (story.dataset.wrappedSlide !== "genres" && guard < 20) {
      await act(async () => click(next));
      guard += 1;
    }

    expect(story.dataset.wrappedSlide).toBe("genres");
    expect(document.body.textContent).toContain("Tocar para cambiar de canción");
    const firstGenre = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-genre-row-1"]');
    const secondGenre = document.body.querySelector<HTMLButtonElement>('[data-testid="wrapped-genre-row-2"]');
    expect(firstGenre?.getAttribute("aria-pressed")).toBe("true");
    expect(story.dataset.wrappedPalette).toBe("coral");
    expect(firstGenre?.className).toContain("pointer-events-auto");
    expect(secondGenre?.textContent).toContain("rock alternativo");

    const genreQueue = [track, secondAlbumTrack];
    const firstContext = "wrapped:2026-09:ranking:genre:pop latino";
    await act(async () => click(firstGenre));
    expect(playerMock.play).toHaveBeenLastCalledWith(genreQueue, 0, firstContext);
    expect(playerMock.contextId).toBe(firstContext);

    await act(async () => click(document.body.querySelector('[data-testid="wrapped-genre-row-1"]')));
    expect(playerMock.play).toHaveBeenLastCalledWith(genreQueue, 1, firstContext);

    await act(async () => click(document.body.querySelector('[data-testid="wrapped-genre-row-2"]')));
    expect(playerMock.play).toHaveBeenLastCalledWith(genreQueue, 0, "wrapped:2026-09:ranking:genre:rock alternativo");
    expect(document.body.querySelector('[data-testid="wrapped-genre-row-2"]')?.getAttribute("aria-pressed")).toBe("true");
    // Cada género pinta la lámina con su color: el primero en coral, el segundo en verde lima.
    expect(story.dataset.wrappedPalette).toBe("lime");

    await act(async () => click(document.body.querySelector('[data-testid="wrapped-genre-row-1"]')));
    expect(playerMock.play).toHaveBeenLastCalledWith(genreQueue, 0, firstContext);
  });

  it("starts the global TOP 30 queue and closes Wrapped from its call-to-action", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<WrappedStory stats={top30Stats} onClose={onClose} />));
    const nextButton = () => [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Siguiente")) ?? null;
    let guard = 0;
    while (!document.body.querySelector('button[aria-label^="Escuchar mi TOP 30"]') && guard < 20) {
      await act(async () => click(nextButton()));
      guard += 1;
    }

    const listenButton = document.body.querySelector<HTMLButtonElement>('button[aria-label^="Escuchar mi TOP 30"]');
    expect(listenButton?.getAttribute("aria-label")).toContain("30 canciones");
    await act(async () => click(listenButton));

    expect(playerMock.play).toHaveBeenLastCalledWith(top30Tracks, 0, "wrapped:2026-09:top30");
    expect(playerMock.play.mock.lastCall?.[0]).toHaveLength(30);
    expect(playerMock.contextId).toBe("wrapped:2026-09:top30");
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.body.querySelector("audio")).toBeNull();
  });

  it("saves the Wrapped top tracks as a local playlist", async () => {
    await act(async () => root.render(<WrappedStory stats={top30Stats} onClose={vi.fn()} />));
    const nextButton = () => [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Siguiente")) ?? null;
    let guard = 0;
    while (!document.body.querySelector('button[aria-label^="Escuchar mi TOP 30"]') && guard < 20) {
      await act(async () => click(nextButton()));
      guard += 1;
    }

    const saveButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Guardar playlist"));
    expect(saveButton).toBeDefined();
    await act(async () => {
      click(saveButton ?? null);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(playlistMock.createPlaylist).toHaveBeenCalledOnce();
    expect(playlistMock.createPlaylist).toHaveBeenCalledWith(expect.stringContaining("TOP 30"), expect.any(String), null, undefined);
    expect(playlistMock.addTracksToPlaylist).toHaveBeenCalledWith("wrapped-playlist", top30Tracks);
    expect(document.body.textContent).toContain("Guardado en Mis playlists");
  });

  it("with a YouTube song the Wrapped playlist is saved in ONDA with its songs instead of an empty Spotify copy", async () => {
    const withYouTube = top30Tracks.map((item, index) => (index === 4 ? { ...item, uri: null, spotifyId: null, key: "yt:abc123" } as unknown as Track : item));
    const youtubeStats = { ...top30Stats, queueTracks: withYouTube };
    await act(async () => root.render(<WrappedStory stats={youtubeStats} onClose={vi.fn()} />));
    const nextButton = () => [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Siguiente")) ?? null;
    let guard = 0;
    while (!document.body.querySelector('button[aria-label^="Escuchar mi TOP 30"]') && guard < 20) {
      await act(async () => click(nextButton()));
      guard += 1;
    }
    const saveButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Guardar playlist"));
    await act(async () => {
      click(saveButton ?? null);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(playlistMock.createPlaylist).toHaveBeenCalledWith(expect.stringContaining("TOP 30"), expect.any(String), null, { localOnly: true });
    expect(playlistMock.saved.get("wrapped-playlist")?.tracks).toHaveLength(30);
    expect(document.body.textContent).toContain("Guardado en Mis playlists");
  });

  it("an empty Wrapped playlist is reported instead of shown as saved", async () => {
    playlistMock.addTracksToPlaylist.mockReset().mockResolvedValue(undefined);
    await act(async () => root.render(<WrappedStory stats={top30Stats} onClose={vi.fn()} />));
    const nextButton = () => [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Siguiente")) ?? null;
    let guard = 0;
    while (!document.body.querySelector('button[aria-label^="Escuchar mi TOP 30"]') && guard < 20) {
      await act(async () => click(nextButton()));
      guard += 1;
    }
    const saveButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Guardar playlist"));
    await act(async () => {
      click(saveButton ?? null);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(document.body.textContent).not.toContain("Guardado en Mis playlists");
    expect(document.body.textContent).toContain("Guardar playlist");
  });

  it("keeps the slide soundtrack in the global player when X closes the story", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<WrappedStory stats={stats} onClose={onClose} />));
    expect(playerMock.play).toHaveBeenCalledWith([track], 0, storyContextId);

    await act(async () => click(document.body.querySelector('button[aria-label="Cerrar Wrapped"]')));
    expect(onClose).toHaveBeenCalledOnce();
    expect(playerMock.contextId).toBe(storyContextId);
    expect(playerMock.current?.key).toBe(track.key);
    expect(playerMock.paused).toBe(false);
    expect(playerMock.toggle).not.toHaveBeenCalled();
    expect(playerMock.setPlaybackPaused).not.toHaveBeenCalled();
  });

  it("leaves global playback running when Android Back closes Wrapped", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<WrappedStory stats={stats} onClose={onClose} />));
    const backHandler = useAndroidBackMock.mock.calls.at(-1)?.[1] as (() => boolean) | undefined;
    expect(backHandler).toBeTypeOf("function");

    await act(async () => {
      expect(backHandler?.()).toBe(true);
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(playerMock.contextId).toBe(storyContextId);
    expect(playerMock.paused).toBe(false);
    expect(playerMock.setPlaybackPaused).not.toHaveBeenCalled();
  });

  it("keeps global playback when the parent removes the Wrapped view directly", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    expect(playerMock.contextId).toBe(storyContextId);

    await act(async () => root.render(null));
    expect(playerMock.contextId).toBe(storyContextId);
    expect(playerMock.current?.key).toBe(track.key);
    expect(playerMock.paused).toBe(false);
    expect(playerMock.setPlaybackPaused).not.toHaveBeenCalled();
  });

  it("pauses the Wrapped soundtrack when the document is hidden and keeps it paused on return", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    expect(playerMock.contextId).toBe(storyContextId);
    expect(playerMock.paused).toBe(false);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledOnce();
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledWith(true);
    expect(playerMock.paused).toBe(true);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledOnce();
    expect(playerMock.toggle).not.toHaveBeenCalled();
    expect(playerMock.paused).toBe(true);
  });

  it("pauses only Wrapped-context audio when Android backgrounds the app", async () => {
    isAndroidMock.mockReturnValue(true);
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    expect(appMock.addListener).toHaveBeenCalledWith("appStateChange", expect.any(Function));
    expect(appStateChangeHandler).toBeTypeOf("function");

    await act(async () => appStateChangeHandler?.({ isActive: false }));
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledOnce();
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledWith(true);
    expect(playerMock.paused).toBe(true);

    await act(async () => appStateChangeHandler?.({ isActive: true }));
    expect(playerMock.setPlaybackPaused).toHaveBeenCalledOnce();
    expect(playerMock.paused).toBe(true);
  });

  it("does not pause unrelated playback when Wrapped is open", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    playerMock.contextId = "playlist:my-mix";
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(playerMock.setPlaybackPaused).not.toHaveBeenCalled();
    expect(playerMock.paused).toBe(false);
  });

  it("routes the soundtrack play and pause button to the global player", async () => {
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    await act(async () => root.render(<WrappedStory stats={stats} onClose={vi.fn()} />));
    const pauseButton = document.body.querySelector<HTMLButtonElement>('button[aria-label="Pausar música del Wrapped"]');
    expect(pauseButton).not.toBeNull();
    await act(async () => click(pauseButton));
    expect(playerMock.toggle).toHaveBeenCalledOnce();
    expect(playerMock.paused).toBe(true);
  });
});
