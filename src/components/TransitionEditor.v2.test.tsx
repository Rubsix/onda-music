import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Editor nuevo del Mix (solo ONDA Test): filas que abren hojas deslizables con ✓, filtro y
 * efecto por separado, bucles, capas dibujadas a mano, duración y velocidad.
 */

vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/hooks/player", () => {
  const api = { mixing: false, flash: vi.fn(), current: null };
  return { usePlayer: () => api, usePlayerControls: () => api, usePlayerClock: () => 0 };
});
vi.mock("@/lib/channel", () => ({ useChannel: () => "android-test" }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: { stopMixPreview: vi.fn(async () => {}) } }));

import TransitionEditor from "./TransitionEditor";
import { pairFit, compatibleWith } from "./PlaylistMixPanel";
import { SongSpeedSheet } from "./mix/MixSheets";
import {
  customLanePatch,
  keyframesFromProgram,
  presetProgram,
  readMixConfig,
  setSongSpeed,
  songSpeedFor,
  speedWithSongs,
  transitionLanes,
  type TransitionProgram,
} from "@/lib/transitions";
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
    act(() => option("Efectos", "Salida final con eco de ¾").click());
    act(() => button("Guardar").click());
    const saved = onSave.mock.calls[0]![0] as TransitionProgram;
    expect(saved.fx).toBe("echoOut");
    expect(saved.filter).toBe("highpassInLowpassOut");
  });

  it("las hojas marcan con ✓ y siguen abiertas para seguir escuchando", () => {
    open(null);
    act(() => button("Ecualizador").click());
    expect(option("Ecualizador", "Intercambio de graves al centro").getAttribute("aria-selected")).toBe("true");
    act(() => option("Ecualizador", "Corte largo de graves").click());
    expect(sheet("Ecualizador")).not.toBeNull();
    expect(option("Ecualizador", "Corte largo de graves").getAttribute("aria-selected")).toBe("true");
    act(() => button("Cerrar").click());
    expect(sheet("Ecualizador")).toBeNull();
    expect(button("Ecualizador").textContent).toContain("Corte largo de graves");
  });

  it("los puntos de la hoja pasan a otra (Volumen → Filtro)", () => {
    open(null);
    act(() => button("Volumen").click());
    expect(sheet("Volumen")).not.toBeNull();
    const dot = [...document.querySelectorAll('[role="tab"]')].find((b) => b.getAttribute("aria-label") === "Filtro") as HTMLButtonElement;
    act(() => dot.click());
    expect(sheet("Volumen")).toBeNull();
    expect(sheet("Filtro")).not.toBeNull();
  });

  it("«Personalizar» dibuja el volumen con puntos sobre la onda", () => {
    const onSave = open(null);
    act(() => button("Volumen").click());
    act(() => button("Personalizar").click());
    // La hoja se recoge y quedan cinco puntos por canción en el escenario.
    expect(sheet("Volumen")).toBeNull();
    expect(document.querySelectorAll('[role="group"] [data-keyframe]').length).toBe(10);
    act(() => button("Listo").click());
    act(() => button("Guardar").click());
    const saved = onSave.mock.calls[0]![0] as TransitionProgram;
    expect(saved.volume).toBe("custom");
    expect(saved.lanes?.volA).toHaveLength(5);
    expect(saved.lanes?.volB?.[4]).toEqual([1, 1]);
  });

  it("bucles, duración, beatmatching y velocidad se guardan", () => {
    const onSave = open(null);
    act(() => button("Bucles").click());
    act(() => option("Bucles", "Bucle de 4 pulsos").click());
    act(() => button("Cerrar").click());
    const sixteen = [...document.querySelectorAll('[role="radio"]')].find((b) => b.textContent === "16") as HTMLButtonElement;
    act(() => sixteen.click());
    act(() => button("Beatmatching").click());
    act(() => button("Velocidad").click());
    act(() => button("Más rápida").click());
    act(() => button("Más rápida").click());
    act(() => button("Cerrar").click());
    act(() => button("Guardar").click());
    const saved = onSave.mock.calls[0]![0] as TransitionProgram;
    expect(saved).toMatchObject({ loopBeats: 4, bars: 16, tempoMatch: false, speedPct: 2 });
  });

  it("«Restablecer» del menú vuelve a Auto", () => {
    const onSave = open(presetProgram("echo"));
    act(() => button("Más opciones").click());
    act(() => button("Restablecer").click());
    act(() => button("Guardar").click());
    expect((onSave.mock.calls[0]![0] as TransitionProgram).preset).toBe("auto");
  });
});

describe("velocidad de la canción entera", () => {
  it("la hoja guarda el porcentaje elegido", () => {
    const onSave = vi.fn();
    act(() => root.render(<SongSpeedSheet track={track("a", "Uno")} bpm={120} initialPct={0} onCancel={vi.fn()} onSave={onSave} />));
    act(() => button("Más rápida").click());
    act(() => button("Más rápida").click());
    expect(document.body.textContent).toContain("122");
    act(() => button("Guardar").click());
    expect(onSave).toHaveBeenCalledWith(2);
  });

  it("se guarda por playlist y se recorta a ±30 %", () => {
    localStorage.clear();
    setSongSpeed("pl", track("a"), 45);
    expect(songSpeedFor(readMixConfig(), "pl", track("a"))).toBe(30);
    setSongSpeed("pl", track("a"), 0);
    expect(readMixConfig().playlists.pl?.speeds?.a).toBeUndefined();
  });

  it("con beatmatching B iguala el tempo que suena de A; sin él va a su velocidad", () => {
    const auto = presetProgram("auto");
    expect(speedWithSongs(auto, 120, 126, 1.05, 1)).toBeCloseTo(1, 9);
    expect(speedWithSongs({ ...auto, tempoMatch: false, speedPct: 10 }, 120, 126, 1.05, 0.9)).toBeCloseTo(0.99, 9);
  });
});

describe("capas dibujadas", () => {
  it("empiezan con la curva que sonaba y suenan igual", () => {
    const program = presetProgram("auto");
    const { a, b } = keyframesFromProgram(program, "eq");
    const custom = { ...program, ...customLanePatch(program, "eq", a, b) };
    expect(custom.eq).toBe("custom");
    for (const p of [0, 0.25, 0.75, 1]) {
      expect(transitionLanes(custom, p).lowA).toBeCloseTo(transitionLanes(program, p).lowA, 3);
    }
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
