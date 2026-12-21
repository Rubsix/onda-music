import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShuffleMode } from "@/lib/types";

/**
 * El usuario reportó (dos tandas): «después de cambiar el modo temática, las
 * canciones siguen agrupadas por temas aunque cambies de modo» y «en el resto
 * la solución es momentánea, al volver a la lista vuelve el bug».
 *
 * Contrato: las vistas garantizan sembrar la lista CANÓNICA (su orden real
 * con ordenación y filtro), nunca la cola transformada; la barra la pasa
 * SIEMPRE (activar, cambiar y restaurar), de modo que cada restauración
 * reinstala el orden real y regraba limpia la base del reproductor, curando
 * estados contaminados por versiones anteriores. Full Random es la excepción:
 * no usa la semilla para nada y conserva su contexto propio.
 */

vi.mock("@/lib/api", () => ({ sp: vi.fn(), spAllFast: vi.fn(async () => []) }));
vi.mock("@/lib/session-client", () => ({
  getClientSession: () => ({ userId: "test-user" }),
  subscribeClientSession: () => () => {},
  useClientSession: () => ({ userId: "test-user" }),
}));
vi.mock("swr", () => ({ default: () => ({ data: undefined }) }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/DedicateModal", () => ({ openDedicate: vi.fn() }));
vi.mock("@/hooks/useLikes", () => ({
  canLike: () => false,
  useLikes: () => ({ likedOf: () => false, toggle: vi.fn() }),
}));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  getLocalPlaylistById: () => null,
  useLocalPlaylists: () => ({ playlists: [], addTrackToPlaylist: vi.fn() }),
}));

const { setShuffleMode, playerStub } = vi.hoisted(() => {
  const setShuffleMode = vi.fn(async () => undefined);
  const playerStub = {
    contextId: "liked",
    shuffleMode: "off" as ShuffleMode,
    shuffleBusy: false,
    setShuffleMode,
  };
  return { setShuffleMode, playerStub };
});

vi.mock("@/hooks/player", () => ({
  primeVideoIds: vi.fn(),
  usePlayer: () => playerStub,
}));

import { PlaylistModeMenu as PlaylistModeBar } from "./ui";
import type { Track } from "@/lib/types";

const viewTracks: Track[] = ["a", "b", "c"].map((key) => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Tema ${key}`,
  artists: [{ id: "ar1", name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.clearAllMocks();
  playerStub.contextId = "liked";
  playerStub.shuffleMode = "off";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<PlaylistModeBar tracks={viewTracks} contextId="liked" />);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/* Los modos viven en un menú: se abre con el botón único antes de elegir. */
function openMenu() {
  if (host.querySelector('[role="menu"]')) return;
  const toggle = host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  expect(toggle, "botón único de modos visible").toBeTruthy();
  act(() => toggle!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

function click(label: string) {
  openMenu();
  const button = [...host.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  expect(button, `botón «${label}» visible`).toBeTruthy();
  act(() => button!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

async function rerender(loading = false) {
  await act(async () => {
    root.render(<PlaylistModeBar tracks={viewTracks} contextId="liked" loading={loading} />);
  });
}

describe("PlaylistModeBar: un solo botón para los cuatro modos", () => {
  it("cerrado solo muestra un botón; al abrirlo aparecen los cuatro modos", () => {
    expect(host.querySelectorAll("button")).toHaveLength(1);
    openMenu();
    const items = [...host.querySelectorAll('[role="menuitemradio"]')].map((b) => b.textContent);
    expect(items.join("|")).toMatch(/Aleatorio Variado.*Inteligente \(2\+1\).*Modo Temática.*Full Random/);
  });

  it("el botón muestra el modo activo de esta lista", async () => {
    playerStub.shuffleMode = "thematic";
    await rerender();
    expect(host.querySelector('button[aria-haspopup="menu"]')?.textContent).toContain("Modo Temática");
  });
});

describe("PlaylistModeBar: siembre canónica en todos los caminos", () => {
  it("desactivar un modo activo restaura con la lista canónica de la vista", async () => {
    playerStub.shuffleMode = "thematic";
    await rerender();
    click("Modo Temática");
    expect(setShuffleMode).toHaveBeenCalledWith("off", viewTracks, "liked", false);
  });

  it("cambiar de temática a Aleatorio Variado usa la lista canónica como nueva base", async () => {
    playerStub.shuffleMode = "thematic";
    await rerender();
    click("Aleatorio Variado");
    expect(setShuffleMode).toHaveBeenCalledWith("shuffle", viewTracks, "liked", true);
  });

  it("el botón «Orden original» restaura el orden real de la lista", async () => {
    playerStub.shuffleMode = "smart";
    await rerender();
    click("Orden original");
    expect(setShuffleMode).toHaveBeenCalledWith("off", viewTracks, "liked", false);
  });

  it("activar un modo desde apagado usa la lista visible y su contexto", async () => {
    playerStub.shuffleMode = "off";
    await rerender();
    click("Modo Temática");
    expect(setShuffleMode).toHaveBeenCalledWith("thematic", viewTracks, "liked", true);
  });

  it("con la cola de otra vista sonando, activar usa la lista visible y su contexto", async () => {
    playerStub.shuffleMode = "shuffle";
    playerStub.contextId = "playlist:otro";
    await rerender();
    click("Modo Temática");
    expect(setShuffleMode).toHaveBeenCalledWith("thematic", viewTracks, "liked", true);
  });

  it("Full Random nunca recibe la lista (no la usa) y conserva su contexto propio", async () => {
    playerStub.shuffleMode = "off";
    await rerender();
    click("Full Random");
    expect(setShuffleMode).toHaveBeenCalledWith("fullrandom", undefined, "fullrandom", true);
  });

  it("bloquea modos de playlist hasta terminar la paginación, sin bloquear Full Random", async () => {
    playerStub.shuffleMode = "thematic";
    await rerender(true);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Cargando todas las canciones");
    openMenu();
    for (const label of ["Aleatorio Variado", "Inteligente (2+1)", "Modo Temática", "Orden original"]) {
      const button = [...host.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
      expect(button?.disabled, `botón «${label}» deshabilitado`).toBe(true);
    }
    const fullRandom = [...host.querySelectorAll('[role="menu"] button')].find((b) => b.textContent?.includes("Full Random")) as HTMLButtonElement | undefined;
    expect(fullRandom?.disabled).toBe(false);
    click("Aleatorio Variado");
    expect(setShuffleMode).not.toHaveBeenCalled();
  });
});
