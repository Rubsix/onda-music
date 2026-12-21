"use client";

/**
 * Transiciones de Mix (al estilo del Mix de Spotify): cada par de canciones consecutivas
 * de una playlist con Mix activado tiene una transición con tres capas automatizadas
 * —volumen, EQ y efectos— cuya duración se mide en compases.
 *
 * transitionLanes es una réplica exacta de TransitionProgram.java: el editor dibuja las
 * mismas curvas que suenan en el motor nativo.
 */

import type { Track } from "@/lib/types";
import { announceMusicDataChanged } from "@/lib/music-data-events";

export type VolumeMode = "smooth" | "crossfade" | "overlap" | "cut" | "gap" | "cutInFadeOut" | "fadeInCutOut" | "cutFadeIn1Bar" | "cutOverlap1Bar" | "fadeInQuickOut" | "custom";
export type EqMode = "none" | "bassSwap" | "quickBassCut" | "threeBand" | "bassSwapStart" | "bassSwapEnd" | "longBassCut" | "bassFadeOut" | "custom";
/** Efectos. Los filtros antiguos (lowpassOut, highpassIn, filterSwap) siguen valiendo aquí por compatibilidad: hoy van en `filter`. */
export type FxMode = "none" | "lowpassOut" | "highpassIn" | "filterSwap" | "echoOut" | "echoOutHalf" | "echoCutHalf" | "echoCut34" | "reverbOut";
/** Filtro de la transición: «Out» actúa sobre la canción que sale (A) e «In» sobre la que entra (B). */
export type FilterMode =
  | "none" | "lowpassOut" | "lowpassIn" | "highpassOut" | "highpassIn"
  | "lowpassInLowpassOut" | "lowpassInHighpassOut" | "highpassInLowpassOut" | "highpassInHighpassOut" | "custom";
export type EffectMode = "none" | "echoOut" | "echoOutHalf" | "echoCutHalf" | "echoCut34" | "reverbOut";
/** Bucle de la canción que sale, en pulsos (0 = sin bucle). */
export type LoopBeats = 0 | 1 | 2 | 4 | 8 | 16;
/** Volumen a mano: 5 puntos (p = 0, ¼, ½, ¾, 1) por canción, de 0 a 1. */
export interface VolumeCurve { a: number[]; b: number[] }
/** Punto de una capa dibujada a mano: [progreso de la transición 0..1, valor 0..1]. */
export type Keyframe = [number, number];
/**
 * Capas dibujadas a mano sobre la onda («Personalizar»). Volumen y graves van de 0 a 1;
 * el filtro va de 0 (pasa-bajos cerrado, suena grave) a 1 (pasa-altos, suena delgado),
 * con 0,5 = sin filtro.
 */
export interface CustomLanes {
  volA?: Keyframe[]; volB?: Keyframe[];
  eqA?: Keyframe[]; eqB?: Keyframe[];
  filterA?: Keyframe[]; filterB?: Keyframe[];
}
export type LaneKey = keyof CustomLanes;
export type Bars = 2 | 4 | 8 | 16;
export type PresetId = "auto" | "fade" | "crescendo" | "blend" | "cut" | "echo" | "sweep"
  | "dissolve" | "boost" | "warmEcho" | "fusion" | "bassWave" | "gradual" | "none";

export interface TransitionProgram {
  preset: PresetId | "custom";
  bars: Bars;
  volume: VolumeMode;
  eq: EqMode;
  fx: FxMode;
  /** Punto de salida de A y de entrada de B (ms); null = automático por la rejilla de compases. */
  outMs: number | null;
  inMs: number | null;
  /** Ajuste fino de B en ms (±10 ms por toque). */
  nudgeMs: number;
  tempoMatch: boolean;
  /** Filtro (separado de los efectos). Si falta, se deduce de `fx` (programas antiguos). */
  filter?: FilterMode;
  /** Bucle de A al empezar la transición, en pulsos. */
  loopBeats?: LoopBeats;
  /** Puntos del volumen cuando `volume` es "custom". */
  curve?: VolumeCurve;
  /** Velocidad de B a mano (−30..+30 %), solo sin beatmatching (`tempoMatch` false). */
  speedPct?: number;
  /** Capas dibujadas a mano: se usan con volume/eq/filter = "custom". */
  lanes?: CustomLanes;
}

