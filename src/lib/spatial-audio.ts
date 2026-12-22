"use client";

/**
 * Efecto espacial estéreo del motor nativo Media3. No es HRTF ni seguimiento de
 * cabeza: el servicio aplica paneo, microretardo y señales de sala a PCM estéreo.
 */

import { useSyncExternalStore } from "react";
import { isAndroid, Onda } from "@/lib/native";

export interface Spatial8DState {
  enabled: boolean;
  /** 0..1 mezcla seco/efecto. */
  depth: number;
  /** Segundos por vuelta completa del paneo (2..30). */
  cycleSeconds: number;
  /** 0..1: reflexiones tempranas de la habitación. */
  roominess: number;
  /** Crossfeed y habitación realista; se puede combinar con el reverb principal. */
  realism: boolean;
  /** Estilo aplicado o ajustes personalizados. */
  style: Spatial8DStyleId | "custom";
  /** Recorrido: órbita alrededor de la cabeza o péndulo de oído a oído. */
  path: Spatial8DPath;
}

export type Spatial8DPath = "orbit" | "pendulum";
export const SPATIAL_8D_PATHS: { id: Spatial8DPath; label: string; description: string; native: number }[] = [
  { id: "orbit", label: "Alrededor", description: "Gira alrededor de tu cabeza, también por detrás", native: 0 },
  { id: "pendulum", label: "Péndulo", description: "Va de un oído al otro, siempre por delante", native: 1 },
];

export const SPATIAL_MIN_CYCLE = 2;
export const SPATIAL_MAX_CYCLE = 30;

export const SPATIAL_8D_STYLES = [
  { id: "gentle", label: "Suave", depth: 0.58, cycleSeconds: 12, roominess: 0.28 },
  { id: "orbit", label: "Órbita", depth: 0.8, cycleSeconds: 8, roominess: 0.4 },
  { id: "wide", label: "Amplio", depth: 0.92, cycleSeconds: 6, roominess: 0.55 },
  { id: "hypnotic", label: "Hipnótico", depth: 0.7, cycleSeconds: 20, roominess: 0.5 },
  { id: "fast", label: "Vertiginoso", depth: 0.85, cycleSeconds: 3, roominess: 0.3 },
] as const;
export type Spatial8DStyleId = (typeof SPATIAL_8D_STYLES)[number]["id"];

const LS_KEY = "onda.8d";
const DEFAULT_STATE: Spatial8DState = {
  enabled: false,
  depth: 0.8,
  cycleSeconds: 8,
  roominess: 0.4,
  realism: false,
  style: "orbit",
  path: "orbit",
};
let state: Spatial8DState = { ...DEFAULT_STATE };
let hydrated = false;

const clampDepth = (value: number) => Math.max(0, Math.min(1, Number.isFinite(value) ? value : DEFAULT_STATE.depth));
const clampCycle = (value: number) => Math.max(SPATIAL_MIN_CYCLE, Math.min(SPATIAL_MAX_CYCLE,
  Number.isFinite(value) ? value : DEFAULT_STATE.cycleSeconds));

function validStyle(value: unknown): value is Spatial8DStyleId {
  return SPATIAL_8D_STYLES.some((style) => style.id === value);
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<Spatial8DState>;
    const hadBrokenDefaults = saved.depth === 0.38 && saved.cycleSeconds === 18 && saved.roominess === 0.12;
    const style = validStyle(saved.style) ? saved.style : hadBrokenDefaults ? "orbit" : "custom";
    // Refresh saved presets from their current profile values. Migrate the
    // former shallow 18-second defaults so existing installs feel 8D again.
    const preset = style === "custom" ? undefined : SPATIAL_8D_STYLES.find((item) => item.id === style);
    const depth = clampDepth(preset?.depth ?? (typeof saved.depth === "number" ? saved.depth : DEFAULT_STATE.depth));
    const cycleSeconds = clampCycle(preset?.cycleSeconds ?? (typeof saved.cycleSeconds === "number" ? saved.cycleSeconds : DEFAULT_STATE.cycleSeconds));
    const roominess = clampDepth(preset?.roominess ?? (typeof saved.roominess === "number" ? saved.roominess : DEFAULT_STATE.roominess));
    state = {
      enabled: saved.enabled === true,
      depth,
      cycleSeconds,
      roominess,
      realism: saved.realism === true,
      style,
      path: saved.path === "pendulum" ? "pendulum" : "orbit",
    };
  } catch {
    /* valores por defecto */
  }
}

function notify() { listeners.forEach((listener) => listener()); }
const listeners = new Set<() => void>();
function getSnapshot() { hydrate(); return state; }
function subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); }

/** Reenvía el ajuste actual al servicio nativo (arranque de la app). */
export function syncNativeSpatial8D(): Promise<void> {
  if (!isAndroid()) return Promise.resolve();
  hydrate();
  return Onda.setSpatial8D({
    enabled: state.enabled,
    depth: state.depth,
    cycleSeconds: state.cycleSeconds,
    roominess: state.roominess,
    realism: state.realism,
    mode: SPATIAL_8D_PATHS.find((item) => item.id === state.path)?.native ?? 0,
  }).then(() => undefined).catch(() => undefined);
}

function persist() {
  void syncNativeSpatial8D();
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* almacenamiento opcional */ }
}

function commit(next: Spatial8DState) {
  state = next;
  persist();
  notify();
}

export function setSpatial8DEnabled(enabled: boolean): void {
  hydrate();
  if (state.enabled === enabled) return;
  commit({ ...state, enabled });
}

export function setSpatial8DDepth(depth: number): void {
  hydrate();
  const safe = clampDepth(depth);
  if (state.depth === safe) return;
  commit({ ...state, depth: safe, style: "custom" });
}

export function setSpatial8DCycle(cycleSeconds: number): void {
  hydrate();
  const safe = clampCycle(cycleSeconds);
  if (state.cycleSeconds === safe) return;
  commit({ ...state, cycleSeconds: safe, style: "custom" });
}

export function setSpatial8DRealism(realism: boolean): void {
  hydrate();
  if (state.realism === realism) return;
  commit({ ...state, realism });
}

export function setSpatial8DRoominess(roominess: number): void {
  hydrate();
  const safe = clampDepth(roominess);
  if (state.roominess === safe) return;
  commit({ ...state, roominess: safe, style: "custom" });
}

export function setSpatial8DPath(path: Spatial8DPath): void {
  hydrate();
  if (state.path === path || !SPATIAL_8D_PATHS.some((item) => item.id === path)) return;
  commit({ ...state, path });
}

export function applySpatial8DStyle(styleId: Spatial8DStyleId): void {
  hydrate();
  const style = SPATIAL_8D_STYLES.find((item) => item.id === styleId);
  if (!style) return;
  commit({
    ...state,
    enabled: true,
    depth: style.depth,
    cycleSeconds: style.cycleSeconds,
    roominess: style.roominess,
    style: style.id,
  });
}

/** Estado actual para tests/sync puntuales; la UI usa useSpatial8D. */
export function getSpatial8DState(): Spatial8DState {
  return getSnapshot();
}

export function useSpatial8D() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...snap,
    setEnabled: setSpatial8DEnabled,
    setDepth: setSpatial8DDepth,
    setCycle: setSpatial8DCycle,
    setRoominess: setSpatial8DRoominess,
    setRealism: setSpatial8DRealism,
    applyStyle: applySpatial8DStyle,
    setPath: setSpatial8DPath,
  };
}
