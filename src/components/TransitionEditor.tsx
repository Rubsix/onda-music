"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Play, Square } from "lucide-react";
import MixEditor from "@/components/mix/MixEditor";
import { cutoffLevel, peakAt, TrackRow, useTrackAnalysis } from "@/components/mix/shared";
import { useChannel } from "@/lib/channel";
import { usePlayer } from "@/hooks/player";
import { useDismiss } from "@/hooks/useDismiss";
import { getBackendUrl } from "@/lib/backend";
import { pseudoWaveform } from "@/lib/mixer";
import { isAndroid, Onda } from "@/lib/native";
import {
  BAR_OPTIONS,
  EQ_OPTIONS,
  FX_OPTIONS,
  TRANSITION_PRESETS,
  VOLUME_OPTIONS,
  autoOutPoint,
  autoProgram,
  barsDurationMs,
  camelotCompatible,
  loopMs,
  presetProgram,
  resolvedEffect,
  resolvedFilter,
  snapToGrid,
  speedFor,
  transitionLanes,
  type Bars,
  type TransitionProgram,
} from "@/lib/transitions";
import type { Track } from "@/lib/types";

export { CamelotBadge, useTrackAnalysis } from "@/components/mix/shared";

const COLORS = { volume: "#5b8def", eq: "#e6b93c", fx: "#b06ee8", grid: "rgba(255,255,255,0.10)" };

/* ================================ Editor ================================ */

export interface TransitionEditorProps {
  a: Track;
  b: Track;
  initial: TransitionProgram | null;
  onCancel: () => void;
  /** Sin onSave (mezclador suelto) el editor solo previsualiza. */
  onSave?: (program: TransitionProgram) => void;
  /** Canciones de la playlist que combinan con A (BPM y tonalidad ya analizados). */
  suggestions?: { track: Track; bpm: number; camelot: string }[];
  /** Escuchar la transición de A a una sugerencia (sin guardarla). */
  onTry?: (track: Track) => void;
}

/* Opciones de siempre: las nuevas del Mix solo se ven en ONDA Test (editor nuevo). */
const CLASSIC_PRESET_LABELS: Partial<Record<string, string>> = { auto: "✦ Auto", fade: "Fade", crescendo: "Crescendo", blend: "Mezcla", sweep: "Barrido", echo: "Eco", cut: "Corte" };
const CLASSIC_PRESETS = TRANSITION_PRESETS.filter((preset) => preset.id in CLASSIC_PRESET_LABELS);
const CLASSIC_VOLUMES = VOLUME_OPTIONS.filter((option) => !["cutFadeIn1Bar", "cutOverlap1Bar", "fadeInQuickOut"].includes(option.id));

/** En ONDA Test se abre el editor nuevo del Mix; en la app oficial y en la web, el clásico. */
export default function TransitionEditor(props: TransitionEditorProps) {
  const v2 = useChannel() === "android-test";
  return v2 ? <MixEditor {...props} /> : <ClassicEditor {...props} />;
}