export const VOLUME_OPTIONS: { id: VolumeMode; label: string; hint: string }[] = [
  { id: "smooth", label: "Fundido suave", hint: "Potencia constante: el volumen se percibe parejo todo el cruce." },
  { id: "crossfade", label: "Fundido cruzado", hint: "Lineal: A baja y B sube en línea recta." },
  { id: "overlap", label: "Superposición", hint: "Las dos suenan completas; A se va al final. Ideal con EQ." },
  { id: "cut", label: "Corte al centro", hint: "Cambio seco en el compás del medio." },
  { id: "gap", label: "Salida y entrada", hint: "A se apaga primero y luego entra B." },
  { id: "cutInFadeOut", label: "Entra de golpe, sale con fundido", hint: "B entra entera desde el principio y A se apaga poco a poco." },
  { id: "fadeInCutOut", label: "Entra con fundido, sale de golpe", hint: "B sube poco a poco y A se corta al final." },
  { id: "cutFadeIn1Bar", label: "Corte con fade in de 1 compás", hint: "B sube en el último compás y A se corta al final." },
  { id: "cutOverlap1Bar", label: "Corte con superposición de 1 compás", hint: "Las dos suenan enteras el último compás y A se corta." },
  { id: "fadeInQuickOut", label: "Fade in, salida rápida", hint: "B sube poco a poco y A se va en el último compás." },
];

/** Opciones de volumen del editor nuevo: incluye «Personalizado» (puntos a mano). */
export const VOLUME_OPTIONS_V2: { id: VolumeMode; label: string; hint: string }[] = [
  { id: "custom", label: "Personalizado", hint: "Mueve los puntos para dibujar el volumen de cada canción." },
  ...VOLUME_OPTIONS,
];

export const EQ_OPTIONS: { id: EqMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin cambios de ecualización." },
  { id: "bassSwap", label: "Intercambio de graves", hint: "Los graves pasan de A a B justo en el centro." },
  { id: "quickBassCut", label: "Corte rápido de graves", hint: "Un instante sin graves antes de que B caiga." },
  { id: "threeBand", label: "Fundido de 3 bandas", hint: "Medios y agudos se mezclan; los graves se ceden en el medio." },
];

/** Opciones de EQ del editor nuevo. */
export const EQ_OPTIONS_V2: { id: EqMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin cambios de ecualización." },
  { id: "bassSwapStart", label: "Intercambio de graves al inicio", hint: "B toma los graves en cuanto empieza la transición." },
  { id: "bassSwap", label: "Intercambio de graves al centro", hint: "Los graves pasan de A a B justo en el centro." },
  { id: "bassSwapEnd", label: "Intercambio de graves al final", hint: "A conserva los graves hasta casi el final." },
  { id: "threeBand", label: "Fundido de 3 bandas", hint: "Medios y agudos se mezclan; los graves se ceden en el medio." },
  { id: "quickBassCut", label: "Corte rápido de graves", hint: "Un instante sin graves antes de que B caiga." },
  { id: "longBassCut", label: "Corte largo de graves", hint: "Un tramo largo sin graves en el centro: crea tensión antes de que entre B." },
  { id: "bassFadeOut", label: "Fundido de graves de salida", hint: "A pierde los graves poco a poco; B entra con los suyos." },
  { id: "custom", label: "Personalizado", hint: "Dibuja los graves de cada canción sobre la onda." },
];

export const FILTER_OPTIONS: { id: FilterMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin filtros." },
  { id: "lowpassOut", label: "Pasa-bajos de salida", hint: "A pierde los agudos hasta quedar sorda." },
  { id: "lowpassIn", label: "Pasa-bajos de entrada", hint: "B entra sorda y se va abriendo." },
  { id: "highpassOut", label: "Pasa-altos de salida", hint: "A pierde los graves hasta quedar delgada." },
  { id: "highpassIn", label: "Pasa-altos de entrada", hint: "B entra delgada y se llena de graves." },
  { id: "lowpassInLowpassOut", label: "Pasa-bajos de entrada y de salida", hint: "A se cierra mientras B se abre: las dos suenan más graves en el cruce." },
  { id: "lowpassInHighpassOut", label: "Pasa-bajos de entrada y pasa-altos de salida", hint: "A se adelgaza mientras B se abre." },
  { id: "highpassInLowpassOut", label: "Pasa-altos de entrada y pasa-bajos de salida", hint: "A se cierra mientras B se llena de graves." },
  { id: "highpassInHighpassOut", label: "Pasa-altos de entrada y de salida", hint: "Las dos suenan delgadas en el cruce." },
  { id: "custom", label: "Personalizado", hint: "Dibuja el filtro sobre la onda: abajo suena más grave, arriba más delgado." },
];

export const EFFECT_OPTIONS: { id: EffectMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin efectos." },
  { id: "echoOut", label: "Salida final con eco de ¾", hint: "A se despide con repeticiones cada ¾ de pulso." },
  { id: "echoOutHalf", label: "Salida final con eco de ½", hint: "A se despide con repeticiones cada medio pulso." },
  { id: "echoCut34", label: "Corte final con eco de ¾", hint: "A se corta en seco y quedan sus ecos cada ¾ de pulso." },
  { id: "echoCutHalf", label: "Corte final con eco de ½", hint: "A se corta en seco y quedan sus ecos cada medio pulso." },
  { id: "reverbOut", label: "Salida con reverberación", hint: "A se aleja en una sala grande mientras entra B." },
];

