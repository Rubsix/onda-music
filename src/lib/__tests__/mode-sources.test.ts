import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";
import { clearModeSources, getModeSource, registerModeSource, resolveModeSource } from "@/lib/mode-sources";
import { resolveModeBase, stripPlaybackMarkers } from "@/lib/shuffle-modes";

const { spAllFastMock, spMock, getLocalPlaylistByIdMock } = vi.hoisted(() => ({
  spAllFastMock: vi.fn(),
  spMock: vi.fn(),
  getLocalPlaylistByIdMock: vi.fn(() => null),
}));

vi.mock("@/lib/api", () => ({ spAllFast: spAllFastMock, sp: spMock }));
vi.mock("@/hooks/useLocalPlaylists", () => ({ getLocalPlaylistById: getLocalPlaylistByIdMock }));

function mkTrack(key: string, title: string, artist: string): Track {
  return {
    key,
    spotifyId: key,
    uri: `spotify:track:${key}`,
    title,
    artists: [{ id: null, name: artist }],
    album: null,
    image: null,
    durationMs: 200_000,
    explicit: false,
  };
}

const original = [
  mkTrack("a", "The Phoenix", "Fall Out Boy"),
  mkTrack("b", "Inferno Clash", "Nombra101"),
  mkTrack("c", "weathergirl", "FLAVOR FOLEY"),
];

/** La misma lista después de pasar por Modo Temática: otro orden + bloques. */
const themed = [original[1], original[2], original[0]].map((t, i) => ({
  ...t,
  themeTag: i === 0 ? "AUTOPLAY" : "CONTINUACIÓN",
}));

beforeEach(() => {
  clearModeSources();
  vi.clearAllMocks();
});

describe("registro de listas originales por contexto", () => {
  it("guarda y devuelve una copia de la lista", () => {
    registerModeSource("playlist-1", original);
    const found = getModeSource("playlist-1");
    expect(found?.map((t) => t.key)).toEqual(["a", "b", "c"]);
    expect(found).not.toBe(original);
  });

  it("no expone listas vacías ni contextos desconocidos como fuentes de modo", () => {
    registerModeSource("vacia", []);
    expect(getModeSource("vacia")).toBeNull();
    expect(getModeSource("no-existe")).toBeNull();
    expect(getModeSource(null)).toBeNull();
  });

  it("el último registro manda (la vista se re-registra cuando cambia la lista)", () => {
    registerModeSource("playlist-1", original);
    registerModeSource("playlist-1", [original[2]]);
    expect(getModeSource("playlist-1")?.map((t) => t.key)).toEqual(["c"]);
  });

  it("no expone una página parcial y tampoco conserva como completa una lista anterior", () => {
    registerModeSource("playlist-1", original);
    registerModeSource("playlist-1", [original[0]], false);
    expect(getModeSource("playlist-1")).toBeNull();

    registerModeSource("playlist-1", [], false);
    expect(getModeSource("playlist-1")).toBeNull();

    registerModeSource("playlist-1", original, true);
    expect(getModeSource("playlist-1")?.map((t) => t.key)).toEqual(["a", "b", "c"]);
  });
});

describe("restauración de la fuente al cambiar el modo desde controles globales", () => {
  it("recupera la playlist desde Spotify después de una recarga", async () => {
    spAllFastMock.mockResolvedValueOnce([
      {
        item: {
          id: "a",
          name: "The Phoenix",
          uri: "spotify:track:a",
          duration_ms: 200_000,
          artists: [{ id: null, name: "Fall Out Boy" }],
          album: { id: "album-a", name: "Folie à Deux" },
        },
      },
      {
        track: {
          id: "b",
          name: "Inferno Clash",
          uri: "spotify:track:b",
          duration_ms: 200_000,
          artists: [{ id: null, name: "Nombra101" }],
          album: { id: "album-b", name: "Inferno" },
        },
      },
    ]);

    const restored = await resolveModeSource("12345678901234567890");
    expect(spAllFastMock).toHaveBeenCalledWith(
      "playlists/12345678901234567890/items?market=from_token&additional_types=track",
      10_000,
    );
    expect(restored?.map((t) => t.key)).toEqual(["a", "b"]);
    expect(getModeSource("12345678901234567890")?.map((t) => t.key)).toEqual(["a", "b"]);

    const baseAfterReload = resolveModeBase([], themed, restored);
    expect(baseAfterReload.map((t) => t.key)).toEqual(["a", "b"]);
    expect(baseAfterReload.every((t) => !t.themeTag && !t.isRecommended)).toBe(true);
  });

  it("una lista ya registrada evita una petición de red", async () => {
    registerModeSource("playlist-1", original);
    await expect(resolveModeSource("playlist-1")).resolves.toEqual(original);
    expect(spAllFastMock).not.toHaveBeenCalled();
  });
});

describe("apagar un modo desde un control global (sin semilla de la vista)", () => {
  it("recupera el orden real de la playlist en vez de la cola temática", () => {
    registerModeSource("playlist-1", original);

    // La cola viva está en modo Temática y el usuario pulsa «Original» desde
    // la barra del reproductor (no desde la vista).
    const base = resolveModeBase([], themed, getModeSource("playlist-1"));

    expect(base.map((t) => t.key)).toEqual(["a", "b", "c"]);
    expect(base.every((t) => !t.themeTag && !t.isRecommended)).toBe(true);
  });

  it("si el contexto no está registrado, cae en la cola pero sin marcas", () => {
    const base = resolveModeBase([], themed, getModeSource("desconocido"));
    expect(base).toHaveLength(themed.length);
    expect(base.map((t) => t.key)).toEqual(["b", "c", "a"]);
    expect(base.some((t) => t.themeTag)).toBe(false);
  });

  it("una base ya válida no se pisa con la cola transformada", () => {
    const fresh = stripPlaybackMarkers(original);
    const base = resolveModeBase(fresh, themed, getModeSource("playlist-1"));
    expect(base.map((t) => t.key)).toEqual(["a", "b", "c"]);
  });
});
