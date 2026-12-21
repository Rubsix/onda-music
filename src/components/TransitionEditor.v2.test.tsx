import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Editor nuevo del Mix (solo ONDA Test): filas que abren hojas con ✓, filtro y
 * efecto por separado, bucles, volumen a mano y velocidad sin beatmatching.
 */

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/player", () => ({ usePlayer: () => ({ mixing: false, flash: vi.fn() }) }));
vi.mock("@/lib/channel", () => ({ useChannel: () => "android-test" }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: { stopMixPreview: vi.fn(async () => {}) } }));

import TransitionEditor from "./TransitionEditor";
import { pairFit, compatibleWith } from "./PlaylistMixPanel";
import { presetProgram, type TransitionProgram } from "@/lib/transitions";
import type { Track } from "@/lib/types";

const track = (key: string, title = key) => ({ key, title, artists: [{ name: "X" }], image: null, durationMs: 200_000 }) as unknown as Track;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const button = (label: string) => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(label) || b.getAttribute("aria-label") === label);
  if (!found) throw new Error(`Sin botón ${label}`);
  return found as HTMLButtonElement;
};
const sheet = (title: string) => document.querySelector(`[role="dialog"][aria-label="${title}"]`);
const option = (title: string, label: string) => {
  const found = [...(sheet(title)?.querySelectorAll('[role="option"]') ?? [])].find((b) => b.textContent?.startsWith(label));
  if (!found) throw new Error(`Sin opción ${label}`);
  return found as HTMLButtonElement;
};

function open(initial: TransitionProgram | null, onSave = vi.fn()) {
  act(() => root.render(<TransitionEditor a={track("a", "Uno")} b={track("b", "Dos")} initial={initial} onCancel={vi.fn()} onSave={onSave} />));
  return onSave;
}

describe("editor del Mix en ONDA Test", () => {
  it("el filtro antiguo pasa a su fila y el efecto queda libre", () => {
    const onSave = open(presetProgram("sweep"));
    expect(button("Filtro").textContent).toContain("Pasa-altos de entrada y pasa-bajos de salida");
    act(() => button("Efectos").click());
    act(() => option("Efectos", "Eco de salida").click());
    act(() => button("Guardar").click());
    const saved = onSave.mock.calls[0]![0] as TransitionProgram;
    expect(saved.fx).toBe("echoOut");
    expect(saved.filter).toBe("highpassInLowpassOut");
  });

  it("las hojas marcan con ✓ la opción elegida", () => {
    open(null);
    act(() => button("Ecualizador").click());
    expect(option("Ecualizador", "Intercambio de graves al centro").getAttribute("aria-selected")).toBe("true");
    act(() => option("Ecualizador", "Corte largo de graves").click());
    expect(sheet("Ecualizador")).toBeNull();
    expect(button("Ecualizador").textContent).toContain("Corte largo de graves");
  });

  it("bucles, volumen a mano y velocidad se guardan", () => {
    const onSave = open(null);
    act(() => button("Bucles").click());
    act(() => option("Bucles", "Bucle de 4 pulsos").click());
    act(() => button("Volumen").click());
    act(() => option("Volumen", "Personalizado").click());
    expect(sheet("Volumen")?.querySelectorAll("circle").length).toBe(10);
    act(() => button("Cerrar").click());
    act(() => button("Beatmatching").click());
    act(() => button("Velocidad").click());
    act(() => button("Más rápida").click());
    act(() => button("Más rápida").click());
    act(() => button("Cerrar").click());
    act(() => button("Guardar").click());
    const saved = onSave.mock.calls[0]![0] as TransitionProgram;
    expect(saved).toMatchObject({ loopBeats: 4, volume: "custom", tempoMatch: false, speedPct: 2 });
    expect(saved.curve?.a).toHaveLength(5);
  });
});

describe("compatibilidad de la lista del Mix", () => {
  it("✓ con tempo y tonalidad cercanos, ⚠ si no, nada sin análisis", () => {
    expect(pairFit({ bpm: 124, camelot: "8A", tone: "" }, { bpm: 126, camelot: "9A", tone: "" })).toBe("good");
    expect(pairFit({ bpm: 124, camelot: "8A", tone: "" }, { bpm: 62, camelot: "8B", tone: "" })).toBe("good");
    expect(pairFit({ bpm: 124, camelot: "8A", tone: "" }, { bpm: 124, camelot: "3B", tone: "" })).toBe("warn");
    expect(pairFit({ bpm: 90, camelot: "8A", tone: "" }, { bpm: 128, camelot: "8A", tone: "" })).toBe("warn");
    expect(pairFit(undefined, { bpm: 128, camelot: "8A", tone: "" })).toBeNull();
  });

  it("sugiere canciones de la playlist que combinan, las más parecidas primero", () => {
    const tracks = ["a", "b", "c", "d", "e"].map((k) => track(k));
    const badges = new Map([
      ["a", { bpm: 124, camelot: "8A", tone: "" }],
      ["b", { bpm: 124, camelot: "8A", tone: "" }],
      ["c", { bpm: 128, camelot: "9A", tone: "" }],
      ["d", { bpm: 125, camelot: "7A", tone: "" }],
      ["e", { bpm: 124, camelot: "2B", tone: "" }],
    ]);
    const keys = compatibleWith(tracks[0]!, tracks, badges, ["a", "b"]).map((s) => s.track.key);
    expect(keys).toEqual(["d", "c"]);
  });
});