export const LOOP_OPTIONS: { id: LoopBeats; label: string }[] = [
  { id: 0, label: "Sin bucle" },
  { id: 1, label: "Bucle de 1 pulso" },
  { id: 2, label: "Bucle de 2 pulsos" },
  { id: 4, label: "Bucle de 4 pulsos" },
  { id: 8, label: "Bucle de 8 pulsos" },
  { id: 16, label: "Bucle de 16 pulsos" },
];

/** Filtro efectivo: el campo nuevo o, en programas antiguos, el que iba en `fx`. */
export function resolvedFilter(program: Pick<TransitionProgram, "fx" | "filter">): FilterMode {
  if (program.filter && FILTER_OPTIONS.some((option) => option.id === program.filter)) return program.filter;
  switch (program.fx) {
    case "lowpassOut": return "lowpassOut";
    case "highpassIn": return "highpassIn";
    case "filterSwap": return "highpassInLowpassOut";
    default: return "none";
  }
}

/** Efecto efectivo (los filtros antiguos de `fx` no cuentan como efecto). */
export function resolvedEffect(program: Pick<TransitionProgram, "fx">): EffectMode {
  return EFFECT_OPTIONS.some((option) => option.id === program.fx) ? program.fx as EffectMode : "none";
}

/** Valor de una capa dibujada en p (interpolación lineal; dos puntos en el mismo p hacen un corte). */
export function keyframeAt(points: readonly Keyframe[] | undefined, p: number, fallback: number): number {
  if (!points || points.length < 2) return fallback;
  const x = clamp01(p);
  let prev = points[0]!;
  if (!(Number.isFinite(prev[0]) && Number.isFinite(prev[1]))) return fallback;
  if (x <= prev[0]) return clamp01(prev[1]);
  for (let i = 1; i < points.length; i++) {
    const next = points[i]!;
    if (!(Number.isFinite(next[0]) && Number.isFinite(next[1]))) return fallback;
    if (x < next[0]) {
      const span = next[0] - prev[0];
      return clamp01(span <= 0 ? next[1] : prev[1] + (next[1] - prev[1]) * ((x - prev[0]) / span));
    }
    prev = next;
  }
  return clamp01(prev[1]);
}

