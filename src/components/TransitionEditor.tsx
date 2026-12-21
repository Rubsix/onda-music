"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, Play, Square } from "lucide-react";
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
  presetProgram,
  snapToGrid,
  tempoRatio,
  transitionLanes,
  type Bars,
  type TrackAnalysis,
  type TransitionProgram,
} from "@/lib/transitions";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";

/* ============================ Análisis (caché) ============================ */

const analysisCache = new Map<string, TrackAnalysis>();
const analysisInFlight = new Map<string, Promise<TrackAnalysis>>();

function loadAnalysis(track: Track, region: "start" | "end"): Promise<TrackAnalysis> {
  const id = `${region}|${track.key}`;
  const hit = analysisCache.get(id);
  if (hit) return Promise.resolve(hit);
  const pending = analysisInFlight.get(id);
  if (pending) return pending;
  const request = Onda.analyzeTrack({ track, region, backend: getBackendUrl() })
    .then((result) => { analysisCache.set(id, result); return result; })
    .finally(() => { analysisInFlight.delete(id); });
  analysisInFlight.set(id, request);
  return request;
}

/** Onda real, BPM, compás y tonalidad de una canción (solo Android: decodifica en nativo). */
export function useTrackAnalysis(track: Track | null, region: "start" | "end") {
  const id = track ? `${region}|${track.key}` : "";
  const [state, setState] = useState<{ id: string; data: TrackAnalysis | null; failed: boolean }>(
    () => ({ id, data: id ? analysisCache.get(id) ?? null : null, failed: false }),
  );
  useEffect(() => {
    if (!track || !isAndroid()) return;
    let alive = true;
    const cached = analysisCache.get(id);
    if (cached) { setState({ id, data: cached, failed: false }); return; }
    setState({ id, data: null, failed: false });
    loadAnalysis(track, region)
      .then((data) => { if (alive) setState({ id, data, failed: false }); })
      .catch(() => { if (alive) setState({ id, data: null, failed: true }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const current = state.id === id ? state : { data: null, failed: false };
  return { data: current.data, failed: current.failed, loading: Boolean(track) && isAndroid() && !current.data && !current.failed };
}

/* ============================== Utilidades ============================== */

const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

function peakAt(analysis: TrackAnalysis | null, fallback: number[], durationMs: number, ms: number): number {
  if (ms < 0 || ms > durationMs) return 0;
  if (analysis) {
    const index = Math.floor((ms - analysis.windowStartMs) / analysis.bucketMs);
    if (index >= 0 && index < analysis.peaks.length) return analysis.peaks[index] ?? 0;
  }
  const i = Math.max(0, Math.min(fallback.length - 1, Math.floor((ms / Math.max(1, durationMs)) * fallback.length)));
  return (fallback[i] ?? 0.4) * 0.7;
}

/** Corte de filtro (Hz) a 0..1 en escala logarítmica, para dibujarlo. */
const cutoffLevel = (hz: number) => (hz <= 0 ? 1 : Math.max(0, Math.min(1, Math.log(hz / 20) / Math.log(1000))));

const COLORS = { volume: "#5b8def", eq: "#e6b93c", fx: "#b06ee8", grid: "rgba(255,255,255,0.10)" };

/* ================================ Editor ================================ */

export interface TransitionEditorProps {
  a: Track;
  b: Track;
  initial: TransitionProgram | null;
  onCancel: () => void;
  /** Sin onSave (mezclador suelto) el editor solo previsualiza. */
  onSave?: (program: TransitionProgram) => void;
}

export default function TransitionEditor({ a, b, initial, onCancel, onSave }: TransitionEditorProps) {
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
  const speedB = program.tempoMatch ? tempoRatio(bpmA, bpmB) : 1;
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
    setProgram((current) => ({ ...current, ...patch, preset: keepPreset ? current.preset : "custom" }));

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
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const x = (x0 + (x1 - x0) * p).toFixed(1);
      const l = transitionLanes(program, p);
      const cmd = i ? "L" : "M";
      volA += `${cmd}${x} ${(1 - l.gainA) * 92 + 4} `;
      volB += `${cmd}${x} ${(1 - l.gainB) * 92 + 104} `;
      eqA += `${cmd}${x} ${(1 - l.lowA) * 92 + 4} `;
      eqB += `${cmd}${x} ${(1 - l.lowB) * 92 + 104} `;
      fxA += `${cmd}${x} ${(1 - cutoffLevel(l.lowpassA) * l.dryA) * 92 + 4} `;
      fxB += `${cmd}${x} ${(program.fx === "highpassIn" || program.fx === "filterSwap" ? cutoffLevel(l.highpassB) : 0) * 92 + 104} `;
    }
    return { waveA: pathA, waveB: pathB, grid: gridLines, lanes: { volA, volB, eqA, eqB, fxA, fxB, x0, x1 } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anaA, anaB, fallbackA, fallbackB, durationA, durationB, viewStart, viewSpan, outMs, inMs, speedB, transitionMs, program.volume, program.eq, program.fx, barMs]);

  const showEq = program.eq !== "none";
  const showFx = program.fx !== "none";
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
        <LaneSelect label="Volumen" color="text-[#7fa6ff]" value={program.volume} options={VOLUME_OPTIONS} onChange={(volume) => edit({ volume })} />
        <LaneSelect label="Ecualizador" color="text-[#e6b93c]" value={program.eq} options={EQ_OPTIONS} onChange={(eq) => edit({ eq })} />
        <LaneSelect label="Efectos" color="text-[#c793f2]" value={program.fx} options={FX_OPTIONS} onChange={(fx) => edit({ fx })} />
      </div>

      <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4 pb-[calc(env(safe-area-inset-bottom)+14px)]">
        <PresetChip active={program.preset === "custom"} label="Personalizada" onClick={() => edit({}, false)} />
        {TRANSITION_PRESETS.map((preset) => (
          <PresetChip
            key={preset.id}
            active={program.preset === preset.id}
            label={preset.id === "auto" ? "✦ Auto" : preset.label}
            // «Auto» reinicia todo (como en Spotify); los demás conservan posición y ajuste fino.
            onClick={() => setProgram(preset.id === "auto" ? autoProgram() : presetProgram(preset.id, program))}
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

function TrackRow({ track, analysis, loading, badgeTone, extra }: {
  track: Track; analysis: TrackAnalysis | null; loading: boolean; badgeTone: "good" | "plain"; extra?: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-1">
      <Cover src={track.image} alt="" className="h-12 w-12 rounded-md" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-bold">{track.title}</p>
        <p className="truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-bold tabular-nums">
          {loading ? <Loader2 className="ml-auto h-4 w-4 animate-spin text-sub" /> : analysis ? `${Math.round(analysis.bpm)} bpm` : "— bpm"}
        </p>
        <p className="mt-0.5 flex items-center justify-end gap-1.5 text-xs text-sub tabular-nums">
          {analysis?.camelot && (
            <span className={`rounded px-1 text-[11px] font-black ${badgeTone === "good" ? "bg-[#3a4bd8] text-white" : "bg-white/15 text-white"}`}
              title={`Tonalidad ${analysis.key}`}>
              {analysis.camelot}
            </span>
          )}
          {clock(track.durationMs)}
        </p>
        {extra && <p className="text-[11px] text-cyan-300">{extra}</p>}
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
