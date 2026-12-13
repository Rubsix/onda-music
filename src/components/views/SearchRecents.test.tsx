import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock } = vi.hoisted(() => ({
  playerMock: { prefetch: vi.fn(), play: vi.fn() },
}));
vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock }));
vi.mock("@/hooks/useLikes", () => ({
  canLike: (t: { uri?: string | null } | null) => Boolean(t?.uri?.startsWith("spotify:track:")),
  useLikes: () => ({ likedOf: () => false, toggle: vi.fn() }),
}));
vi.mock("@/components/ui", () => ({
  Cover: ({ src }: { src: string | null }) => <span role="img" data-src={src ?? ""} />,
}));

import SearchRecents from "./SearchRecents";
import { recordRecentSearch } from "@/lib/recent-searches";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "t1",
  spotifyId: "t1",
  uri: "spotify:track:t1",
  title: "Cuesta abajo",
  artists: [{ id: "morat", name: "Morat" }],
  album: { id: "album", name: "Lados B" },
  image: "https://example.com/cover.jpg",
  durationMs: 200_000,
  explicit: false,
};

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("SearchRecents (pantalla inicial de Buscar)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    playerMock.play.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  const render = async (onSearch = vi.fn(), navigate = vi.fn()) => {
    await act(async () => {
      root.render(<SearchRecents navigate={navigate} onSearch={onSearch} />);
    });
    return { onSearch, navigate };
  };

  it("tras actualizar la app, siembra «Recientes» con el historial de textos viejo", async () => {
    localStorage.setItem("onda.search_history_v1", JSON.stringify(["morat", "cuesta abajo"]));
    const { onSearch } = await render();

    expect(container.textContent).toContain("Recientes");
    expect(container.textContent).toContain("morat");
    expect(container.textContent).toContain("cuesta abajo");

    // Tocar una fila de texto repite la búsqueda (confirmada).
    const row = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent === "cuesta abajo");
    expect(row).toBeDefined();
    await act(async () => row!.click());
    expect(onSearch).toHaveBeenCalledWith("cuesta abajo");
  });

  it("mezcla entidades y textos; reproduce canciones y permite quitar filas", async () => {
    recordRecentSearch({ kind: "track", key: "t1", track });
    await render();

    expect(container.textContent).toContain("Canción • Morat");
    const playRow = Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
      .find((b) => b.textContent?.includes("Canción • Morat"));
    await act(async () => playRow!.click());
    expect(playerMock.play).toHaveBeenCalledWith([expect.objectContaining({ key: "t1" })], 0, "search-recent");

    const remove = container.querySelector<HTMLButtonElement>(
      "button[aria-label='Quitar Cuesta abajo de Recientes']",
    );
    expect(remove).not.toBeNull();
    await act(async () => remove!.click());
    expect(container.textContent).not.toContain("Canción • Morat");
  });

  it("sin nada guardado no muestra la sección (la exploración queda visible)", async () => {
    await render();
    expect(container.textContent).not.toContain("Recientes");
  });
});
