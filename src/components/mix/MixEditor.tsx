"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronUp, Loader2, MoreVertical, Play, Repeat, Square, X } from "lucide-react";
import { CamelotWheelSheet, MixSheet, OptionList, SpeedControl } from "@/components/mix/MixSheets";
import { CamelotBadge, clock, cutoffLevel, peakAt, splitFx, TrackRow, useTrackAnalysis } from "@/components/mix/shared";
import type { TransitionEditorProps } from "@/components/TransitionEditor";
import { usePlayerClock, usePlayerControls } from "@/hooks/player";
import { useDismiss } from "@/hooks/useDismiss";
import { getBackendUrl } from "@/lib/backend";
import { pseudoWaveform } from "@/lib/mixer";
import { isAndroid, Onda } from "@/lib/native";
import {
  BAR_OPTIONS,
  EFFECT_OPTIONS,
  EQ_OPTIONS_V2,
  FILTER_OPTIONS,
  LOOP_OPTIONS,
  TRANSITION_PRESETS,
  VOLUME_OPTIONS_V2,
  autoOutPoint,
  autoProgram,
  barsDurationMs,
  camelotCompatible,
  cleanKeyframes,
  customKeyframes,
  customLanePatch,
  keyframesFromProgram,
  loopMs,
  presetProgram,
  resolvedEffect,
  resolvedFilter,
  snapToGrid,
  speedFor,
  transitionLanes,
  type EffectMode,
  type EqMode,
  type FilterMode,
  type Keyframe,
  type LaneKind,
  type LoopBeats,
  type TrackAnalysis,
  type TransitionProgram,
  type VolumeMode,
} from "@/lib/transitions";

/*
 * Editor de transiciones del Mix (solo ONDA Test), a la manera del Mix de Spotify:
 * ondas a color con las capas dibujadas encima, una línea verde que recorre la vista
 * previa, hojas que se deslizan de lado y capas que se dibujan a mano sobre la onda.
 */

type Page = "volume" | "eq" | "filter" | "fx" | "loop";

const PAGES: { id: Page; title: string; color: string }[] = [
  { id: "volume", title: "Volumen", color: "#5b8def" },
  { id: "eq", title: "Ecualizador", color: "#e6b93c" },
  { id: "filter", title: "Filtro", color: "#ec5fa8" },
  { id: "fx", title: "Efectos", color: "#b06ee8" },
  { id: "loop", title: "Bucles", color: "#b06ee8" },
];
const COLOR: Record<Page, string> = { volume: "#5b8def", eq: "#e6b93c", filter: "#ec5fa8", fx: "#b06ee8", loop: "#b06ee8" };
const WAVE = { a: "#e8e8e8", b: "#4f8bff", mix: "#ff8a3d" };
const PLAYHEAD = "#1ed760";
const LANE_TITLE: Record<LaneKind, string> = { volume: "el volumen", eq: "los graves", filter: "el filtro" };

/** Geometría del escenario (viewBox 1000 × 220): A arriba, la rejilla en medio, B abajo. */
const STAGE = { a: { top: 8, height: 80 }, b: { top: 132, height: 80 }, strip: { top: 96, height: 28 } } as const;
const laneY = (row: "a" | "b", v: number) => STAGE[row].top + (1 - v) * STAGE[row].height;

/** Cuánto deja pasar el filtro (1 = abierto), para dibujarlo sobre la onda. */
const openness = (lowpass: number, highpass: number, dry: number) =>
  (lowpass > 0 ? cutoffLevel(lowpass) : 1) * (highpass > 0 ? 1 - cutoffLevel(highpass) * 0.85 : 1) * dry;

