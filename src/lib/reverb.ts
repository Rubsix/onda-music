"use client";

import { useSyncExternalStore } from "react";
import { isAndroid, Onda } from "@/lib/native";

export const REVERB_TYPES = [
  { id: "off", label: "Desactivado", value: 0 },
  { id: "room", label: "Sala", value: 1 },
  { id: "hall", label: "Hall", value: 2 },
  { id: "plate", label: "Plate", value: 3 },
  { id: "church", label: "Iglesia", value: 4 },
  { id: "studio", label: "Estudio", value: 5 },
  { id: "cave", label: "Cueva", value: 6 },
  { id: "space", label: "Espacio infinito", value: 7 },
] as const;
export type ReverbType = (typeof REVERB_TYPES)[number]["id"];

export const REVERB_PREDELAY_MAX_MS = 100;
export interface ReverbState {
  type: ReverbType;
  /** Nivel de la señal reverberada añadida a la señal seca. */
  amount: number;
  /** Realimentación de la cola, 0..1. */
  decay: number;
  /** Pausa entre la señal seca y el inicio de la cola, 0..100 ms. */
  preDelayMs: number;
  /** Brillo de la cola, 0..1. */
  brightness: number;
}

const KEY = "onda.reverb.v1";
const DEFAULT_STATE: ReverbState = {
  type: "off",
  amount: 0.45,
  decay: 0.5,
  preDelayMs: 0,
  brightness: 0.5,
};
let state: ReverbState = { ...DEFAULT_STATE };
let hydrated = false;
const listeners = new Set<() => void>();

const clamp01 = (value: number, fallback: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : fallback));

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null") as Partial<ReverbState> | null;
    if (!saved) return;
    state = {
      type: REVERB_TYPES.some((item) => item.id === saved.type) ? saved.type as ReverbType : DEFAULT_STATE.type,
      amount: clamp01(saved.amount ?? DEFAULT_STATE.amount, DEFAULT_STATE.amount),
      decay: clamp01(saved.decay ?? DEFAULT_STATE.decay, DEFAULT_STATE.decay),
      preDelayMs: Math.max(0, Math.min(REVERB_PREDELAY_MAX_MS,
        typeof saved.preDelayMs === "number" && Number.isFinite(saved.preDelayMs) ? saved.preDelayMs : DEFAULT_STATE.preDelayMs)),
      brightness: clamp01(saved.brightness ?? DEFAULT_STATE.brightness, DEFAULT_STATE.brightness),
    };
  } catch { /* usa valores iniciales */ }
}

function notify() { listeners.forEach((listener) => listener()); }
function getSnapshot() { hydrate(); return state; }
function subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }

export function getReverbState(): ReverbState {
  return getSnapshot();
}

export function syncNativeReverb(): Promise<void> {
  if (!isAndroid()) return Promise.resolve();
  hydrate();
  const selected = REVERB_TYPES.find((item) => item.id === state.type)?.value ?? 0;
  return Onda.setReverb({
    type: selected,
    amount: state.amount,
    decay: state.decay,
    preDelayMs: state.preDelayMs,
    brightness: state.brightness,
  }).then(() => undefined).catch(() => undefined);
}

function commit(next: ReverbState) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* el ajuste vive en memoria */ }
  void syncNativeReverb();
  notify();
}

export function setReverbType(type: ReverbType) {
  hydrate();
  if (!REVERB_TYPES.some((item) => item.id === type) || state.type === type) return;
  commit({ ...state, type });
}

export function setReverbAmount(amount: number) {
  hydrate();
  const safe = clamp01(amount, DEFAULT_STATE.amount);
  if (state.amount === safe) return;
  commit({ ...state, amount: safe });
}

export function setReverbDecay(decay: number) {
  hydrate();
  const safe = clamp01(decay, DEFAULT_STATE.decay);
  if (state.decay === safe) return;
  commit({ ...state, decay: safe });
}

export function setReverbPreDelay(preDelayMs: number) {
  hydrate();
  const safe = Math.max(0, Math.min(REVERB_PREDELAY_MAX_MS,
    Number.isFinite(preDelayMs) ? preDelayMs : DEFAULT_STATE.preDelayMs));
  if (state.preDelayMs === safe) return;
  commit({ ...state, preDelayMs: safe });
}

export function setReverbBrightness(brightness: number) {
  hydrate();
  const safe = clamp01(brightness, DEFAULT_STATE.brightness);
  if (state.brightness === safe) return;
  commit({ ...state, brightness: safe });
}

export function useReverb() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...snap,
    setType: setReverbType,
    setAmount: setReverbAmount,
    setDecay: setReverbDecay,
    setPreDelay: setReverbPreDelay,
    setBrightness: setReverbBrightness,
  };
}
