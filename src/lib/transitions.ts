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

export type VolumeMode = "smooth" | "crossfade" | "overlap" | "cut" | "gap";
export type EqMode = "none" | "bassSwap" | "quickBassCut" | "threeBand";
export type FxMode = "none" | "lowpassOut" | "highpassIn" | "filterSwap" | "echoOut";
export type Bars = 2 | 4 | 8 | 16;
export type PresetId = "auto" | "fade" | "crescendo" | "blend" | "cut" | "echo" | "sweep";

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
}

export const VOLUME_OPTIONS: { id: VolumeMode; label: string; hint: string }[] = [
  { id: "smooth", label: "Fundido suave", hint: "Potencia constante: el volumen se percibe parejo todo el cruce." },
  { id: "crossfade", label: "Fundido cruzado", hint: "Lineal: A baja y B sube en línea recta." },
  { id: "overlap", label: "Superposición", hint: "Las dos suenan completas; A se va al final. Ideal con EQ." },
  { id: "cut", label: "Corte al centro", hint: "Cambio seco en el compás del medio." },
  { id: "gap", label: "Salida y entrada", hint: "A se apaga primero y luego entra B." },
];

export const EQ_OPTIONS: { id: EqMode; label: string; hint: string }[] = [
  { id: "none", label: "Ninguno", hint: "Sin cambios de ecualización." },
  { id: "bassSwap", label: "Intercambio de graves", hint: "Los graves pasan de A a B justo en el centro." },
  { id: "quickBassCut", label: "Corte rápido de graves", hint: "Un instante sin graves antes de que B caiga." },
  { id: "threeBand", label: "Fundido de 3 bandas", hint: "Medios y agudos se mezclan; los graves se ceden en el medio." },
];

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
  { id: "crescendo", label: "Crescendo", program: { bars: 16, volume: "overlap", eq: "threeBand", fx: "highpassIn", tempoMatch: true } },
  { id: "blend", label: "Mezcla", program: { bars: 8, volume: "overlap", eq: "threeBand", fx: "none", tempoMatch: true } },
  { id: "sweep", label: "Barrido", program: { bars: 8, volume: "smooth", eq: "bassSwap", fx: "filterSwap", tempoMatch: true } },
  { id: "echo", label: "Eco", program: { bars: 4, volume: "smooth", eq: "none", fx: "echoOut", tempoMatch: true } },
  { id: "cut", label: "Corte", program: { bars: 2, volume: "cut", eq: "quickBassCut", fx: "none", tempoMatch: true } },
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
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (p: number, from: number, to: number) => clamp01((p - from) / (to - from));
const smooth = (p: number, from: number, to: number) => { const x = ramp(p, from, to); return x * x * (3 - 2 * x); };
export const sweepDown = (p: number) => 20_000 * Math.pow(250 / 20_000, smooth(p, 0, 0.95));
export const sweepUp = (p: number) => 3_000 * Math.pow(20 / 3_000, smooth(p, 0.05, 1));

/** Réplica de TransitionProgram.at (Java). */
export function transitionLanes(program: Pick<TransitionProgram, "volume" | "eq" | "fx">, progress: number): Lanes {
  const p = clamp01(progress);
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
    default: break;
  }
  let lowpassA = 0, highpassB = 0, echoSendA = 0, dryA = 1;
  const highpassA = 0, lowpassB = 0;
  switch (program.fx) {
    case "lowpassOut": lowpassA = sweepDown(p); break;
    case "highpassIn": highpassB = sweepUp(p); break;
    case "filterSwap": lowpassA = sweepDown(p); highpassB = sweepUp(p); break;
    case "echoOut":
      echoSendA = smooth(p, 0.15, 0.55) * (1 - smooth(p, 0.7, 0.85));
      dryA = 1 - smooth(p, 0.4, 0.75);
      if (program.volume === "smooth" || program.volume === "crossfade") gainA = 1 - smooth(p, 0.9, 1);
      break;
    default: break;
  }
  return { gainA, gainB, lowA, midA, highA, lowB, midB, highB, lowpassA, highpassB, highpassA, lowpassB, echoSendA, dryA };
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

export interface PlaylistMix { enabled: boolean; transitions: Record<string, TransitionProgram> }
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

export function transitionFor(config: MixConfig, playlistId: string, from: Pick<Track, "key">, to: Pick<Track, "key">): TransitionProgram | null {
  return config.playlists[playlistId]?.transitions?.[pairKey(from, to)] ?? null;
}