export default function MixEditor({ a, b, initial, onCancel, onSave, suggestions, onTry }: TransitionEditorProps) {
  const player = usePlayerControls();
  const android = isAndroid();
  const [program, setProgram] = useState<TransitionProgram>(() => splitFx(initial ?? autoProgram()));
  const [previewRequested, setPreviewRequested] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sheet, setSheet] = useState<Page | null>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  /** Capa que se dibuja a mano sobre la onda («Personalizar»). */
  const [draw, setDraw] = useState<LaneKind | null>(null);
  /** Canción cuya posición se está ajustando: muestra su minimapa, la rejilla y las flechas. */
  const [adjust, setAdjust] = useState<"a" | "b" | null>(null);
  const [rowsOpen, setRowsOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [wheelOpen, setWheelOpen] = useState(false);
  // Atrás cierra primero lo que esté encima.
  useDismiss(true, () => {
    if (draw) setDraw(null);
    else if (adjust) setAdjust(null);
    else onCancel();
  }, 92);

  const analysisA = useTrackAnalysis(a, "end");
  const analysisB = useTrackAnalysis(b, "start");
  const anaA = analysisA.data, anaB = analysisB.data;
  const bpmA = anaA?.bpm ?? 120;
  const bpmB = anaB?.bpm ?? 120;
  const speedB = speedFor(program, bpmA, bpmB);
  const durationA = a.durationMs || anaA?.durationMs || 0;
  const durationB = b.durationMs || anaB?.durationMs || 0;
  const transitionMs = barsDurationMs(program.bars, bpmA);
  const outMs = program.outMs ?? autoOutPoint(anaA, durationA, transitionMs, bpmA);
  const inMs = Math.max(0, (program.inMs ?? anaB?.downbeatMs ?? 0) + program.nudgeMs);
  const barMs = 4 * 60_000 / bpmA;
  const barMsB = 4 * 60_000 / bpmB;

  /* Vista: dos compases antes y después de la transición, en el tiempo de A. */
  const viewStart = outMs - 2 * barMs;
  const viewSpan = transitionMs + 4 * barMs;
  const xOf = (msA: number) => ((msA - viewStart) / viewSpan) * 1000;
  const bTimeAt = (msA: number) => inMs + (msA - outMs) * speedB;
  const x0 = xOf(outMs), x1 = xOf(outMs + transitionMs);

  const fallbackA = useMemo(() => pseudoWaveform(a.key || a.title, 400), [a.key, a.title]);
  const fallbackB = useMemo(() => pseudoWaveform(b.key || b.title, 400), [b.key, b.title]);

  const previewing = previewRequested && player.mixing === true;
  useEffect(() => {
    if (previewRequested && !starting && player.mixing !== true) {
      const timer = setTimeout(() => setPreviewRequested(false), 400);
      return () => clearTimeout(timer);
    }
  }, [previewRequested, starting, player.mixing]);
  const previewRef = useRef(false);
  useEffect(() => { previewRef.current = previewRequested; }, [previewRequested]);
  useEffect(() => () => { if (previewRef.current) void Onda.stopMixPreview().catch(() => undefined); }, []);

  // Mientras suena la vista previa, lo que se elige en las hojas se oye al momento.
  const programKey = JSON.stringify({ ...program, outMs: null, inMs: null, nudgeMs: 0 });
  const sentKey = useRef(programKey);
  useEffect(() => {
    if (!previewRequested || !android) { sentKey.current = programKey; return; }
    if (sentKey.current === programKey) return;
    const timer = setTimeout(() => {
      sentKey.current = programKey;
      void Onda.updateMixPreview({ program, durationMs: transitionMs }).catch(() => undefined);
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programKey, previewRequested, android]);

  const edit = (patch: Partial<TransitionProgram>, keepPreset = false) =>
    setProgram((current) => splitFx({ ...splitFx(current), ...patch, preset: keepPreset ? current.preset : "custom" }));

  const togglePreview = async () => {
    if (!android) { player.flash("La vista previa necesita el motor de audio de Android."); return; }
    if (previewing || starting) {
      setPreviewRequested(false);
      await Onda.stopMixPreview().catch(() => undefined);
      return;
    }
    setStarting(true);
    setPreviewRequested(true);
    sentKey.current = programKey;
    try {
      await Onda.startMix({
        a, b, program,
        outPointMs: Math.round(outMs),
        inPointMsB: Math.round(inMs),
        durationMs: transitionMs,
        speedB,
        bpmA,
        preRollMs: Math.round(2 * barMs),
        preview: true,
        backend: getBackendUrl(),
      });
    } catch (error) {
      setPreviewRequested(false);
      player.flash(error instanceof Error ? error.message : "No se pudo reproducir la transición.");
    } finally {
      setStarting(false);
    }
  };

  /* ------------------------------ Posiciones ------------------------------ */

  const moveA = (msA: number) => {
    const raw = Math.max(barMs, Math.min(durationA - transitionMs - 250, msA));
    const snapped = anaA ? snapToGrid(raw, anaA.downbeatMs, bpmA) : raw;
    edit({ outMs: Math.round(Math.max(0, snapped)) }, true);
  };
  const moveB = (msB: number) => {
    const raw = Math.max(0, Math.min(Math.max(0, durationB - transitionMs), msB));
    const snapped = anaB ? snapToGrid(raw, anaB.downbeatMs, bpmB) : raw;
    edit({ inMs: Math.round(Math.max(0, snapped)) }, true);
  };
  const stepBar = (row: "a" | "b", direction: 1 | -1) => {
    if (row === "a") moveA(outMs + direction * barMs);
    else moveB((program.inMs ?? anaB?.downbeatMs ?? 0) + direction * barMsB);
  };

  /* ------------------------------ Escenario ------------------------------ */

  const stage = useRef<HTMLDivElement>(null);
  const waveDrag = useRef<{ row: "a" | "b"; x0: number; width: number; out0: number; in0: number } | null>(null);
  const pointDrag = useRef<{ row: "a" | "b"; index: number } | null>(null);
  const lastTap = useRef<{ row: "a" | "b"; index: number; at: number } | null>(null);

  const drawn = draw ? customKeyframes(program, draw) : null;
  const setDrawn = (row: "a" | "b", points: Keyframe[]) => {
    if (!draw) return;
    const current = customKeyframes(program, draw);
    const fresh = keyframesFromProgram(program, draw);
    const nextA = row === "a" ? points : current.a ?? fresh.a;
    const nextB = row === "b" ? points : current.b ?? fresh.b;
    edit(customLanePatch(program, draw, nextA, nextB));
  };

  const toStage = (event: React.PointerEvent) => {
    const rect = stage.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return { x: ((event.clientX - rect.left) / rect.width) * 1000, y: ((event.clientY - rect.top) / rect.height) * 220, rect };
  };
  const pAt = (x: number) => Math.max(0, Math.min(1, (x - x0) / Math.max(1, x1 - x0)));
  const valueAt = (row: "a" | "b", y: number) => Math.round(Math.max(0, Math.min(1, 1 - (y - STAGE[row].top) / STAGE[row].height)) * 100) / 100;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const pos = toStage(event);
    if (!pos) return;
    const row = pos.y < 110 ? "a" : "b";
    stage.current?.setPointerCapture?.(event.pointerId);
    if (draw && drawn) {
      const points = drawn[row] ?? keyframesFromProgram(program, draw)[row];
      // Punto más cercano en píxeles (el escenario no es cuadrado).
      const pxX = pos.rect.width / 1000, pxY = pos.rect.height / 220;
      let hit = -1, best = 26;
      points.forEach(([p, v], i) => {
        const d = Math.hypot((x0 + p * (x1 - x0) - pos.x) * pxX, (laneY(row, v) - pos.y) * pxY);
        if (d < best) { best = d; hit = i; }
      });
      if (hit >= 0) {
        const now = Date.now();
        const tap = lastTap.current;
        // Doble toque sobre un punto lo quita (siempre quedan dos).
        if (tap && tap.row === row && tap.index === hit && now - tap.at < 350 && points.length > 2) {
          setDrawn(row, points.filter((_, i) => i !== hit));
          lastTap.current = null;
          return;
        }
        lastTap.current = { row, index: hit, at: now };
        pointDrag.current = { row, index: hit };
        return;
      }
      if (pos.x < x0 - 10 || pos.x > x1 + 10 || points.length >= 24) return;
      const added = cleanKeyframes([...points, [pAt(pos.x), valueAt(row, pos.y)]]) ?? points;
      setDrawn(row, added);
      pointDrag.current = { row, index: added.findIndex(([p]) => p === pAt(pos.x)) };
      return;
    }
    setAdjust(row);
    waveDrag.current = { row, x0: event.clientX, width: pos.rect.width, out0: outMs, in0: program.inMs ?? anaB?.downbeatMs ?? 0 };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const point = pointDrag.current;
    if (point && draw && drawn) {
      const pos = toStage(event);
      const points = [...(drawn[point.row] ?? keyframesFromProgram(program, draw)[point.row])];
      if (!pos || point.index < 0 || point.index >= points.length) return;
      // Cada punto se mueve entre sus vecinos: el orden no cambia.
      const lo = point.index > 0 ? points[point.index - 1]![0] : 0;
      const hi = point.index < points.length - 1 ? points[point.index + 1]![0] : 1;
      const p = Math.round(Math.max(lo, Math.min(hi, pAt(pos.x))) * 1000) / 1000;
      points[point.index] = [p, valueAt(point.row, pos.y)];
      setDrawn(point.row, points);
      return;
    }
    const d = waveDrag.current;
    if (!d) return;
    // El contenido sigue al dedo: arrastrar a la izquierda adelanta la canción.
    const deltaMs = -((event.clientX - d.x0) / d.width) * viewSpan;
    if (d.row === "a") moveA(d.out0 + deltaMs);
    else moveB(d.in0 + deltaMs * speedB);
  };
  const onPointerUp = () => { waveDrag.current = null; pointDrag.current = null; };

  /* -------------------------------- Dibujo -------------------------------- */

  const filter = resolvedFilter(program);
  const effect = resolvedEffect(program);
  // Con una hoja abierta o dibujando, solo se ve su capa.
  const focus: Page | null = draw ?? sheet;
  const visible = (page: Page) => {
    if (focus) return focus === page || (focus === "loop" && page === "fx");
    if (page === "volume") return true;
    if (page === "eq") return program.eq !== "none";
    if (page === "filter") return filter !== "none";
    return effect !== "none";
  };

  const art = useMemo(() => {
    let aIn = "", aOut = "", bIn = "", bOut = "";
    for (let x = 0; x <= 1000; x += 3) {
      const msA = viewStart + (x / 1000) * viewSpan;
      const ha = peakAt(anaA, fallbackA, durationA, msA) * 38;
      const hb = peakAt(anaB, fallbackB, durationB, bTimeAt(msA)) * 38;
      const inside = x >= x0 && x <= x1;
      const cy = STAGE.a.top + STAGE.a.height / 2, cyB = STAGE.b.top + STAGE.b.height / 2;
      if (ha > 0.5 && x <= x1) { const seg = `M${x} ${cy - ha} V${cy + ha} `; if (inside) aIn += seg; else aOut += seg; }
      if (hb > 0.5 && x >= x0) { const seg = `M${x} ${cyB - hb} V${cyB + hb} `; if (inside) bIn += seg; else bOut += seg; }
    }
    const bars: number[] = [];
    if (anaA) {
      const first = Math.ceil((viewStart - anaA.downbeatMs) / barMs);
      for (let k = first; anaA.downbeatMs + k * barMs < viewStart + viewSpan; k++) bars.push(xOf(anaA.downbeatMs + k * barMs));
    }
    const steps = 64;
    const lane = { volume: ["", ""], eq: ["", ""], filter: ["", ""], fx: ["", ""] };
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const x = (x0 + (x1 - x0) * p).toFixed(1);
      const l = transitionLanes(program, p);
      const cmd = i ? "L" : "M";
      lane.volume[0] += `${cmd}${x} ${laneY("a", l.gainA).toFixed(1)} `;
      lane.volume[1] += `${cmd}${x} ${laneY("b", l.gainB).toFixed(1)} `;
      lane.eq[0] += `${cmd}${x} ${laneY("a", l.lowA).toFixed(1)} `;
      lane.eq[1] += `${cmd}${x} ${laneY("b", l.lowB).toFixed(1)} `;
      lane.filter[0] += `${cmd}${x} ${laneY("a", openness(l.lowpassA, l.highpassA, 1)).toFixed(1)} `;
      lane.filter[1] += `${cmd}${x} ${laneY("b", openness(l.lowpassB, l.highpassB, 1)).toFixed(1)} `;
      lane.fx[0] += `${cmd}${x} ${laneY("a", Math.max(l.echoSendA, l.reverbSendA)).toFixed(1)} `;
      lane.fx[1] += `${cmd}${x} ${laneY("a", l.dryA).toFixed(1)} `;
    }
    const loopEnd = program.loopBeats ? xOf(outMs + Math.min(transitionMs, loopMs(program.loopBeats, bpmA))) : x0;
    return { aIn, aOut, bIn, bOut, bars, lane, loopEnd };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anaA, anaB, fallbackA, fallbackB, durationA, durationB, viewStart, viewSpan, outMs, inMs, speedB, transitionMs, programKey, bpmA, barMs]);

  /** Rejilla de pulsos de la canción que se ajusta (blanco = pulso, verde = inicio de compás). */
  const beats = useMemo(() => {
    if (!adjust) return [];
    const out: { x: number; bar: boolean }[] = [];
    const ana = adjust === "a" ? anaA : anaB;
    const bpm = adjust === "a" ? bpmA : bpmB;
    const beatMs = 60_000 / bpm;
    const downbeat = ana?.downbeatMs ?? 0;
    const toA = (ms: number) => (adjust === "a" ? ms : outMs + (ms - inMs) / speedB);
    const fromA = (msA: number) => (adjust === "a" ? msA : bTimeAt(msA));
    const first = Math.ceil((fromA(viewStart) - downbeat) / beatMs);
    for (let k = first; k < first + 400; k++) {
      const x = xOf(toA(downbeat + k * beatMs));
      if (x > 1000) break;
      if (x >= 0) out.push({ x, bar: ((k % 4) + 4) % 4 === 0 });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adjust, anaA, anaB, bpmA, bpmB, outMs, inMs, speedB, viewStart, viewSpan]);

  const compatible = anaA && anaB ? camelotCompatible(anaA.camelot, anaB.camelot) : false;
  const compact = Boolean(sheet || draw);

  const startDraw = (kind: LaneKind) => {
    const current = customKeyframes(program, kind);
    const fresh = keyframesFromProgram(program, kind);
    edit(customLanePatch(program, kind, current.a ?? fresh.a, current.b ?? fresh.b));
    setSheet(null);
    setAdjust(null);
    setDraw(kind);
  };
  const resetDraw = () => {
    if (!draw) return;
    const lanes = { ...(program.lanes ?? {}) };
    if (draw === "volume") { delete lanes.volA; delete lanes.volB; }
    else if (draw === "eq") { delete lanes.eqA; delete lanes.eqB; }
    else { delete lanes.filterA; delete lanes.filterB; }
    const base = { lanes, ...(draw === "volume" ? { volume: "smooth" as const } : draw === "eq" ? { eq: "bassSwap" as const } : { filter: "none" as const }) };
    const fresh = keyframesFromProgram({ ...program, ...base }, draw);
    edit(customLanePatch({ ...program, ...base }, draw, fresh.a, fresh.b));
  };

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-[#121212] text-white" role="dialog" aria-modal="true" aria-label="Editar transición">
      <header className="flex items-center justify-between gap-2 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+12px)]">
        <button type="button" onClick={onCancel} className="min-h-[40px] text-sm font-bold text-white/90">Cancelar</button>
        <div className="text-center">
          <p className="text-base font-black">Editar transición</p>
          <span className="mt-0.5 inline-block rounded bg-green px-1.5 text-[11px] font-black uppercase text-black">Beta</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="relative">
            <button type="button" aria-label="Más opciones" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}
              className="grid h-10 w-9 place-items-center rounded-full text-white/85 hover:bg-white/10">
              <MoreVertical className="h-5 w-5" />
            </button>
            {menuOpen && (
              <>
                <button type="button" aria-label="Cerrar menú" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
                <div role="menu" className="absolute right-0 top-11 z-20 w-56 overflow-hidden rounded-xl bg-[#2a2a2a] py-1 shadow-2xl">
                  <MenuItem label="Restablecer" onClick={() => { setMenuOpen(false); setDraw(null); setProgram(autoProgram()); }} />
                  <MenuItem label="Rueda Camelot" onClick={() => { setMenuOpen(false); setWheelOpen(true); }} />
                </div>
              </>
            )}
          </div>
          {onSave ? (
            <button type="button" onClick={() => onSave(program)} className="min-h-[40px] text-sm font-black text-green">Guardar</button>
          ) : <span className="w-12" />}
        </div>
      </header>

      {!compact && (adjust === "a"
        ? <Minimap track="a" analysis={anaA} fallback={fallbackA} durationMs={durationA} windowStart={viewStart} windowEnd={viewStart + viewSpan} marker={outMs} />
        : <TrackRow track={a} analysis={anaA} loading={analysisA.loading} badgeTone={compatible ? "good" : "plain"} />)}

      {/* Escenario: onda de A arriba, rejilla de pulsos en medio y onda de B abajo, con las capas encima */}
      <div className={`relative my-2 ${sheet ? "h-[calc(48vh-88px)] min-h-[180px] flex-none" : "min-h-[230px] flex-1"}`}>
        <div
          ref={stage}
          className="absolute inset-0 touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="group"
          aria-label={draw
            ? `Dibuja ${LANE_TITLE[draw]}: arrastra los puntos, toca para añadir uno y toca dos veces para quitarlo`
            : "Arrastra la onda de arriba para mover la salida de A y la de abajo para mover la entrada de B"}
        >
          <svg viewBox="0 0 1000 220" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
            <rect x={x0} y={0} width={Math.max(2, x1 - x0)} height={220} rx={12} fill="rgba(255,255,255,0.055)" />
            {art.bars.map((x, i) => <line key={i} x1={x} x2={x} y1={0} y2={220} stroke="rgba(255,255,255,0.08)" strokeWidth={1.2} />)}
            <path d={art.aOut} stroke={WAVE.a} strokeWidth={2.2} opacity={0.9} />
            <path d={art.aIn} stroke={WAVE.mix} strokeWidth={2.2} opacity={0.95} />
            <path d={art.bIn} stroke={WAVE.mix} strokeWidth={2.2} opacity={0.95} />
            <path d={art.bOut} stroke={WAVE.b} strokeWidth={2.2} opacity={0.95} />
            {/* Rejilla de pulsos entre las dos ondas mientras se ajusta una canción */}
            {adjust && beats.map((beat, i) => (
              <line key={i} x1={beat.x} x2={beat.x}
                y1={STAGE.strip.top + (beat.bar ? 2 : 9)} y2={STAGE.strip.top + STAGE.strip.height - (beat.bar ? 2 : 9)}
                stroke={beat.bar ? PLAYHEAD : "rgba(255,255,255,0.85)"} strokeWidth={beat.bar ? 3 : 1.6} />
            ))}
            {program.loopBeats ? (
              <rect x={x0} y={2} width={Math.max(4, art.loopEnd - x0)} height={STAGE.a.top + STAGE.a.height} rx={8}
                fill="rgba(176,110,232,0.16)" stroke={COLOR.loop} strokeDasharray="6 5" strokeWidth={1.5}
                opacity={!focus || focus === "loop" ? 1 : 0.25} />
            ) : null}
            {visible("fx") && <path d={art.lane.fx[0]} stroke={COLOR.fx} strokeWidth={2.6} strokeDasharray="7 5" fill="none" />}
            {visible("fx") && <path d={art.lane.fx[1]} stroke={COLOR.fx} strokeWidth={2.6} fill="none" opacity={0.8} />}
            {visible("filter") && art.lane.filter.map((d, i) => <path key={i} d={d} stroke={COLOR.filter} strokeWidth={3} fill="none" />)}
            {visible("eq") && art.lane.eq.map((d, i) => <path key={i} d={d} stroke={COLOR.eq} strokeWidth={3} fill="none" />)}
            {visible("volume") && art.lane.volume.map((d, i) => <path key={i} d={d} stroke={COLOR.volume} strokeWidth={3.2} fill="none" />)}
          </svg>
          {/* Puntos en HTML: en el SVG estirado saldrían ovalados */}
          {draw && drawn && (["a", "b"] as const).map((row) => (drawn[row] ?? []).map(([p, v], i) => (
            <span key={`${row}${i}`} data-keyframe=""
              className="pointer-events-none absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-white shadow"
              style={{ left: `${(x0 + p * (x1 - x0)) / 10}%`, top: `${(laneY(row, v) / 220) * 100}%`, borderColor: COLOR[draw] }} aria-hidden />
          )))}
          {previewRequested && (
            <Playhead aKey={a.key} bKey={b.key} outMs={outMs} inMs={inMs} speedB={speedB} viewStart={viewStart} viewSpan={viewSpan} />
          )}
        </div>
        {adjust && !draw && (
          <>
            <button type="button" aria-label={`Mover ${adjust === "a" ? "la salida de A" : "la entrada de B"} un compás antes`}
              onClick={() => stepBar(adjust, -1)}
              className={`absolute left-2 grid h-10 w-10 place-items-center rounded-full bg-black/80 ${adjust === "a" ? "top-[18%]" : "bottom-[18%]"}`}>
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" aria-label={`Mover ${adjust === "a" ? "la salida de A" : "la entrada de B"} un compás después`}
              onClick={() => stepBar(adjust, 1)}
              className={`absolute right-2 grid h-10 w-10 place-items-center rounded-full bg-black/80 ${adjust === "a" ? "top-[18%]" : "bottom-[18%]"}`}>
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => void togglePreview()}
          aria-label={previewing ? "Detener vista previa" : "Escuchar transición"}
          className="absolute left-1/2 top-1/2 grid h-12 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/85 shadow-lg"
        >
          {starting ? <Loader2 className="h-5 w-5 animate-spin" /> : previewing ? <Square className="h-4 w-4 fill-white" /> : <Play className="h-5 w-5 fill-white" />}
        </button>
        {adjust && !draw && (
          <button type="button" onClick={() => setAdjust(null)}
            className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-white px-4 py-1.5 text-xs font-black text-black">
            Listo
          </button>
        )}
      </div>

      {!compact && (adjust === "b"
        ? <Minimap track="b" analysis={anaB} fallback={fallbackB} durationMs={durationB} windowStart={bTimeAt(viewStart)} windowEnd={bTimeAt(viewStart + viewSpan)} marker={inMs} />
        : <TrackRow track={b} analysis={anaB} loading={analysisB.loading} badgeTone={compatible ? "good" : "plain"}
            extra={speedB !== 1 ? `${(speedB * 100).toFixed(1)} % durante la mezcla` : undefined} />)}

      {draw ? (
        <div className="mx-4 mt-auto rounded-2xl bg-[#1f1f1f] p-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
          <p className="text-sm font-black" style={{ color: COLOR[draw] }}>Personalizar {LANE_TITLE[draw]}</p>
          <p className="mt-1 text-xs text-sub">
            Arrastra los puntos sobre la onda. Toca dentro de la transición para añadir uno y tócalo dos veces para quitarlo.
            {draw === "filter" ? " Abajo suena más grave; arriba, más delgado." : ""}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={resetDraw} className="min-h-[44px] flex-1 rounded-full bg-white/10 text-sm font-bold">Restablecer</button>
            <button type="button" onClick={() => setDraw(null)} className="min-h-[44px] flex-1 rounded-full bg-white text-sm font-black text-black">Listo</button>
          </div>
        </div>
      ) : (
        <div className="min-h-0 overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+14px)]">
          <div className="mx-4 mt-2">
            <p className="text-xs text-sub">Elige cuánto dura la transición</p>
            <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-full bg-white/10 p-1" role="radiogroup" aria-label="Duración de la transición">
              {BAR_OPTIONS.map((bars) => (
                <button key={bars} type="button" role="radio" aria-checked={program.bars === bars} onClick={() => edit({ bars })}
                  title={`${(barsDurationMs(bars, bpmA) / 1000).toFixed(1)} s a ${Math.round(bpmA)} bpm`}
                  className={`min-h-[36px] rounded-full text-sm font-bold transition-colors ${program.bars === bars ? "bg-white text-black" : "text-white/85"}`}>
                  {bars}
                </button>
              ))}
            </div>
          </div>

          <div className="mx-4 mt-3 overflow-hidden rounded-2xl bg-white/[0.04]">
            <button type="button" onClick={() => setRowsOpen((open) => !open)} aria-expanded={rowsOpen}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left">
              <span className="text-sm font-black">Ajustes de la transición</span>
              <ChevronUp className={`h-5 w-5 text-sub transition-transform ${rowsOpen ? "" : "rotate-180"}`} aria-hidden />
            </button>
            {rowsOpen && (
              <ul className="pb-1">
                <SettingRow label="Volumen" color={COLOR.volume} value={optionLabel(VOLUME_OPTIONS_V2, program.volume)} onClick={() => setSheet("volume")} />
                <SettingRow label="Ecualizador" color={COLOR.eq} value={optionLabel(EQ_OPTIONS_V2, program.eq)} onClick={() => setSheet("eq")} />
                <SettingRow label="Filtro" color={COLOR.filter} value={optionLabel(FILTER_OPTIONS, filter)} onClick={() => setSheet("filter")} />
                <SettingRow label="Efectos" color={COLOR.fx} value={optionLabel(EFFECT_OPTIONS, effect)} onClick={() => setSheet("fx")} />
                <SettingRow label="Bucles" color={COLOR.loop} value={optionLabel(LOOP_OPTIONS, program.loopBeats ?? 0)} onClick={() => setSheet("loop")} />
                <SettingRow label="Beatmatching" color="#67e8f9" value={program.tempoMatch ? "Activado" : "Desactivado"}
                  toggle={program.tempoMatch} onClick={() => edit({ tempoMatch: !program.tempoMatch }, true)} />
                <SettingRow label="Velocidad" color="#67e8f9"
                  value={program.tempoMatch ? "Automática" : `${(program.speedPct ?? 0) > 0 ? "+" : ""}${program.speedPct ?? 0} %`}
                  onClick={() => setSpeedOpen(true)} />
              </ul>
            )}
          </div>

          {suggestions && suggestions.length > 0 && onTry && (
            <div className="mt-3 px-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-sub">Combinan con «{a.title}»</p>
              <div className="no-scrollbar mt-1.5 flex gap-2 overflow-x-auto">
                {suggestions.map((s) => (
                  <button key={s.track.key} type="button" onClick={() => onTry(s.track)} aria-label={`Escuchar la transición hacia ${s.track.title}`}
                    className="flex min-h-[48px] max-w-[220px] shrink-0 items-center gap-2 rounded-xl bg-white/10 py-1.5 pl-1.5 pr-3 text-left hover:bg-white/15">
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-bold">{s.track.title}</span>
                      <span className="flex items-center gap-1 text-[11px] text-sub tabular-nums">
                        {Math.round(s.bpm)} bpm
                        {s.camelot && <CamelotBadge camelot={s.camelot} />}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4">
            <PresetChip active={program.preset === "custom"} label="Personalizada" onClick={() => edit({}, false)} />
            {TRANSITION_PRESETS.map((preset) => (
              <PresetChip key={preset.id} active={program.preset === preset.id} label={preset.id === "auto" ? "✦ Auto" : preset.label}
                // «Auto» reinicia todo (como en Spotify); los demás conservan posición y ajuste fino.
                onClick={() => setProgram(splitFx(preset.id === "auto" ? autoProgram() : presetProgram(preset.id, program)))} />
            ))}
          </div>
        </div>
      )}

      {sheet && (
        <LaneSheets
          page={sheet}
          onPage={setSheet}
          onClose={() => setSheet(null)}
          program={program}
          filter={filter}
          effect={effect}
          onVolume={(volume) => (volume === "custom" ? startDraw("volume") : edit({ volume }))}
          onEq={(eq) => (eq === "custom" ? startDraw("eq") : edit({ eq }))}
          onFilter={(next) => (next === "custom" ? startDraw("filter") : edit({ filter: next }))}
          onEffect={(fx) => edit({ fx })}
          onLoop={(loopBeats) => edit({ loopBeats })}
          onCustomize={startDraw}
        />
      )}
      {speedOpen && (
        <MixSheet title="Velocidad de la canción" onClose={() => setSpeedOpen(false)}>
          {program.tempoMatch && (
            <div className="mx-6 mb-3 flex items-center justify-between gap-3 rounded-xl bg-white/5 p-3">
              <p className="text-xs text-sub">El beatmatching está activado: la velocidad se ajusta sola.</p>
              <button type="button" onClick={() => edit({ tempoMatch: false }, true)} className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-black">
                Ajustar a mano
              </button>
            </div>
          )}
          {!program.tempoMatch && <SpeedControl pct={program.speedPct ?? 0} onChange={(speedPct) => edit({ speedPct }, true)} />}
        </MixSheet>
      )}
      {wheelOpen && <CamelotWheelSheet onClose={() => setWheelOpen(false)} highlight={[anaA?.camelot, anaB?.camelot]} />}
    </div>
  );
}

/* ============================== Piezas ============================== */

function optionLabel<T>(options: readonly { id: T; label: string }[], value: T): string {
  return options.find((option) => option.id === value)?.label ?? options[0]?.label ?? "";
}

/** Línea verde de la vista previa: recorre A y sigue por B pasada la transición. */
function Playhead({ aKey, bKey, outMs, inMs, speedB, viewStart, viewSpan }: {
  aKey: string; bKey: string; outMs: number; inMs: number; speedB: number; viewStart: number; viewSpan: number;
}) {
  const position = usePlayerClock(60);
  const { current, mixing } = usePlayerControls();
  const key = current?.key;
  const msA = key === aKey ? position : key === bKey ? outMs + (position - inMs) / Math.max(0.01, speedB) : NaN;
  const left = ((msA - viewStart) / viewSpan) * 100;
  if (!Number.isFinite(left) || left < 0 || left > 100 || (!mixing && key === aKey && position < viewStart)) return null;
  return (
    <div className="pointer-events-none absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full shadow-[0_0_8px_rgba(30,215,96,0.8)]"
      style={{ left: `${left}%`, backgroundColor: PLAYHEAD }} aria-hidden />
  );
}

/** La canción entera en miniatura, con la ventana que se ve en el escenario y el punto elegido. */
function Minimap({ track, analysis, fallback, durationMs, windowStart, windowEnd, marker }: {
  track: "a" | "b"; analysis: TrackAnalysis | null; fallback: number[]; durationMs: number; windowStart: number; windowEnd: number; marker: number;
}) {
  const total = Math.max(1, durationMs);
  const path = useMemo(() => {
    let d = "";
    for (let x = 0; x <= 1000; x += 6) {
      const h = Math.max(1, peakAt(analysis, fallback, total, (x / 1000) * total) * 20);
      d += `M${x} ${24 - h} V${24 + h} `;
    }
    return d;
  }, [analysis, fallback, total]);
  const sx = (ms: number) => Math.max(0, Math.min(1000, (ms / total) * 1000));
  return (
    <div className="px-4 py-1" aria-label={`${track === "a" ? "Salida de A" : "Entrada de B"} en ${clock(marker)} de ${clock(total)}`} role="img">
      <svg viewBox="0 0 1000 48" preserveAspectRatio="none" className="h-12 w-full" aria-hidden>
        <path d={path} stroke={track === "a" ? WAVE.a : WAVE.b} strokeWidth={3} opacity={0.6} />
        <rect x={sx(windowStart)} y={1} width={Math.max(6, sx(windowEnd) - sx(windowStart))} height={46} rx={4}
          fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <line x1={sx(marker)} x2={sx(marker)} y1={0} y2={48} stroke={PLAYHEAD} strokeWidth={3} vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="flex justify-between text-[11px] tabular-nums text-sub"><span>{clock(marker)}</span><span>{clock(total)}</span></p>
    </div>
  );
}

/**
 * Hojas de Volumen, Ecualizador, Filtro, Efectos y Bucles: se pasan de lado con el dedo
 * (con puntos debajo del título). No tapan el escenario: la vista previa sigue sonando
 * y se oye cada cambio.
 */
function LaneSheets({ page, onPage, onClose, program, filter, effect, onVolume, onEq, onFilter, onEffect, onLoop, onCustomize }: {
  page: Page;
  onPage: (page: Page) => void;
  onClose: () => void;
  program: TransitionProgram;
  filter: FilterMode;
  effect: EffectMode;
  onVolume: (mode: VolumeMode) => void;
  onEq: (mode: EqMode) => void;
  onFilter: (mode: FilterMode) => void;
  onEffect: (mode: EffectMode) => void;
  onLoop: (beats: LoopBeats) => void;
  onCustomize: (kind: LaneKind) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const index = PAGES.findIndex((p) => p.id === page);
  const title = PAGES[index]?.title ?? "";
  useDismiss(true, onClose, 96);
  // Al abrir se coloca en su hoja sin animación; al tocar un punto, se desliza hasta ella.
  const settled = useRef(false);
  const steering = useRef(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const target = index * el.clientWidth;
    if (Math.abs(el.scrollLeft - target) > 2) {
      // Mientras se desliza sola, el desplazamiento no cambia de hoja (si no, rebota).
      steering.current = Date.now() + 600;
      el.scrollTo?.({ left: target, behavior: settled.current ? "smooth" : "auto" });
    }
    settled.current = true;
  }, [index]);
  const onScroll = () => {
    const el = scroller.current;
    if (!el || !el.clientWidth || Date.now() < steering.current) return;
    const next = PAGES[Math.round(el.scrollLeft / el.clientWidth)]?.id;
    if (next && next !== page) onPage(next);
  };
  const customize = (kind: LaneKind) => (
    <button type="button" onClick={() => onCustomize(kind)} className="text-sm font-bold text-green underline-offset-4 hover:underline">
      Personalizar
    </button>
  );
  return (
    <div className="fixed inset-x-0 bottom-0 z-[110] mx-auto flex max-h-[52vh] w-full max-w-lg flex-col rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] pb-[max(env(safe-area-inset-bottom),0.75rem)] text-white shadow-[0_-12px_40px_rgba(0,0,0,0.5)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]"
      role="dialog" aria-label={title}>
      <div className="flex shrink-0 items-center justify-between px-5 pb-1 pt-3">
        <span className="w-8" />
        <div className="text-center">
          <p className="text-base font-extrabold" style={{ color: PAGES[index]?.color }}>{title}</p>
          <div className="mt-1.5 flex justify-center gap-1.5" role="tablist" aria-label="Ajustes">
            {PAGES.map((p, i) => (
              <button key={p.id} type="button" role="tab" aria-selected={i === index} aria-label={p.title} onClick={() => onPage(p.id)}
                className={`h-2 rounded-full transition-all ${i === index ? "w-5 bg-white" : "w-2 bg-white/30"}`} />
            ))}
          </div>
        </div>
        <button type="button" aria-label="Cerrar" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full bg-white/10"><X className="h-4 w-4" /></button>
      </div>
      <div ref={scroller} onScroll={onScroll} className="no-scrollbar flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain">
        {PAGES.map((p) => (
          <section key={p.id} className="min-w-full snap-start overflow-y-auto" aria-label={p.title} aria-hidden={p.id !== page}>
            {(p.id === "volume" || p.id === "eq" || p.id === "filter") && (
              <div className="flex justify-end px-6 pt-1">{customize(p.id)}</div>
            )}
            {p.id === "volume" && <OptionList<VolumeMode> options={VOLUME_OPTIONS_V2} value={program.volume} onPick={onVolume} />}
            {p.id === "eq" && <OptionList<EqMode> options={EQ_OPTIONS_V2} value={program.eq} onPick={onEq} />}
            {p.id === "filter" && <OptionList<FilterMode> options={FILTER_OPTIONS} value={filter} onPick={onFilter} />}
            {p.id === "fx" && <OptionList<EffectMode> options={EFFECT_OPTIONS} value={effect} onPick={onEffect} />}
            {p.id === "loop" && (
              <>
                <p className="flex items-start gap-2 px-6 pb-1 pt-2 text-xs text-sub">
                  <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  Repite un trozo de la canción que sale al empezar la transición, al ritmo.
                </p>
                <OptionList<LoopBeats> options={LOOP_OPTIONS} value={program.loopBeats ?? 0} onPick={onLoop} />
              </>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function SettingRow({ label, color, value, onClick, toggle }: {
  label: string; color: string; value: string; onClick: () => void; toggle?: boolean;
}) {
  return (
    <li>
      <button type="button" onClick={onClick} {...(toggle === undefined ? {} : { role: "switch", "aria-checked": toggle })}
        className="flex min-h-[50px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-white/5">
        <span className="h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        <span className="flex-1 text-[15px] font-bold">{label}</span>
        <span className="max-w-[55%] truncate text-right text-sm text-sub">{value}</span>
        {toggle === undefined ? (
          <ChevronRight className="h-4 w-4 shrink-0 text-sub" aria-hidden />
        ) : (
          <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${toggle ? "bg-green" : "bg-white/20"}`} aria-hidden>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${toggle ? "left-[18px]" : "left-0.5"}`} />
          </span>
        )}
      </button>
    </li>
  );
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" onClick={onClick} className="block min-h-[44px] w-full px-4 text-left text-sm font-bold hover:bg-white/10">
      {label}
    </button>
  );
}

function PresetChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`min-h-[48px] shrink-0 rounded-xl px-5 text-sm font-bold transition-colors ${active ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/15"}`}>
      {label}
    </button>
  );
}