function ClassicEditor({ a, b, initial, onCancel, onSave }: TransitionEditorProps) {
  const player = usePlayer();
  const android = isAndroid();
  useDismiss(true, onCancel, 92);
  const [program, setProgram] = useState<TransitionProgram>(() => initial ?? autoProgram());
  const [previewRequested, setPreviewRequested] = useState(false);
  const [starting, setStarting] = useState(false);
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

  /* Vista: dos compases antes y después de la transición, en el tiempo de A. */
  const viewStart = outMs - 2 * barMs;
  const viewSpan = transitionMs + 4 * barMs;
  const xOf = (msA: number) => ((msA - viewStart) / viewSpan) * 1000;
  const bTimeAt = (msA: number) => inMs + (msA - outMs) * speedB;

  const fallbackA = useMemo(() => pseudoWaveform(a.key || a.title, 400), [a.key, a.title]);
  const fallbackB = useMemo(() => pseudoWaveform(b.key || b.title, 400), [b.key, b.title]);

  const previewing = previewRequested && player.mixing === true;
  // La vista previa terminó: el botón vuelve a «reproducir».
  useEffect(() => {
    if (previewRequested && !starting && player.mixing !== true) {
      const timer = setTimeout(() => setPreviewRequested(false), 400);
      return () => clearTimeout(timer);
    }
  }, [previewRequested, starting, player.mixing]);
  // Cerrar el editor detiene la vista previa y devuelve la cola del usuario.
  const previewRef = useRef(false);
  useEffect(() => { previewRef.current = previewRequested; }, [previewRequested]);
  useEffect(() => () => { if (previewRef.current) void Onda.stopMixPreview().catch(() => undefined); }, []);

  const edit = (patch: Partial<TransitionProgram>, keepPreset = false) =>
    setProgram((current) => {
      const preset = keepPreset ? current.preset : "custom" as const;
      return { ...current, ...patch, preset };
    });

  const togglePreview = async () => {
    if (!android) { player.flash("La vista previa necesita el motor de audio de Android."); return; }
    if (previewing || starting) {
      setPreviewRequested(false);
      await Onda.stopMixPreview().catch(() => undefined);
      return;
    }
    setStarting(true);
    setPreviewRequested(true);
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

  /* ------------------------- Arrastre sobre las ondas ------------------------- */

  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ row: "a" | "b"; x0: number; width: number; out0: number; in0: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = stage.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const row = event.clientY - rect.top < rect.height / 2 ? "a" : "b";
    el.setPointerCapture?.(event.pointerId);
    drag.current = { row, x0: event.clientX, width: rect.width, out0: outMs, in0: program.inMs ?? anaB?.downbeatMs ?? 0 };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // El contenido sigue al dedo: arrastrar a la izquierda adelanta la canción.
    const deltaMs = -((event.clientX - d.x0) / d.width) * viewSpan;
    if (d.row === "a") {
      const raw = Math.max(barMs, Math.min(durationA - transitionMs - 250, d.out0 + deltaMs));
      const snapped = anaA ? snapToGrid(raw, anaA.downbeatMs, bpmA) : raw;
      edit({ outMs: Math.round(Math.max(0, snapped)) }, true);
    } else {
      const raw = Math.max(0, Math.min(Math.max(0, durationB - transitionMs), d.in0 + deltaMs * speedB));
      const snapped = anaB ? snapToGrid(raw, anaB.downbeatMs, bpmB) : raw;
      edit({ inMs: Math.round(Math.max(0, snapped)) }, true);
    }
  };
  const onPointerUp = () => { drag.current = null; };

  /* ------------------------------- Dibujo ------------------------------- */

  const { waveA, waveB, grid, lanes } = useMemo(() => {
    let pathA = "", pathB = "";
    for (let x = 0; x <= 1000; x += 3) {
      const msA = viewStart + (x / 1000) * viewSpan;
      const ha = peakAt(anaA, fallbackA, durationA, msA) * 46;
      const hb = peakAt(anaB, fallbackB, durationB, bTimeAt(msA)) * 46;
      if (ha > 0.5) pathA += `M${x} ${50 - ha} V${50 + ha} `;
      if (hb > 0.5) pathB += `M${x} ${150 - hb} V${150 + hb} `;
    }
    const gridLines: number[] = [];
    if (anaA) {
      const first = Math.ceil((viewStart - anaA.downbeatMs) / barMs);
      for (let k = first; anaA.downbeatMs + k * barMs < viewStart + viewSpan; k++) gridLines.push(xOf(anaA.downbeatMs + k * barMs));
    }
    const steps = 48;
    let volA = "", volB = "", eqA = "", eqB = "", fxA = "", fxB = "";
    const x0 = xOf(outMs), x1 = xOf(outMs + transitionMs);
    // Cuánto deja pasar el filtro (1 = abierto): el pasa-bajos cierra arriba y el pasa-altos abajo.
    const open = (lowpass: number, highpass: number, dry: number) =>
      (lowpass > 0 ? cutoffLevel(lowpass) : 1) * (highpass > 0 ? 1 - cutoffLevel(highpass) * 0.85 : 1) * dry;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const x = (x0 + (x1 - x0) * p).toFixed(1);
      const l = transitionLanes(program, p);
      const cmd = i ? "L" : "M";
      volA += `${cmd}${x} ${(1 - l.gainA) * 92 + 4} `;
      volB += `${cmd}${x} ${(1 - l.gainB) * 92 + 104} `;
      eqA += `${cmd}${x} ${(1 - l.lowA) * 92 + 4} `;
      eqB += `${cmd}${x} ${(1 - l.lowB) * 92 + 104} `;
      fxA += `${cmd}${x} ${(1 - open(l.lowpassA, l.highpassA, l.dryA)) * 92 + 4} `;
      fxB += `${cmd}${x} ${(1 - open(l.lowpassB, l.highpassB, 1)) * 92 + 104} `;
    }
    const loopEnd = program.loopBeats ? xOf(outMs + Math.min(transitionMs, loopMs(program.loopBeats, bpmA))) : x0;
    return { waveA: pathA, waveB: pathB, grid: gridLines, lanes: { volA, volB, eqA, eqB, fxA, fxB, x0, x1, loopEnd } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anaA, anaB, fallbackA, fallbackB, durationA, durationB, viewStart, viewSpan, outMs, inMs, speedB, transitionMs, program.volume, program.eq, program.fx, program.filter, program.curve, program.loopBeats, bpmA, barMs]);

  const showEq = program.eq !== "none";
  const filter = resolvedFilter(program);
  const effect = resolvedEffect(program);
  const showFx = filter !== "none" || effect !== "none";
  const compatible = anaA && anaB ? camelotCompatible(anaA.camelot, anaB.camelot) : false;

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-[#121212] text-white" role="dialog" aria-modal="true" aria-label="Editar transición">
      <header className="flex items-center justify-between px-4 pb-2 pt-[calc(env(safe-area-inset-top)+12px)]">
        <button type="button" onClick={onCancel} className="min-h-[40px] text-sm font-bold text-white/90">Cancelar</button>
        <div className="text-center">
          <p className="text-base font-black">Editar transición</p>
          <span className="mt-0.5 inline-block rounded bg-green px-1.5 text-[11px] font-black uppercase text-black">Beta</span>
        </div>
        {onSave ? (
          <button type="button" onClick={() => onSave(program)} className="min-h-[40px] text-sm font-black text-green">Guardar</button>
        ) : <span className="w-16" />}
      </header>

      <TrackRow track={a} analysis={anaA} loading={analysisA.loading} badgeTone={compatible ? "good" : "plain"} />

      {/* Escenario: onda de A arriba, de B abajo, rejilla de compases y capas encima */}
      <div className="relative mx-0 my-3 flex-1 min-h-[260px]">
        <div
          ref={stage}
          className="absolute inset-0 touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="group"
          aria-label="Arrastra la onda de arriba para mover la salida de A y la de abajo para mover la entrada de B"
        >
          <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
            <rect x={lanes.x0} y={0} width={Math.max(2, lanes.x1 - lanes.x0)} height={200} rx={10} fill="rgba(255,255,255,0.06)" />
            {grid.map((x, i) => <line key={i} x1={x} x2={x} y1={0} y2={200} stroke={COLORS.grid} strokeWidth={1.2} />)}
            <line x1={0} x2={1000} y1={100} y2={100} stroke="rgba(255,255,255,0.08)" />
            <path d={waveA} stroke="#e8e8e8" strokeWidth={2.2} opacity={0.92} />
            <path d={waveB} stroke="#e8e8e8" strokeWidth={2.2} opacity={0.92} />
            {/* A ya terminó y B aún no entra: se atenúan fuera de su tramo */}
            <rect x={lanes.x1} y={0} width={Math.max(0, 1000 - lanes.x1)} height={100} fill="rgba(18,18,18,0.6)" />
            <rect x={0} y={100} width={Math.max(0, lanes.x0)} height={100} fill="rgba(18,18,18,0.6)" />
            {program.loopBeats ? (
              <rect x={lanes.x0} y={2} width={Math.max(4, lanes.loopEnd - lanes.x0)} height={96} rx={8}
                fill="rgba(176,110,232,0.16)" stroke={COLORS.fx} strokeDasharray="6 5" strokeWidth={1.5} />
            ) : null}
            {showFx && <path d={lanes.fxA} stroke={COLORS.fx} strokeWidth={2.4} fill="none" />}
            {showFx && <path d={lanes.fxB} stroke={COLORS.fx} strokeWidth={2.4} fill="none" />}
            {showEq && <path d={lanes.eqA} stroke={COLORS.eq} strokeWidth={2.4} fill="none" />}
            {showEq && <path d={lanes.eqB} stroke={COLORS.eq} strokeWidth={2.4} fill="none" />}
            <path d={lanes.volA} stroke={COLORS.volume} strokeWidth={2.6} fill="none" />
            <path d={lanes.volB} stroke={COLORS.volume} strokeWidth={2.6} fill="none" />
            <line x1={lanes.x0} x2={lanes.x0} y1={0} y2={200} stroke={COLORS.volume} strokeWidth={1.5} opacity={0.7} />
            <line x1={lanes.x1} x2={lanes.x1} y1={0} y2={200} stroke={COLORS.eq} strokeWidth={1.5} opacity={0.7} />
          </svg>
        </div>
        <button
          type="button"
          onClick={() => void togglePreview()}
          aria-label={previewing ? "Detener vista previa" : "Escuchar transición"}
          className="absolute left-1/2 top-1/2 grid h-12 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/85 shadow-lg"
        >
          {starting ? <Loader2 className="h-5 w-5 animate-spin" /> : previewing ? <Square className="h-4 w-4 fill-white" /> : <Play className="h-5 w-5 fill-white" />}
        </button>
        <div className="absolute bottom-1 left-1/2 flex -translate-x-1/2 items-center gap-1.5">
          <button type="button" aria-label="Adelantar B 10 ms" onClick={() => edit({ nudgeMs: Math.max(-500, program.nudgeMs - 10) }, true)}
            className="grid h-8 w-8 place-items-center rounded-full bg-black/70"><ChevronLeft className="h-4 w-4" /></button>
          <label className="relative">
            <span className="sr-only">Duración de la transición</span>
            <select
              value={program.bars}
              onChange={(e) => edit({ bars: Number(e.target.value) as Bars })}
              className="appearance-none rounded-full bg-black/80 py-1.5 pl-3.5 pr-8 text-xs font-bold text-white"
            >
              {BAR_OPTIONS.map((bars) => <option key={bars} value={bars}>{bars} barras</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2" />
          </label>
          <button type="button" aria-label="Retrasar B 10 ms" onClick={() => edit({ nudgeMs: Math.min(500, program.nudgeMs + 10) }, true)}
            className="grid h-8 w-8 place-items-center rounded-full bg-black/70"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>

      <TrackRow track={b} analysis={anaB} loading={analysisB.loading} badgeTone={compatible ? "good" : "plain"}
        extra={speedB !== 1 ? `${(speedB * 100).toFixed(1)} % durante la mezcla` : undefined} />

      <div className="mx-4 mt-3 grid grid-cols-3 divide-x divide-white/10 rounded-2xl border border-white/10 py-2">
        <LaneSelect label="Volumen" color="text-[#7fa6ff]" value={program.volume} options={CLASSIC_VOLUMES} onChange={(volume) => edit({ volume })} />
        <LaneSelect label="Ecualizador" color="text-[#e6b93c]" value={program.eq} options={EQ_OPTIONS} onChange={(eq) => edit({ eq })} />
        <LaneSelect label="Efectos" color="text-[#c793f2]" value={program.fx} options={FX_OPTIONS} onChange={(fx) => edit({ fx })} />
      </div>

      <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4 pb-[calc(env(safe-area-inset-bottom)+14px)]">
        <PresetChip active={program.preset === "custom"} label="Personalizada" onClick={() => edit({}, false)} />
        {CLASSIC_PRESETS.map((preset) => (
          <PresetChip
            key={preset.id}
            active={program.preset === preset.id}
            label={CLASSIC_PRESET_LABELS[preset.id] ?? preset.label}
            // «Auto» reinicia todo (como en Spotify); los demás conservan posición y ajuste fino.
            onClick={() => {
              const next = preset.id === "auto" ? autoProgram() : presetProgram(preset.id, program);
              setProgram(next);
            }}
          />
        ))}
        <PresetChip
          active={program.tempoMatch}
          label={program.tempoMatch ? "Tempo igualado" : "Tempo libre"}
          onClick={() => edit({ tempoMatch: !program.tempoMatch }, true)}
        />
      </div>

    </div>
  );
}

function LaneSelect<T extends string>({ label, color, value, options, onChange }: {
  label: string; color: string; value: T; options: { id: T; label: string; hint: string }[]; onChange: (value: T) => void;
}) {
  const current = options.find((option) => option.id === value);
  return (
    <label className="relative block px-2 text-center" title={current?.hint}>
      <span className={`block text-[11px] font-bold ${color}`}>{label}</span>
      <span className="mt-0.5 flex items-center justify-center gap-1 text-xs font-bold text-white">
        <span className="truncate">{current?.label}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        aria-label={label}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
  );
}

function PresetChip({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[48px] shrink-0 rounded-xl px-5 text-sm font-bold transition-colors ${active ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/15"}`}
    >
      {label}
    </button>
  );
}
