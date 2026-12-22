"use client";

/** Efectos creativos en tiempo real del procesador PCM nativo de Android. */

import { useSyncExternalStore } from "react";
import { isAndroid, Onda } from "@/lib/native";

export type CreativeFxId = "off" | "submarine" | "radio" | "vinyl" | "lofi" | "echo" | "chorus" | "tremolo";

export interface CreativeFxType {
  id: CreativeFxId;
  label: string;
  description: string;
  nativeType: number;
}

export const CREATIVE_FX_TYPES: CreativeFxType[] = [
  { id: "off", label: "Apagado", description: "Sin efecto creativo", nativeType: 0 },
  { id: "submarine", label: "Submarine", description: "Agudos amortiguados y una ondulación suave", nativeType: 1 },
  { id: "radio", label: "Radio", description: "Banda media estrecha, como una radio", nativeType: 2 },
  { id: "vinyl", label: "Vinilo", description: "Calidez, saturación suave y fluctuación sutil", nativeType: 3 },
  { id: "lofi", label: "Lo-fi", description: "Menos resolución y agudos recortados, como un sampler viejo", nativeType: 4 },
  { id: "echo", label: "Eco", description: "Repeticiones que rebotan de un oído al otro", nativeType: 5 },
  { id: "chorus", label: "Coro", description: "Copias levemente desafinadas que engordan y abren el sonido", nativeType: 6 },
  { id: "tremolo", label: "Trémolo", description: "El volumen late cinco veces por segundo", nativeType: 7 },
];

export interface CreativeFxState {
  type: CreativeFxId;
  amount: number;
}

const LS_KEY = "onda.creative-fx.v1";
const DEFAULT_STATE: CreativeFxState = { type: "off", amount: 0.75 };
let state: CreativeFxState = { ...DEFAULT_STATE };
let hydrated = false;

const clamp = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : DEFAULT_STATE.amount));

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { type?: unknown; amount?: unknown };
    const type = CREATIVE_FX_TYPES.some((item) => item.id === parsed.type)
      ? parsed.type as CreativeFxId
      : DEFAULT_STATE.type;
    state = {
      type,
      amount: clamp(typeof parsed.amount === "number" ? parsed.amount : DEFAULT_STATE.amount),
    };
  } catch {
    state = { ...DEFAULT_STATE };
  }
}

export function syncNativeCreativeFx(): Promise<void> {
  hydrate();
  if (!isAndroid()) return Promise.resolve();
  const selected = CREATIVE_FX_TYPES.find((item) => item.id === state.type) ?? CREATIVE_FX_TYPES[0];
  return Onda.setCreativeFx({ type: selected.nativeType, amount: state.amount })
    .then(() => undefined)
    .catch(() => undefined);
}

function persist() {
  void syncNativeCreativeFx();
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch {
    /* almacenamiento opcional */
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();
function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function getSnapshot(): CreativeFxState {
  hydrate();
  return state;
}
function notify() {
  for (const listener of listeners) listener();
}

export function setCreativeFxType(type: CreativeFxId) {
  hydrate();
  if (!CREATIVE_FX_TYPES.some((item) => item.id === type) || state.type === type) return;
  state = { ...state, type };
  persist();
  notify();
}

export function setCreativeFxAmount(amount: number) {
  hydrate();
  const next = clamp(amount);
  if (state.amount === next) return;
  state = { ...state, amount: next };
  persist();
  notify();
}

export function useCreativeFx() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...snapshot,
    setType: setCreativeFxType,
    setAmount: setCreativeFxAmount,
  };
}
