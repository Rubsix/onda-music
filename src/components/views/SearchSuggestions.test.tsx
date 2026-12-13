import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock } = vi.hoisted(() => ({
  playerMock: { prefetch: vi.fn(), play: vi.fn() },
}));
vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock }));
vi.mock("@/lib/search-history", () => ({
  useSearchHistory: () => ["cuesta abajo", "cuesta arriba", "morat"],
}));
vi.mock("@/components/ui", () => ({
  Cover: ({ src }: { src: string | null }) => <span role="img" data-src={src ?? ""} />,
}));
vi.mock("@/hooks/useLikes", () => ({
  canLike: (t: { uri?: string | null } | null) => Boolean(t?.uri?.startsWith("spotify:track:")),
  // Solo «Me Mata» está en Tus me gusta: el check verde debe ser exclusivo.
  useLikes: () => ({ likedOf: (t: { uri?: string | null }) => t.uri === "spotify:track:liked-song" }),
}));

import SearchSuggestions from "./SearchSuggestions";
import { getRecentSearches } from "@/lib/recent-searches";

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
    }, {
      id: "liked-song",
      uri: "spotify:track:liked-song",
      name: "Me Mata",
      duration_ms: 190_000,
      explicit: false,
      artists: [{ id: "morat", name: "Morat" }],
      album: { id: "album", name: "Balas perdidas", images: [] },
    }],
    total: 2,
    limit: 10,
    next: null,
  },
  artists: {
    items: [{ id: "morat", name: "Morat", images: [] }],
  },
};

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("SearchSuggestions (mientras se escribe, estilo Spotify)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    playerMock.play.mockClear();
    playerMock.prefetch.mockClear();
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

  const render = async (onSubmit = vi.fn(), onType = vi.fn()) => {
    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map(), fetcher: async () => spotifyResults }}>
          <SearchSuggestions query="cuesta" onSubmit={onSubmit} onType={onType} navigate={vi.fn()} />
        </SWRConfig>,
      );
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    return { onSubmit, onType };
  };

  it("muestra la consulta, completados del historial y canciones con check", async () => {
    await render();
    const text = container.textContent ?? "";
    // La consulta escrita + completados del historial que empiezan igual.
    expect(text).toContain("cuesta abajo");
    expect(text).toContain("cuesta arriba");
    expect(text).not.toContain("morat");
    // Canción sugerida de Spotify con su fila tipo «Canción • Artista».
    expect(text).toContain("Cuesta abajo");
    expect(text).toContain("Canción • Morat");
    // También aparecen ARTISTAS sugeridos (fila redonda «Artista»).
    expect(text).toContain("Artista");
    // El check verde SOLO en canciones que están en Tus me gusta.
    const checks = container.querySelectorAll("[aria-label='En Tus me gusta']");
    expect(checks).toHaveLength(1);
    const likedRow = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent?.includes("Me Mata"));
    expect(likedRow?.querySelector("[aria-label='En Tus me gusta']")).not.toBeNull();
    const unlikedRow = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent?.includes("Cuesta abajo") && b.textContent.includes("Canción"));
    expect(unlikedRow?.querySelector("[aria-label='En Tus me gusta']")).toBeNull();
  });

  it("el autocompletado de YouTube pide solo canciones, no espera a la búsqueda de videos", async () => {
    localStorage.setItem("onda.youtube-mode.v1", "enabled");
    const youtubeTrack = {
      key: "yt:cuesta",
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
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ tracks: [youtubeTrack], videos: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(
        <SWRConfig value={{ provider: () => new Map(), fetcher: async () => spotifyResults }}>
          <SearchSuggestions query="cuesta" onSubmit={vi.fn()} onType={vi.fn()} navigate={vi.fn()} />
        </SWRConfig>,
      );
    });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 420)); });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/yt/search?q=cuesta&kind=songs",
      expect.objectContaining({ credentials: "same-origin" }),
    );
    expect(playerMock.prefetch).toHaveBeenCalledWith(expect.objectContaining({ key: "yt:cuesta" }));
    expect(container.textContent).toContain("Cuesta abajo");
  });

  it("tocar una consulta la CONFIRMA; la flecha «↖» solo rellena la caja", async () => {
    const { onSubmit, onType } = await render();
    const queryRow = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent === "cuesta abajo");
    expect(queryRow).toBeDefined();
    await act(async () => queryRow!.click());
    expect(onSubmit).toHaveBeenCalledWith("cuesta abajo");

    const arrow = container.querySelector<HTMLButtonElement>(
      "button[aria-label='Escribir «cuesta arriba» en la búsqueda']",
    );
    expect(arrow).not.toBeNull();
    await act(async () => arrow!.click());
    expect(onType).toHaveBeenCalledWith("cuesta arriba");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("tocar una canción la reproduce y la guarda en Recientes", async () => {
    await render();
    const trackRow = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent?.includes("Canción • Morat"));
    expect(trackRow).toBeDefined();
    await act(async () => trackRow!.click());
    expect(playerMock.prefetch).toHaveBeenCalledWith(expect.objectContaining({ key: "spotify-cuesta" }));
    expect(playerMock.play).toHaveBeenCalledWith(
      [expect.objectContaining({ key: "spotify-cuesta" })],
      0,
      expect.stringMatching(/^search-suggestion:/),
    );
    const recents = getRecentSearches();
    expect(recents).toHaveLength(1);
    expect(recents[0]).toMatchObject({ kind: "track", key: "spotify-cuesta" });
  });
});
