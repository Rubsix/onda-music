import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsView from "./SettingsView";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("SettingsView", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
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

  it("guarda el cambio del control Modo YouTube", async () => {
    await act(async () => root.render(<SettingsView />));
    const button = container.querySelector<HTMLButtonElement>('button[aria-pressed]');

    expect(button?.textContent).toContain("Modo YouTube");
    expect(button?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => button?.click());
    expect(button?.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("onda.youtube-mode.v1")).toBe("enabled");
  });

  it("persiste la preferencia de movimiento y deja el tutorial reabrible", async () => {
    const onStartTutorial = vi.fn();
    await act(async () => root.render(<SettingsView onStartTutorial={onStartTutorial} />));
    const motionGroup = container.querySelector<HTMLElement>('[aria-label="Preferencia de animaciones"]');
    const reduced = [...(motionGroup?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((button) => button.textContent?.trim() === "Reducidas");

    expect(reduced?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => reduced?.click());
    expect(reduced?.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("onda.motion-preference.v1")).toBe("reduced");

    const tutorial = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.includes("Volver a ver el tutorial"));
    expect(tutorial).toBeDefined();
    await act(async () => tutorial?.click());
    expect(onStartTutorial).toHaveBeenCalledOnce();
  });
});
