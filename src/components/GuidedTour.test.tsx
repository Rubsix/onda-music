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

describe("GuidedTour: recorridos y temas", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });
  const title = () => container.querySelector('[role="dialog"] h2')?.textContent;
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text));

  it("el recorrido rápido solo pasa por lo esencial y termina cerrando", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<GuidedTour open onClose={onClose} onNavigate={vi.fn()} />));
    await act(async () => button("Recorrido rápido")?.click());
    expect(container.textContent).toContain("Recorrido rápido · 2/7");
    expect(title()).toBe("Muévete por la app");
    for (let i = 0; i < 5; i++) await act(async () => button("Siguiente")?.click());
    expect(title()).toBe("Privacidad y preferencias");
    await act(async () => button("Terminar")?.click());
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("los temas saltan directo y las flechas del teclado avanzan", async () => {
    const onNavigate = vi.fn();
    await act(async () => root.render(<GuidedTour open onClose={vi.fn()} onNavigate={onNavigate} />));
    await act(async () => button("DJ Livi")?.click());
    expect(title()).toBe("DJ Livi");
    expect(onNavigate).toHaveBeenLastCalledWith({ type: "dj" });
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(title()).toBe("Ajusta cómo suena");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(title()).toBe("DJ Livi");
  });

  it("en la web no muestra pasos solo de Android y permite retomar el progreso", async () => {
    await act(async () => root.render(<GuidedTour open onClose={vi.fn()} onNavigate={vi.fn()} />));
    await act(async () => button("Sin conexión")?.click());
    await act(async () => button("Siguiente")?.click());
    expect(title()).toBe("Tu historial y estadísticas"); // salta «Caché…» (solo Android)
    await act(async () => root.render(<GuidedTour open={false} onClose={vi.fn()} onNavigate={vi.fn()} />));
    await act(async () => root.render(<GuidedTour open onClose={vi.fn()} onNavigate={vi.fn()} startToken={1} />));
    await act(async () => button("Continuar donde quedaste")?.click());
    expect(title()).toBe("Tu historial y estadísticas");
  });
});
