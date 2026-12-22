import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

vi.mock("@/hooks/player", () => ({ usePlayer: () => ({}), usePlayerControls: () => ({}) }));
vi.mock("@/components/ui", () => ({
  Cover: ({ alt }: { alt: string }) => <span>{alt}</span>,
  PlaylistModeBar: () => null,
  TrackTable: () => null,
}));

import { DjSelectionPreview } from "./DjLivi";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const track: Track = {
  key: "spotify:track:preview",
  spotifyId: "preview",
  uri: "spotify:track:preview",
  title: "Canción de prueba",
  artists: [{ id: "artist", name: "Artista" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
};

describe("vista previa de DJ Livi", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("permite quitar, regenerar, reproducir, agregar y deshacer solo cuando se pulsa cada acción", async () => {
    const actions = {
      remove: vi.fn(),
      replace: vi.fn(),
      enqueue: vi.fn(),
      regenerate: vi.fn(),
      discard: vi.fn(),
      undo: vi.fn(),
    };

    await act(async () => {
      root.render(
        <DjSelectionPreview
          selection={{ tracks: [track], title: "Selección de prueba", contextId: "djlivi:session" }}
          undoAvailable
          onRemove={actions.remove}
          onReplace={actions.replace}
          onEnqueue={actions.enqueue}
          onRegenerate={actions.regenerate}
          onDiscard={actions.discard}
          onUndo={actions.undo}
        />,
      );
    });

    expect(container.textContent).toContain("Tu cola actual no cambia hasta que elijas una acción.");
    expect(container.textContent).toContain("Canción de prueba");
    Object.values(actions).forEach((action) => expect(action).not.toHaveBeenCalled());

    const click = async (selector: string) => {
      const button = container.querySelector<HTMLButtonElement>(selector);
      expect(button).not.toBeNull();
      await act(async () => button?.click());
    };
    await click('button[aria-label="Quitar Canción de prueba de la vista previa"]');
    await click('button[title="Reproducir y sustituir cola"]');
    await click('button[title="Agregar a la cola"]');
    await click('button[title="Regenerar selección"]');
    await click('button[title="Deshacer cambio de cola"]');
    await click('button[title="Descartar"]');

    expect(actions.remove).toHaveBeenCalledWith(0);
    expect(actions.replace).toHaveBeenCalledOnce();
    expect(actions.enqueue).toHaveBeenCalledOnce();
    expect(actions.regenerate).toHaveBeenCalledOnce();
    expect(actions.undo).toHaveBeenCalledOnce();
    expect(actions.discard).toHaveBeenCalledOnce();
  });
});
