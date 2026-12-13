"use client";

/**
 * Utilidades del Mezclador DJ:
 * - pseudoWaveform: envolvente visual determinística por canción (las fuentes de audio no
 *   traen PCM accesible sin descifrar; es una representación, no la onda real).
 * - mixCurve / MIX_CURVES: mismas curvas de fundido que el motor nativo (MixCurves.java).
 * - clampTransition + ayudas del arrastre directo sobre la onda (secondsAt / waveDragModeAt).
 */

export function pseudoWaveform(seedKey: string, buckets = 140): number[] {
  /* Hash de FNV para semilla estable por canción. */
  let seed = 2166136261 >>> 0;
  for (let i = 0; i < seedKey.length; i++) {
    seed ^= seedKey.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  let x = seed || 1;
  const next = () => {
    /* xorshift32 */
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967295;
  };
  const raw = Array.from({ length: buckets }, next);
  /* Suavizado pasabajas: la forma se parece a una envolvente musical, no a ruido. */
  const smooth: number[] = new Array(buckets).fill(0);
  for (let i = 0; i < buckets; i++) {
    const a = raw[Math.max(0, i - 2)] ?? 0.5;
    const b = raw[Math.max(0, i - 1)] ?? 0.5;
    const c = raw[i] ?? 0.5;
    const d = raw[Math.min(buckets - 1, i + 1)] ?? 0.5;
    const e = raw[Math.min(buckets - 1, i + 2)] ?? 0.5;
    smooth[i] = (a + b * 2 + c * 3 + d * 2 + e) / 9;
  }
  return smooth.map((v) => 0.18 + v * 0.82);
}

export type MixCurveKind = 0 | 1 | 2 | 3;

export const MIX_CURVES: { kind: MixCurveKind; label: string }[] = [
  { kind: 0, label: "Lineal" },
  { kind: 1, label: "Suave" },
  { kind: 2, label: "En S" },
  { kind: 3, label: "Potencia" },
];

/** Réplica exacta de MixCurves.java: factor 0→1 de la rampa ascendente. */
export function mixCurveValue(kind: MixCurveKind | number, p: number): number {
  const x = Math.max(0, Math.min(1, p));
  if (kind === 1) return x * x;
  if (kind === 2) return x * x * (3 - 2 * x);
  if (kind === 3) return Math.sin(x * Math.PI / 2);
  return x;
}

/** Réplica de MixCurves.evalDown: rampa descendente pareada (cosenoidal en la 3). */
export function mixCurveDownValue(kind: MixCurveKind | number, p: number): number {
  const x = Math.max(0, Math.min(1, p));
  if (kind === 3) return Math.cos(x * Math.PI / 2);
  return 1 - mixCurveValue(kind, x);
}

export const MIX_BARS = [2, 4, 8, 16, 32] as const;

/** Rango válido de la duración de la transición (segundos; se arrastra sobre la onda). */
export const MIN_TRANSITION_SEC = 0.8;
export const MAX_TRANSITION_SEC = 45;

export const clampTransition = (v: number) =>
  Math.max(MIN_TRANSITION_SEC, Math.min(MAX_TRANSITION_SEC, Number.isFinite(v) ? v : 8));

/* ----------------------- editor directo sobre la onda ---------------------- */

/** Tiempo representado por el píxel px en una fila de ancho widthPx que cubre spanSec segundos. */
export function secondsAt(px: number, widthPx: number, spanSec: number, originSec: number): number {
  if (widthPx <= 0) return originSec;
  return originSec + (Math.max(0, Math.min(widthPx, px)) / widthPx) * spanSec;
}

export type WaveDragMode = "start" | "end" | "move";

/**
 * Con qué se agarra la zona de transición al pulsar cerca de los bordes:
 * borde izquierdo (mueve el inicio), borde derecho (alarga/acorta) o el cuerpo (mueve todo).
 */
export function waveDragModeAt(px: number, startPx: number, endPx: number, grabPx = 22): WaveDragMode {
  if (Math.abs(px - endPx) <= grabPx) return "end";
  if (Math.abs(px - startPx) <= grabPx) return "start";
  return "move";
}

export const clampBpm = (v: number) => Math.max(40, Math.min(220, Math.round(Number.isFinite(v) ? v : 120)));

/** Velocidad de B para igualar el tempo de A (aceptando deriva máx ±15 %). */
export function alignSpeed(bpmA: number, bpmB: number): number {
  if (!bpmA || !bpmB) return 1;
  return Math.max(0.85, Math.min(1.15, bpmA / bpmB));
}

/* ------------------------------- presets DJ -------------------------------- */

/** Configuración completa de una transición (los mismos campos que pide el motor nativo). */
export interface MixSetup {
  /** Duración de la transición en SEGUNDOS: se arma arrastrando sobre la onda. */
  durationSec: number;
  curveOut: MixCurveKind;
  curveIn: MixCurveKind;
  /** 0..100: cuánto intercambian los agudos A↔B durante la transición. */
  eqSwap: number;
  /** Alinear tempo de B al de A. */
  align: boolean;
  /** 0 = intercambio de agudos clásico; 1 = barrido DJ pasa-altos↔pasa-bajos. */
  filterMode?: 0 | 1;
}

export interface MixPreset extends MixSetup {
  id: string;
  label: string;
  description: string;
}

/** Presets al estilo del Mix de Spotify (Fade / Rise / Blend) + Auto recomendado. */
export const MIX_PRESETS: MixPreset[] = [
  {
    id: "auto", label: "Auto", align: true, durationSec: 8, curveOut: 3, curveIn: 3, eqSwap: 60,
    description: "El clásico que suena bien casi siempre: 8 s de fundido suave, filtro a la mitad y tempos alineados.",
  },
  {
    id: "fade", label: "Fundido", align: false, durationSec: 10, curveOut: 0, curveIn: 0, eqSwap: 0,
    description: "Recto y limpio: 10 s con A bajando y B subiendo en línea, sin tocar el brillo.",
  },
  {
    id: "rise", label: "Subida", align: true, durationSec: 20, curveOut: 2, curveIn: 1, eqSwap: 85,
    description: "Lenta y con tensión: 20 s, B se abre mientras los agudos de A se cierran al final.",
  },
  {
    id: "blend", label: "Pegada", align: true, durationSec: 5, curveOut: 1, curveIn: 2, eqSwap: 30,
    description: "Corta y pegadiza: 5 s con entrada en S y poco filtro.",
  },
  {
    id: "club", label: "Club", align: true, durationSec: 10, curveOut: 3, curveIn: 3, eqSwap: 100, filterMode: 1,
    description: "De discoteca: 10 s a potencia constante con barrido DJ — A pierde graves y agudos mientras B entra aéreo y se abre entero.",
  },
  {
    id: "cortina", label: "Cortina", align: false, durationSec: 4, curveOut: 2, curveIn: 3, eqSwap: 55, filterMode: 1,
    description: "Rápida y elegante: 4 s, A baja en S dejando el cuerpo atrás y B aparece fluida con aire.",
  },
];

export function presetById(id: string): MixPreset {
  return MIX_PRESETS.find((p) => p.id === id) ?? MIX_PRESETS[0]!;
}

/* ----------------------------- memoria de BPM ------------------------------- */

const BPM_LS_KEY = "onda.mixer.bpm";

function bpmMap(): Record<string, number> {
  try {
    const raw = typeof window !== "undefined" ? localStorage.getItem(BPM_LS_KEY) : null;
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Object.fromEntries(
      Object.entries(parsed).filter(([, v]) => typeof v === "number" && Number.isFinite(v)) as [string, number][],
    );
  } catch {
    return {};
  }
}

/** BPM recordado por canción (el usuario lo ajusta una vez y queda). */
export function trackBpm(track: { key?: string } | null): number | null {
  if (!track?.key || typeof window === "undefined") return null;
  const v = bpmMap()[track.key];
  return typeof v === "number" ? v : null;
}

export function rememberTrackBpm(track: { key?: string } | null, bpm: number): void {
  if (!track?.key || typeof window === "undefined") return;
  try {
    const map = bpmMap();
    map[track.key] = clampBpm(bpm);
    localStorage.setItem(BPM_LS_KEY, JSON.stringify(map));
  } catch {
    /* noop */
  }
}
