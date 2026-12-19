import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { hookState, spMock, toastMock } = vi.hoisted(() => ({
  hookState: {
    playlists: [] as { id: string; name: string; image: string | null; spotifyId?: string | null; managed?: string }[],
    createPlaylist: vi.fn(async () => "local_pl_nueva"),
    addTracksToPlaylist: vi.fn(async () => {}),
  },
  spMock: vi.fn(async () => undefined),
  toastMock: vi.fn(),
}));

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/useLocalPlaylists", () => ({ useLocalPlaylists: () => hookState }));
vi.mock("@/lib/api", () => ({ sp: spMock, spAllFast: vi.fn(async () => []) }));
vi.mock("@/lib/session-client", () => ({ useClientSession: () => ({ userId: "yo", mode: "oauth" }) }));
vi.mock("@/lib/toast", () => ({ toast: toastMock }));
vi.mock("@/components/ui", () => ({ Cover: () => <span /> }));
vi.mock("swr", () => ({
  default: (key: string | null) => ({
    data: key ? [{ id: "spRemota", name: "Remota de Spotify", images: [] }, { id: "spVinculada", name: "Vinculada", images: [] }] : undefined,
    isLoading: false,
  }),
}));

import AddTracksSheet from "./AddTracksSheet";
import type { Track } from "@/lib/types";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const spotifyTrack = { key: "s1", uri: "spotify:track:s1", title: "De Spotify", artists: [] } as unknown as Track;
const youtubeTrack = { key: "yt:v1", videoId: "v1", source: "youtube", title: "De YouTube", artists: [] } as unknown as Track;

function button(text: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
  if (!found) throw new Error(`No hay botón «${text}»`);
  return found as HTMLButtonElement;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("«Agregar a playlist» con varias canciones", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    hookState.playlists = [
      { id: "local_pl_solo", name: "Solo ONDA", image: null },
      { id: "local_pl_link", name: "Vinculada", image: null, spotifyId: "spVinculada" },
      { id: "local_pl_actual", name: "La que miras", image: null },
      { id: "local_pl_diaria", name: "Diaria", image: null, managed: "daily-discoveries" },
    ];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("lista ONDA y Spotify sin la playlist abierta, las automáticas ni las ya vinculadas", () => {
    act(() => {
      root.render(<AddTracksSheet tracks={[spotifyTrack]} onClose={() => {}} excludePlaylistId="local_pl_actual" />);
    });
    const text = document.body.textContent ?? "";
    expect(text).toContain("1 canción seleccionada");
    expect(text).toContain("Solo ONDA");
    expect(text).toContain("Remota de Spotify");
    expect(text).not.toContain("La que miras");
    expect(text).not.toContain("Diaria");
    // «Vinculada» sale una sola vez: como playlist de ONDA, no repetida como de Spotify.
    expect(text.split("Vinculada").length - 1).toBe(1);
  });

  it("a una playlist vinculada con Spotify no van las de YouTube, y se avisa", async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    act(() => {
      root.render(<AddTracksSheet tracks={[spotifyTrack, youtubeTrack]} onClose={onClose} onDone={onDone} />);
    });
    act(() => button("Vinculada").click());
    await flush();
    expect(hookState.addTracksToPlaylist).toHaveBeenCalledWith("local_pl_link", [spotifyTrack]);
    expect(toastMock.mock.calls[0][0]).toContain("La de YouTube no se pudo agregar");
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("una playlist nueva con canciones de YouTube se crea solo en ONDA", async () => {
    act(() => {
      root.render(<AddTracksSheet tracks={[spotifyTrack, youtubeTrack]} onClose={() => {}} />);
    });
    act(() => button("Nueva playlist").click());
    const input = document.body.querySelector("input[aria-label='Nombre de la nueva playlist']") as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Para el viaje");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => button("Crear").click());
    await flush();
    expect(hookState.createPlaylist).toHaveBeenCalledWith("Para el viaje", "", null, { localOnly: true });
    expect(hookState.addTracksToPlaylist).toHaveBeenCalledWith("local_pl_nueva", [spotifyTrack, youtubeTrack]);
  });

  it("a una playlist de Spotify solo van las que existen en Spotify", async () => {
    act(() => {
      root.render(<AddTracksSheet tracks={[spotifyTrack, youtubeTrack]} onClose={() => {}} />);
    });
    act(() => button("Remota de Spotify").click());
    await flush();
    expect(spMock).toHaveBeenCalledWith("playlists/spRemota/items", {
      method: "POST",
      body: JSON.stringify({ uris: ["spotify:track:s1"] }),
    });
  });
});