/** Puntos válidos: de 2 a 24, ordenados por p, dentro de 0..1 (réplica de TransitionProgram.keyframes). */
export function cleanKeyframes(points: unknown): Keyframe[] | undefined {
  if (!Array.isArray(points) || points.length < 2 || points.length > 24) return undefined;
  const out: Keyframe[] = [];
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2) return undefined;
    const [p, v] = point as unknown[];
    if (typeof p !== "number" || typeof v !== "number" || !Number.isFinite(p) || !Number.isFinite(v)) return undefined;
    out.push([clamp01(p), clamp01(v)]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

/** Filtro dibujado (0..1, 0,5 = sin filtro) a cortes en Hz: [pasa-bajos, pasa-altos]. */
export function filterFromLevel(level: number): [number, number] {
  const v = clamp01(level);
  if (v < 0.48) return [20_000 * Math.pow(250 / 20_000, (0.5 - v) / 0.5), 0];
  if (v > 0.52) return [0, 20 * Math.pow(3_000 / 20, (v - 0.5) / 0.5)];
  return [0, 0];
}

/** Cortes en Hz a nivel dibujado (lo inverso de filterFromLevel), para pasar un filtro hecho a puntos. */
export function levelFromFilter(lowpassHz: number, highpassHz: number): number {
  if (lowpassHz > 0 && lowpassHz < 19_900) return clamp01(0.5 - 0.5 * Math.log(20_000 / lowpassHz) / Math.log(80));
  if (highpassHz > 20.5) return clamp01(0.5 + 0.5 * Math.log(highpassHz / 20) / Math.log(150));
  return 0.5;
}

export type LaneKind = "volume" | "eq" | "filter";

/**
 * Puntos para empezar a dibujar una capa a mano: la curva que suena ahora, muestreada.
 * Volumen y graves de 0 a 1; filtro de 0 (pasa-bajos) a 1 (pasa-altos), 0,5 = sin filtro.
 */
export function keyframesFromProgram(program: TransitionProgram, kind: LaneKind): { a: Keyframe[]; b: Keyframe[] } {
  const at = [0, 0.25, 0.5, 0.75, 1];
  const round = (v: number) => Math.round(clamp01(v) * 1000) / 1000;
  const a: Keyframe[] = [], b: Keyframe[] = [];
  for (const p of at) {
    const l = transitionLanes(program, p);
    if (kind === "volume") { a.push([p, round(l.gainA)]); b.push([p, round(l.gainB)]); }
    else if (kind === "eq") { a.push([p, round(l.lowA)]); b.push([p, round(l.lowB)]); }
    else { a.push([p, round(levelFromFilter(l.lowpassA, l.highpassA))]); b.push([p, round(levelFromFilter(l.lowpassB, l.highpassB))]); }
  }
  return { a, b };
}

/** Cambios del programa para que una capa suene con los puntos dibujados. */
export function customLanePatch(program: TransitionProgram, kind: LaneKind, a: Keyframe[], b: Keyframe[]): Partial<TransitionProgram> {
  const lanes: CustomLanes = { ...(program.lanes ?? {}) };
  if (kind === "volume") { lanes.volA = a; lanes.volB = b; return { volume: "custom", lanes }; }
  if (kind === "eq") { lanes.eqA = a; lanes.eqB = b; return { eq: "custom", lanes }; }
  lanes.filterA = a; lanes.filterB = b;
  return { filter: "custom", fx: resolvedEffect(program), lanes };
}

/** Puntos dibujados de una capa, si los hay. */
export function customKeyframes(program: TransitionProgram, kind: LaneKind): { a?: Keyframe[]; b?: Keyframe[] } {
  const lanes = program.lanes ?? {};
  if (kind === "volume") return { a: lanes.volA, b: lanes.volB };
  if (kind === "eq") return { a: lanes.eqA, b: lanes.eqB };
  return { a: lanes.filterA, b: lanes.filterB };
}

/** Curva por defecto al pasar a «Personalizado»: la del fundido suave. */
export function defaultCurve(): VolumeCurve {
  const points = [0, 0.25, 0.5, 0.75, 1];
  return {
    a: points.map((p) => Math.round(Math.cos(p * Math.PI / 2) * 100) / 100),
    b: points.map((p) => Math.round(Math.sin(p * Math.PI / 2) * 100) / 100),
  };
}

/** Punto de una curva de 5 puntos en p (interpolación lineal). */
export function curveAt(points: readonly number[] | undefined, p: number, fallback: number): number {
  if (!points || points.length !== 5 || points.some((v) => !Number.isFinite(v))) return fallback;
  const x = clamp01(p) * 4;
  const i = Math.min(3, Math.floor(x));
  const t = x - i;
  return clamp01(points[i]! + (points[i + 1]! - points[i]!) * t);
}

/** Velocidad de B: beatmatching automático o la velocidad a mano (réplica de TransitionProgram.speedFor). */
export function speedFor(program: Pick<TransitionProgram, "tempoMatch" | "speedPct">, bpmA: number, bpmB: number): number {
  if (program.tempoMatch) return tempoRatio(bpmA, bpmB);
  const pct = Math.max(-30, Math.min(30, Math.round(program.speedPct ?? 0)));
  return 1 + pct / 100;
}

/**
 * Velocidad de B con la de cada canción entera en el Mix (factores, 1 = original): el
 * beatmatching iguala el tempo que suena de A; sin él, B entra a su velocidad por la del editor.
 * Réplica de TransitionProgram.speedWithSongs (Java).
 */
export function speedWithSongs(program: Pick<TransitionProgram, "tempoMatch" | "speedPct">, bpmA: number, bpmB: number, songA: number, songB: number): number {
  if (program.tempoMatch) return tempoRatio(bpmA * songA, bpmB);
  return songB * speedFor(program, bpmA, bpmB);
}

/** −30..30 % a factor de velocidad (réplica de TransitionProgram.songSpeed). */
export function songSpeed(pct: number): number {
  if (!Number.isFinite(pct)) return 1;
  return 1 + Math.max(-30, Math.min(30, Math.round(pct))) / 100;
}

/** Duración de un bucle de `beats` pulsos a `bpm` (réplica de TransitionProgram.loopMs). */
export function loopMs(beats: number, bpm: number): number {
  if (!(beats > 0)) return 0;
  const safe = bpm >= 40 && bpm <= 240 ? bpm : 120;
  return Math.round(beats * 60_000 / safe);
}

export const FX_OPTIONS: { id: FxMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin filtros ni eco." },
  { id: "lowpassOut", label: "Filtro pasa-bajos de salida", hint: "A pierde los agudos hasta quedar sorda." },
  { id: "highpassIn", label: "Filtro pasa-altos de entrada", hint: "B entra delgada y se llena de graves." },
  { id: "filterSwap", label: "Filtro de paso doble", hint: "A se cierra mientras B se abre." },
  { id: "echoOut", label: "Eco de salida", hint: "A se despide con repeticiones al ritmo." },
];

export const BAR_OPTIONS: Bars[] = [2, 4, 8, 16];

export const TRANSITION_PRESETS: { id: PresetId; label: string; program: Omit<TransitionProgram, "outMs" | "inMs" | "nudgeMs" | "preset"> }[] = [
  { id: "auto", label: "Auto", program: { bars: 8, volume: "smooth", eq: "bassSwap", fx: "none", tempoMatch: true } },
  { id: "fade", label: "Fade", program: { bars: 8, volume: "crossfade", eq: "none", fx: "none", tempoMatch: true } },
  { id: "crescendo", label: "Crecer", program: { bars: 16, volume: "overlap", eq: "threeBand", fx: "highpassIn", tempoMatch: true } },
  { id: "blend", label: "Mezcla", program: { bars: 8, volume: "overlap", eq: "threeBand", fx: "none", tempoMatch: true } },
  { id: "sweep", label: "Barrido", program: { bars: 8, volume: "smooth", eq: "bassSwap", fx: "filterSwap", tempoMatch: true } },
  { id: "echo", label: "Eco", program: { bars: 4, volume: "smooth", eq: "none", fx: "echoOut", tempoMatch: true } },
  { id: "cut", label: "Corte", program: { bars: 2, volume: "cut", eq: "quickBassCut", fx: "none", tempoMatch: true } },
  { id: "dissolve", label: "Disolución", program: { bars: 16, volume: "smooth", eq: "threeBand", fx: "none", filter: "lowpassOut", tempoMatch: true } },
  { id: "boost", label: "Impulso", program: { bars: 4, volume: "cutOverlap1Bar", eq: "quickBassCut", fx: "none", filter: "highpassIn", tempoMatch: true } },
  { id: "warmEcho", label: "Eco cálido", program: { bars: 4, volume: "fadeInQuickOut", eq: "bassSwapStart", fx: "reverbOut", filter: "lowpassOut", tempoMatch: true } },
  { id: "fusion", label: "Fusión", program: { bars: 8, volume: "overlap", eq: "threeBand", fx: "none", filter: "lowpassInLowpassOut", tempoMatch: true } },
  { id: "bassWave", label: "Onda grave", program: { bars: 8, volume: "overlap", eq: "longBassCut", fx: "none", tempoMatch: true } },
  { id: "gradual", label: "Fundido gradual", program: { bars: 16, volume: "crossfade", eq: "bassFadeOut", fx: "none", tempoMatch: true } },
  { id: "none", label: "Sin transición", program: { bars: 2, volume: "cutOverlap1Bar", eq: "none", fx: "none", tempoMatch: false } },
];

export function presetProgram(id: PresetId, keep?: Pick<TransitionProgram, "outMs" | "inMs" | "nudgeMs">): TransitionProgram {
  const preset = TRANSITION_PRESETS.find((p) => p.id === id) ?? TRANSITION_PRESETS[0]!;
  return { preset: preset.id, ...preset.program, outMs: keep?.outMs ?? null, inMs: keep?.inMs ?? null, nudgeMs: keep?.nudgeMs ?? 0 };
}

export const autoProgram = () => presetProgram("auto");

/** Nombre corto para la píldora de la transición en la playlist. */
export function programLabel(program: TransitionProgram | null | undefined): string {
  if (!program) return "Auto";
  if (program.preset === "custom") return "Personalizada";
  return TRANSITION_PRESETS.find((p) => p.id === program.preset)?.label ?? "Personalizada";
}

/* ================================ Capas ================================ */

export interface Lanes {
  gainA: number; gainB: number;
  lowA: number; midA: number; highA: number; lowB: number; midB: number; highB: number;
  lowpassA: number; highpassB: number; highpassA: number; lowpassB: number;
  echoSendA: number; dryA: number;
  /** Retardo del eco en pulsos (¾ o ½) y envío a la reverberación de A. */
  echoBeats: number; reverbSendA: number;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (p: number, from: number, to: number) => clamp01((p - from) / (to - from));
const smooth = (p: number, from: number, to: number) => { const x = ramp(p, from, to); return x * x * (3 - 2 * x); };
export const sweepDown = (p: number) => 20_000 * Math.pow(250 / 20_000, smooth(p, 0, 0.95));
export const sweepUp = (p: number) => 3_000 * Math.pow(20 / 3_000, smooth(p, 0.05, 1));

/** Pasa-bajos que se abre: 250 Hz → 20 kHz (B entra sorda). */
export const sweepOpen = (p: number) => 20_000 * Math.pow(250 / 20_000, 1 - smooth(p, 0.05, 1));
/** Pasa-altos que sube: 20 Hz → 3 kHz (A se adelgaza). */
export const sweepThin = (p: number) => 20 * Math.pow(3_000 / 20, smooth(p, 0, 0.95));

/** Réplica de TransitionProgram.at (Java). */
export function transitionLanes(
  program: Pick<TransitionProgram, "volume" | "eq" | "fx"> & Partial<Pick<TransitionProgram, "filter" | "curve" | "lanes" | "bars">>,
  progress: number,
): Lanes {
  const p = clamp01(progress);
  const lanes = program.lanes;
  // Un compás dentro de la transición (los modos «de 1 compás»).
  const bar = 1 / (program.bars === 2 || program.bars === 4 || program.bars === 16 ? program.bars : 8);
  let gainA: number, gainB: number;
  switch (program.volume) {
    case "crossfade": gainA = 1 - p; gainB = p; break;
    case "overlap":
      gainA = p < 0.85 ? 1 : Math.cos(clamp01((p - 0.85) / 0.15) * Math.PI / 2);
      gainB = p > 0.15 ? 1 : Math.sin(clamp01(p / 0.15) * Math.PI / 2);
      break;
    case "cut": gainA = 1 - ramp(p, 0.49, 0.51); gainB = ramp(p, 0.49, 0.51); break;
    case "gap":
      gainA = Math.cos(clamp01(p / 0.5) * Math.PI / 2);
      gainB = Math.sin(clamp01((p - 0.5) / 0.5) * Math.PI / 2);
      break;
    case "cutInFadeOut": gainA = Math.cos(p * Math.PI / 2); gainB = ramp(p, 0, 0.02); break;
    case "fadeInCutOut": gainA = 1 - ramp(p, 0.97, 0.99); gainB = Math.sin(p * Math.PI / 2); break;
    case "cutFadeIn1Bar": gainA = 1 - ramp(p, 0.97, 0.99); gainB = smooth(p, 1 - bar, 0.97); break;
    case "cutOverlap1Bar": gainA = 1 - ramp(p, 0.97, 0.99); gainB = ramp(p, 1 - bar, 1 - bar + 0.02); break;
    case "fadeInQuickOut": gainA = 1 - smooth(p, 1 - bar, 1); gainB = Math.sin(p * Math.PI / 2); break;
    case "custom":
      gainA = keyframeAt(lanes?.volA, p, curveAt(program.curve?.a, p, Math.cos(p * Math.PI / 2)));
      gainB = keyframeAt(lanes?.volB, p, curveAt(program.curve?.b, p, Math.sin(p * Math.PI / 2)));
      break;
    default: gainA = Math.cos(p * Math.PI / 2); gainB = Math.sin(p * Math.PI / 2);
  }
  let lowA = 1, midA = 1, highA = 1, lowB = 1, midB = 1, highB = 1;
  switch (program.eq) {
    case "bassSwap": lowA = 1 - ramp(p, 0.47, 0.53); lowB = ramp(p, 0.47, 0.53); break;
    case "quickBassCut": lowA = 1 - ramp(p, 0.38, 0.42); lowB = ramp(p, 0.58, 0.62); break;
    case "threeBand":
      lowA = 1 - smooth(p, 0, 0.5); lowB = smooth(p, 0.5, 1);
      midA = highA = 1 - smooth(p, 0.1, 0.9);
      midB = highB = smooth(p, 0.1, 0.9);
      break;
    case "bassSwapStart": lowA = 1 - ramp(p, 0.1, 0.16); lowB = ramp(p, 0.1, 0.16); break;
    case "bassSwapEnd": lowA = 1 - ramp(p, 0.84, 0.9); lowB = ramp(p, 0.84, 0.9); break;
    case "longBassCut": lowA = 1 - ramp(p, 0.2, 0.3); lowB = ramp(p, 0.7, 0.8); break;
    case "bassFadeOut": lowA = 1 - smooth(p, 0, 1); break;
    case "custom":
      lowA = keyframeAt(lanes?.eqA, p, 1 - ramp(p, 0.47, 0.53));
      lowB = keyframeAt(lanes?.eqB, p, ramp(p, 0.47, 0.53));
      break;
    default: break;
  }
  let lowpassA = 0, highpassB = 0, highpassA = 0, lowpassB = 0, echoSendA = 0, dryA = 1, echoBeats = 0.75, reverbSendA = 0;
  const filter = resolvedFilter(program);
  if (filter === "custom") {
    [lowpassA, highpassA] = filterFromLevel(keyframeAt(lanes?.filterA, p, 0.5));
    [lowpassB, highpassB] = filterFromLevel(keyframeAt(lanes?.filterB, p, 0.5));
  }
  if (filter === "lowpassOut" || filter === "lowpassInLowpassOut" || filter === "highpassInLowpassOut") lowpassA = sweepDown(p);
  if (filter === "highpassOut" || filter === "lowpassInHighpassOut" || filter === "highpassInHighpassOut") highpassA = sweepThin(p);
  if (filter === "lowpassIn" || filter === "lowpassInLowpassOut" || filter === "lowpassInHighpassOut") lowpassB = sweepOpen(p);
  if (filter === "highpassIn" || filter === "highpassInLowpassOut" || filter === "highpassInHighpassOut") highpassB = sweepUp(p);
  const softVolume = program.volume === "smooth" || program.volume === "crossfade";
  switch (resolvedEffect(program)) {
    case "echoOut":
    case "echoOutHalf":
      // El eco crece y la señal seca de A se va: quedan las repeticiones sonando.
      echoSendA = smooth(p, 0.15, 0.55) * (1 - smooth(p, 0.7, 0.85));
      dryA = 1 - smooth(p, 0.4, 0.75);
      if (softVolume) gainA = 1 - smooth(p, 0.9, 1);
      echoBeats = program.fx === "echoOutHalf" ? 0.5 : 0.75;
      break;
    case "echoCut34":
    case "echoCutHalf":
      // A se corta en seco en el centro y solo quedan sus ecos.
      echoSendA = smooth(p, 0.3, 0.5) * (1 - smooth(p, 0.75, 0.9));
      dryA = 1 - ramp(p, 0.5, 0.52);
      if (softVolume) gainA = 1 - smooth(p, 0.9, 1);
      echoBeats = program.fx === "echoCutHalf" ? 0.5 : 0.75;
      break;
    case "reverbOut":
      reverbSendA = smooth(p, 0.1, 0.5);
      dryA = 1 - smooth(p, 0.45, 0.8);
      if (softVolume) gainA = 1 - smooth(p, 0.9, 1);
      break;
    default: break;
  }
  return { gainA, gainB, lowA, midA, highA, lowB, midB, highB, lowpassA, highpassB, highpassA, lowpassB, echoSendA, dryA, echoBeats, reverbSendA };
}

/** Réplica de TransitionProgram.durationMs. */
export function barsDurationMs(bars: number, bpm: number): number {
  const safe = bpm >= 40 && bpm <= 240 ? bpm : 120;
  return Math.round(bars * 4 * 60_000 / safe);
}

/** Réplica de TransitionProgram.tempoRatio: B se ajusta al tempo de A dentro de ±8 %. */
export function tempoRatio(bpmA: number, bpmB: number): number {
  if (!(bpmA > 0) || !(bpmB > 0)) return 1;
  let ratio = bpmA / bpmB;
  if (ratio > 1.6) ratio /= 2;
  else if (ratio < 0.625) ratio *= 2;
  return Math.abs(ratio - 1) <= 0.08 ? ratio : 1;
}

/* ============================== Análisis ============================== */

export interface TrackAnalysis {
  bpm: number;
  downbeatMs: number;
  key: string;
  camelot: string;
  windowStartMs: number;
  windowMs: number;
  durationMs: number;
  bucketMs: number;
  peaks: number[];
}

/** Réplica de OndaPlaybackService.autoOutPoint: último compás desde el que cabe la transición. */
export function autoOutPoint(analysis: Pick<TrackAnalysis, "downbeatMs"> | null, trackMs: number, transitionMs: number, bpm: number): number {
  const latest = trackMs - transitionMs - 250;
  if (!analysis || !(bpm > 0)) return Math.max(0, latest);
  const barMs = 4 * 60_000 / bpm;
  const bars = Math.floor((latest - analysis.downbeatMs) / barMs);
  return bars < 0 ? Math.max(0, latest) : analysis.downbeatMs + Math.round(bars * barMs);
}

/** Ajusta un tiempo al inicio de compás (o pulso) más cercano de la rejilla. */
export function snapToGrid(ms: number, downbeatMs: number, bpm: number, beatsPerStep = 4): number {
  if (!(bpm > 0)) return ms;
  const step = beatsPerStep * 60_000 / bpm;
  return downbeatMs + Math.round((ms - downbeatMs) / step) * step;
}

/** Compatibilidad armónica en la rueda de Camelot: misma, vecina (±1) o relativa (A↔B). */
export function camelotCompatible(a: string, b: string): boolean {
  const pa = /^(\d{1,2})([AB])$/.exec(a), pb = /^(\d{1,2})([AB])$/.exec(b);
  if (!pa || !pb) return false;
  const na = Number(pa[1]), nb = Number(pb[1]);
  if (pa[2] === pb[2]) { const d = Math.abs(na - nb); return d === 0 || d === 1 || d === 11; }
  return na === nb;
}

/* ===================== Configuración por playlist ===================== */

export interface PlaylistMix {
  enabled: boolean;
  transitions: Record<string, TransitionProgram>;
  /** Velocidad de cada canción entera en el Mix (clave de la canción → −30..30 %). */
  speeds?: Record<string, number>;
}
export interface MixConfig {
  playlists: Record<string, PlaylistMix>;
  /** Sesiones de DJ Livi: transiciones a tempo entre todas sus canciones (encendido por defecto). */
  dj?: { enabled: boolean };
}

const MIX_LS_KEY = "onda.mix.v1";

export const pairKey = (from: Pick<Track, "key">, to: Pick<Track, "key">) => `${from.key}>${to.key}`;

export function readMixConfig(): MixConfig {
  if (typeof window === "undefined") return { playlists: {} };
  try {
    const parsed = JSON.parse(localStorage.getItem(MIX_LS_KEY) ?? "{}") as Partial<MixConfig>;
    return {
      playlists: parsed.playlists && typeof parsed.playlists === "object" ? parsed.playlists : {},
      dj: { enabled: parsed.dj?.enabled !== false },
    };
  } catch {
    return { playlists: {} };
  }
}

type Listener = (config: MixConfig) => void;
const listeners = new Set<Listener>();
let pushNative: ((config: MixConfig) => void) | null = null;

/** El reproductor nativo registra cómo recibir la configuración (Onda.setMixConfig). */
export function registerMixConfigSink(sink: ((config: MixConfig) => void) | null): void {
  pushNative = sink;
  if (sink) sink(readMixConfig());
}

export function subscribeMixConfig(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function writeMixConfig(next: MixConfig, updatedAt = Date.now()): void {
  const config: MixConfig = { playlists: next.playlists, dj: { enabled: next.dj?.enabled !== false } };
  try { localStorage.setItem(MIX_LS_KEY, JSON.stringify({ ...config, updatedAt })); } catch { /* almacenamiento lleno */ }
  pushNative?.(config);
  for (const listener of listeners) listener(config);
  announceMusicDataChanged();
}

function mixUpdatedAt(): number {
  try {
    const parsed = JSON.parse(localStorage.getItem(MIX_LS_KEY) ?? "{}") as { updatedAt?: unknown };
    return typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : 0;
  } catch {
    return 0;
  }
}

export function getMixConfigSync(): { updatedAt: number; value: MixConfig } {
  const value = readMixConfig();
  return { updatedAt: typeof window === "undefined" ? 0 : mixUpdatedAt(), value: { playlists: value.playlists, dj: { enabled: isDjMixEnabled(value) } } };
}

/** Aplica la copia de la nube si es más reciente que la local (y la envía al motor nativo). */
export function applySyncedMixConfig(remote: { updatedAt: number; value: MixConfig }): boolean {
  if (typeof window === "undefined" || remote.updatedAt <= mixUpdatedAt()) return false;
  writeMixConfig(remote.value, remote.updatedAt);
  return true;
}

export function isDjMixEnabled(config: MixConfig = readMixConfig()): boolean {
  return config.dj?.enabled !== false;
}

export function setDjMixEnabled(enabled: boolean): void {
  writeMixConfig({ ...readMixConfig(), dj: { enabled } });
}

export function setPlaylistMixEnabled(playlistId: string, enabled: boolean): void {
  const config = readMixConfig();
  const current = config.playlists[playlistId] ?? { enabled: false, transitions: {} };
  config.playlists[playlistId] = { ...current, enabled };
  writeMixConfig(config);
}

export function saveTransition(playlistId: string, from: Pick<Track, "key">, to: Pick<Track, "key">, program: TransitionProgram | null): void {
  const config = readMixConfig();
  const current = config.playlists[playlistId] ?? { enabled: true, transitions: {} };
  const transitions = { ...current.transitions };
  // «Auto» sin posiciones manuales es el valor por defecto: no hace falta guardarlo.
  const isDefault = !program || (program.preset === "auto" && program.outMs === null && program.inMs === null && program.nudgeMs === 0);
  if (isDefault) delete transitions[pairKey(from, to)];
  else transitions[pairKey(from, to)] = program;
  config.playlists[playlistId] = { ...current, transitions };
  writeMixConfig(config);
}

/** Cambia la velocidad de una canción entera en el Mix de una playlist (0 la quita). */
export function setSongSpeed(playlistId: string, track: Pick<Track, "key">, pct: number): void {
  const config = readMixConfig();
  const current = config.playlists[playlistId] ?? { enabled: true, transitions: {} };
  const speeds = { ...(current.speeds ?? {}) };
  const value = Number.isFinite(pct) ? Math.max(-30, Math.min(30, Math.round(pct))) : 0;
  if (!value) delete speeds[track.key];
  else speeds[track.key] = value;
  config.playlists[playlistId] = { ...current, speeds };
  writeMixConfig(config);
}

export function songSpeedFor(config: MixConfig, playlistId: string, track: Pick<Track, "key">): number {
  const value = config.playlists[playlistId]?.speeds?.[track.key];
  return typeof value === "number" && Number.isFinite(value) ? Math.max(-30, Math.min(30, value)) : 0;
}

export function transitionFor(config: MixConfig, playlistId: string, from: Pick<Track, "key">, to: Pick<Track, "key">): TransitionProgram | null {
  return config.playlists[playlistId]?.transitions?.[pairKey(from, to)] ?? null;
}
