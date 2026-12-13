import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GuidedTour from "./GuidedTour";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("GuidedTour", () => {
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

  it("avanza por la guía, navega a la vista correspondiente y permite cerrarla", async () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    await act(async () => root.render(<GuidedTour open onClose={onClose} onNavigate={onNavigate} />));

    expect(container.querySelector('[role="dialog"] h2')?.textContent).toBe("Bienvenido a ONDA");
    const next = () => [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.includes("Siguiente"));

    await act(async () => next()?.click());
    expect(container.querySelector('[role="dialog"] h2')?.textContent).toBe("Muévete por la app");
    expect(onNavigate).toHaveBeenCalledWith({ type: "home" });

    await act(async () => next()?.click());
    expect(container.querySelector('[role="dialog"] h2')?.textContent).toBe("Encuentra lo que quieres escuchar");
    expect(onNavigate).toHaveBeenLastCalledWith({ type: "search" });

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Cerrar tutorial"]')?.click());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
