import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { setShuffleModeMock, playerState } = vi.hoisted(() => ({
  setShuffleModeMock: vi.fn(async () => {}),
  playerState: { contextId: null as string | null, shuffleMode: "off" as string },
}));

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/player", () => ({
  usePlayer: () => ({ ...playerState, setShuffleMode: setShuffleModeMock }),
}));

import {
  FilterBar,
  SelectionBar,
  ShuffleToggle,
  SortSheet,
  likedSortChoices,
  playlistSortChoices,
  sortChoiceLabel,
} from "./CollectionControls";
import type { Track } from "@/lib/types";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function button(scope: ParentNode, text: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find(
    (b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text,
  );
  if (!found) throw new Error(`No hay botón «${text}»`);
  return found as HTMLButtonElement;
}

describe("opciones de «Ordenar por»", () => {
  it("las playlists sin fechas reales no ofrecen «Agregados recientemente»", () => {
    expect(playlistSortChoices(false).map((c) => c.label)).toEqual(["Orden personalizado", "Título", "Artista", "Álbum", "Duración"]);
    expect(playlistSortChoices(true).map((c) => c.label)).toContain("Agregados recientemente");
  });

  it("la píldora solo nombra el orden cuando no es el de la lista", () => {
    const playlist = playlistSortChoices(true);
    expect(sortChoiceLabel(playlist, "original")).toBeNull();
    expect(sortChoiceLabel(playlist, "title-desc")).toBe("Título");
    expect(sortChoiceLabel(playlist, "album-asc")).toBe("Álbum");
    const liked = likedSortChoices();
    // En «Tus me gusta» su orden propio ya es «agregados recientemente», en ambos sentidos.
    expect(sortChoiceLabel(liked, "original")).toBeNull();
    expect(sortChoiceLabel(liked, "date-asc")).toBeNull();
    expect(sortChoiceLabel(liked, "artist-asc")).toBe("Artista");
  });
});

describe("piezas de las listas", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    playerState.contextId = null;
    playerState.shuffleMode = "off";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("la hoja aplica otra opción en su sentido por defecto y se cierra", () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    act(() => {
      root.render(<SortSheet value="title-asc" choices={playlistSortChoices(true)} onChange={onChange} onClose={onClose} />);
    });
    const sheet = document.body.querySelector("[role='dialog'][aria-label='Ordenar por']")!;
    expect(sheet).not.toBeNull();
    expect(button(sheet, "Título").getAttribute("aria-pressed")).toBe("true");
    expect(button(sheet, "Artista").getAttribute("aria-pressed")).toBe("false");
    act(() => button(sheet, "Artista").click());
    expect(onChange).toHaveBeenCalledWith("artist-asc");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("tocar la opción marcada invierte el sentido; la de un solo sentido solo cierra", () => {
    const onChange = vi.fn();
    const onClose = vi.fn();
    act(() => {
      root.render(<SortSheet value="title-asc" choices={playlistSortChoices(true)} onChange={onChange} onClose={onClose} />);
    });
    const sheet = document.body.querySelector("[role='dialog']")!;
    expect(button(sheet, "Título").textContent).toContain("A-Z");
    act(() => button(sheet, "Título").click());
    expect(onChange).toHaveBeenLastCalledWith("title-desc");

    onChange.mockClear();
    act(() => {
      root.render(<SortSheet value="original" choices={playlistSortChoices(true)} onChange={onChange} onClose={onClose} />);
    });
    act(() => button(document.body.querySelector("[role='dialog']")!, "Orden personalizado").click());
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("la barra de selección cuenta, desactiva acciones sin selección y alterna Todas/Ninguna", () => {
    const onExit = vi.fn();
    const onToggleAll = vi.fn();
    const add = vi.fn();
    const remove = vi.fn();
    const actions = [
      { id: "add", label: "Agregar a playlist", onClick: add },
      { id: "remove", label: "Eliminar", ariaLabel: "Quitar de esta playlist", danger: true, onClick: remove },
    ];
    act(() => {
      root.render(<SelectionBar count={0} total={3} onExit={onExit} onToggleAll={onToggleAll} actions={actions} />);
    });
    const bar = container.querySelector("[role='toolbar']")!;
    expect(bar.getAttribute("aria-label")).toBe("Acciones de la selección");
    expect(bar.textContent).toContain("0 seleccionadas");
    expect(button(bar, "Agregar a playlist").disabled).toBe(true);
    expect(button(bar, "Todas")).toBeTruthy();

    act(() => {
      root.render(<SelectionBar count={1} total={3} onExit={onExit} onToggleAll={onToggleAll} actions={actions} />);
    });
    expect(bar.textContent).toContain("1 seleccionada");
    act(() => button(bar, "Quitar de esta playlist").click());
    expect(remove).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(<SelectionBar count={3} total={3} onExit={onExit} onToggleAll={onToggleAll} actions={actions} />);
    });
    act(() => button(bar, "Ninguna").click());
    expect(onToggleAll).toHaveBeenCalledTimes(1);
    act(() => button(bar, "Salir de la selección").click());
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("la barra «Filtrar» marca el género activo y tocarlo de nuevo lo quita", () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    act(() => {
      root.render(<FilterBar chips={["pop", "rock"]} active="rock" labelOf={(g) => g.toUpperCase()} onPick={onPick} onClose={onClose} />);
    });
    expect(button(container, "ROCK").getAttribute("aria-pressed")).toBe("true");
    act(() => button(container, "ROCK").click());
    expect(onPick).toHaveBeenLastCalledWith(null);
    act(() => button(container, "POP").click());
    expect(onPick).toHaveBeenLastCalledWith("pop");
    act(() => button(container, "Quitar el filtro y cerrar").click());
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(<FilterBar chips={[]} active={null} labelOf={(g) => g} onPick={onPick} onClose={onClose} />);
    });
    expect(container.textContent).toContain("Buscando los géneros de tus canciones…");
  });

  it("el aleatorio junto al play baraja la lista o la devuelve a su orden", () => {
    const tracks = [{ key: "a" }, { key: "b" }] as unknown as Track[];
    act(() => {
      root.render(<ShuffleToggle tracks={tracks} contextId="liked" />);
    });
    act(() => button(container, "Reproducir en aleatorio").click());
    expect(setShuffleModeMock).toHaveBeenLastCalledWith("shuffle", tracks, "liked", true);

    playerState.contextId = "liked";
    playerState.shuffleMode = "shuffle";
    act(() => {
      root.render(<ShuffleToggle tracks={tracks} contextId="liked" />);
    });
    const on = button(container, "Quitar el aleatorio");
    expect(on.getAttribute("aria-pressed")).toBe("true");
    act(() => on.click());
    expect(setShuffleModeMock).toHaveBeenLastCalledWith("off", tracks, "liked", false);

    act(() => {
      root.render(<ShuffleToggle tracks={tracks} contextId="otra" loading />);
    });
    expect(button(container, "Reproducir en aleatorio").disabled).toBe(true);
  });
});
