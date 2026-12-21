import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ONDA Test: el aleatorio junto al play elige el modo de reproducción (lo pidió
 * el autor de ONDA el 21-dic: «simplificar el tipo de lista con el botón al lado
 * de reproducir»). La app oficial y la web conservan el aleatorio clásico.
 */

const { setShuffleModeMock, playerState } = vi.hoisted(() => ({
  setShuffleModeMock: vi.fn(async () => {}),
  playerState: { contextId: null as string | null, shuffleMode: "off" as string, shuffleBusy: false },
}));

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/player", () => ({
  primeVideoIds: vi.fn(),
  usePlayer: () => ({ ...playerState, setShuffleMode: setShuffleModeMock }),
}));
vi.mock("@/lib/channel", () => ({
  OnlyOn: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { ShuffleToggle } from "./CollectionControls";
import type { Track } from "@/lib/types";

const tracks = [{ key: "a" }, { key: "b" }] as unknown as Track[];
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  playerState.contextId = null;
  playerState.shuffleMode = "off";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const sheet = () => document.querySelector('[role="dialog"][aria-label="Modo de reproducción"]');
function row(label: string): HTMLButtonElement {
  const found = [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith(label));
  if (!found) throw new Error(`No hay opción «${label}»`);
  return found as HTMLButtonElement;
}

describe("ONDA Test: aleatorio junto al play con los modos", () => {
  it("abre una hoja con Orden normal y los cuatro modos", () => {
    act(() => root.render(<ShuffleToggle tracks={tracks} contextId="liked" />));
    expect(sheet()).toBeNull();
    act(() => (container.querySelector("button") as HTMLButtonElement).click());
    const labels = [...sheet()!.querySelectorAll("li button")].map((b) => b.textContent);
    expect(labels.join("|")).toMatch(/Orden normal.*Aleatorio Variado.*Inteligente \(2\+1\).*Modo Temática.*Full Random/);
    expect(row("Orden normal").getAttribute("aria-pressed")).toBe("true");
  });

  it("elegir un modo lo aplica a esta lista y cierra la hoja", () => {
    act(() => root.render(<ShuffleToggle tracks={tracks} contextId="liked" />));
    act(() => (container.querySelector("button") as HTMLButtonElement).click());
    act(() => row("Modo Temática").click());
    expect(setShuffleModeMock).toHaveBeenLastCalledWith("thematic", tracks, "liked", true);
    expect(sheet()).toBeNull();
  });

  it("el botón nombra el modo activo y «Orden normal» devuelve la lista a su orden", () => {
    playerState.contextId = "liked";
    playerState.shuffleMode = "smart";
    act(() => root.render(<ShuffleToggle tracks={tracks} contextId="liked" />));
    const toggle = container.querySelector("button") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-label")).toContain("Inteligente (2+1)");
    act(() => toggle.click());
    act(() => row("Orden normal").click());
    expect(setShuffleModeMock).toHaveBeenLastCalledWith("off", tracks, "liked", false);
  });

  it("Full Random no usa la lista y se puede elegir aunque la lista siga cargando", () => {
    act(() => root.render(<ShuffleToggle tracks={tracks} contextId="liked" loading />));
    act(() => (container.querySelector("button") as HTMLButtonElement).click());
    expect(row("Aleatorio Variado").disabled).toBe(true);
    act(() => row("Full Random").click());
    expect(setShuffleModeMock).toHaveBeenLastCalledWith("fullrandom", undefined, "fullrandom", true);
  });
});
