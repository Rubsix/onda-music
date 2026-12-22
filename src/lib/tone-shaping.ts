"use client";

/**
 * «Carácter del sonido»: graves, claridad de voces, amplitud estéreo, balance
 * y volumen parejo. En Android lo aplica el motor nativo
 * (ToneShapingAudioProcessor); en la web, nodos WebAudio del ecualizador.
 */
import { useSyncExternalStore } from "react";
import { isAndroid, Onda } from "@/lib/native";

export interface ToneShaping {
  /** Refuerzo de graves, 0..10 dB. */
  bassDb: number;
  /** Claridad de voces, 0..6 dB. */
  presenceDb: number;
  /** Amplitud estéreo: 0 mono, 1 original, 2 extra ancho. */
  width: number;
  /** Balance: −1 izquierda, 0 centro, 1 derecha. */
  balance: number;
  /** Volumen parejo (compresor). */
  leveler: boolean;
  /** Brillo (agudos a 8 kHz), 0..6 dB. */
  trebleDb: number;
  /** Quitar voz (karaoke): 0 nada, 1 el máximo. Baja el centro de la mezcla por encima de 150 Hz. */
  vocalCut: number;
}

export const TONE_LIMITS = { bassDb: 10, presenceDb: 6, width: 2, trebleDb: 6 } as const;
export const NEUTRAL_TONE: ToneShaping = { bassDb: 0, presenceDb: 0, width: 1, balance: 0, leveler: false, trebleDb: 0, vocalCut: 0 };

const tone = (patch: Partial<ToneShaping>): ToneShaping => ({ ...NEUTRAL_TONE, ...patch });

export const TONE_PRESETS: { id: string; label: string; tone: ToneShaping }[] = [
  { id: "neutral", label: "Original", tone: NEUTRAL_TONE },
  { id: "bass", label: "Más graves", tone: tone({ bassDb: 6 }) },
  { id: "voices", label: "Voces claras", tone: tone({ presenceDb: 4 }) },
  { id: "bright", label: "Brillante", tone: tone({ presenceDb: 1, trebleDb: 4 }) },
  { id: "night", label: "Noche (volumen parejo)", tone: tone({ bassDb: 2, presenceDb: 2, leveler: true }) },
  { id: "wide", label: "Escenario amplio", tone: tone({ bassDb: 2, presenceDb: 1, width: 1.5 }) },
  { id: "karaoke", label: "Karaoke", tone: tone({ vocalCut: 0.85, bassDb: 1 }) },
  { id: "mono", label: "Mono (un audífono)", tone: tone({ width: 0 }) },
];

const KEY = "onda.tone-shaping.v1";

const round = (value: number, step: number) => Math.round(value / step) * step;
function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeTone(value: Partial<ToneShaping> | null | undefined): ToneShaping {
  return {
    bassDb: round(clampNum(value?.bassDb, 0, TONE_LIMITS.bassDb, 0), 0.5),
    presenceDb: round(clampNum(value?.presenceDb, 0, TONE_LIMITS.presenceDb, 0), 0.5),
    width: round(clampNum(value?.width, 0, TONE_LIMITS.width, 1), 0.05),
    balance: round(clampNum(value?.balance, -1, 1, 0), 0.05),
    leveler: value?.leveler === true,
    trebleDb: round(clampNum(value?.trebleDb, 0, TONE_LIMITS.trebleDb, 0), 0.5),
    vocalCut: round(clampNum(value?.vocalCut, 0, 1, 0), 0.05),
  };
}

export function isNeutralTone(tone: ToneShaping): boolean {
  return tone.bassDb === 0 && tone.presenceDb === 0 && tone.width === 1 && tone.balance === 0 && !tone.leveler
    && tone.trebleDb === 0 && tone.vocalCut === 0;
}

export function tonePresetOf(tone: ToneShaping): string | null {
  return TONE_PRESETS.find((preset) => JSON.stringify(normalizeTone(preset.tone)) === JSON.stringify(tone))?.id ?? null;
}

/** Coeficientes de la matriz estéreo: L' = a·L + b·R, R' = b·L + a·R. */
export function widthMatrix(width: number): { direct: number; cross: number } {
  return { direct: (1 + width) / 2, cross: (1 - width) / 2 };
}

let state: ToneShaping = NEUTRAL_TONE;
let hydrated = false;
const listeners = new Set<() => void>();

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = normalizeTone(JSON.parse(raw) as Partial<ToneShaping>);
  } catch {
    state = NEUTRAL_TONE;
  }
}

export function getToneShaping(): ToneShaping {
  hydrate();
  return state;
}

export function subscribeToneShaping(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function syncNativeToneShaping(): void {
  if (!isAndroid()) return;
  const tone = getToneShaping();
  void Promise.resolve().then(() => Onda.setToneShaping(tone)).catch(() => undefined);
}

export function setToneShaping(patch: Partial<ToneShaping>): void {
  state = normalizeTone({ ...getToneShaping(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sigue en memoria */ }
  listeners.forEach((listener) => listener());
  syncNativeToneShaping();
}

export function useToneShaping(): ToneShaping {
  return useSyncExternalStore(subscribeToneShaping, getToneShaping, () => NEUTRAL_TONE);
}

/** Solo para tests. */
export function resetToneShapingForTests(): void {
  state = NEUTRAL_TONE;
  hydrated = false;
}
