"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Minus, Play, Plus } from "lucide-react";
import { useDismiss } from "@/hooks/useDismiss";
import { Cover } from "@/components/ui";
import { camelotColor } from "@/hooks/useMixAnalyses";
import type { VolumeCurve } from "@/lib/transitions";
import type { Track } from "@/lib/types";

/** Hoja inferior del editor de transiciones (encima del editor, que va en z-90). */
export function MixSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useDismiss(true, onClose, 96);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[120] text-white" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 h-full w-full bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[82vh] w-full max-w-lg flex-col rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] pb-[max(env(safe-area-inset-bottom),1rem)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-white/25" aria-hidden="true" />
        <p className="shrink-0 px-6 pb-2 pt-4 text-base font-extrabold">{title}</p>
        <div className="min-h-0 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Lista de opciones con ✓ en la elegida (como en el Mix de Spotify). */
export function OptionList<T extends string | number>({ options, value, onPick }: {
  options: readonly { id: T; label: string; hint?: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <ul className="pb-2" role="listbox">
      {options.map((option) => {
        const on = option.id === value;
        return (
          <li key={String(option.id)}>
            <button
              type="button"
              role="option"
              aria-selected={on}
              onClick={() => onPick(option.id)}
              className="flex w-full items-center gap-4 px-6 py-3 text-left transition-colors hover:bg-white/5"
            >
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] font-bold ${on ? "text-green" : "text-white"}`}>{option.label}</span>
                {option.hint && <span className="mt-0.5 block text-xs leading-snug text-sub">{option.hint}</span>}
              </span>
              {on && <Check className="h-5 w-5 shrink-0 text-green" aria-hidden />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const CURVE_X = [30, 115, 200, 285, 370];
const LANE = { a: { top: 14, height: 84 }, b: { top: 122, height: 84 } } as const;

/**
 * Volumen a mano: cinco puntos por canción (inicio, ¼, ½, ¾ y final de la transición).
 * Se arrastran arriba y abajo; A es la línea de arriba y B la de abajo.
 */
export function CurveEditor({ curve, onChange }: { curve: VolumeCurve; onChange: (curve: VolumeCurve) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ lane: "a" | "b"; index: number } | null>(null);

  const toSvg = (event: React.PointerEvent) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return { x: ((event.clientX - rect.left) / rect.width) * 400, y: ((event.clientY - rect.top) / rect.height) * 220 };
  };
  const setPoint = (lane: "a" | "b", index: number, y: number) => {
    const { top, height } = LANE[lane];
    const value = Math.round(Math.max(0, Math.min(1, 1 - (y - top) / height)) * 100) / 100;
    const points = [...curve[lane]];
    points[index] = value;
    onChange({ ...curve, [lane]: points });
  };
  const onDown = (event: React.PointerEvent<SVGSVGElement>) => {
    const p = toSvg(event);
    if (!p) return;
    const lane = p.y < 110 ? "a" : "b";
    let index = 0;
    for (let i = 1; i < CURVE_X.length; i++) if (Math.abs(CURVE_X[i]! - p.x) < Math.abs(CURVE_X[index]! - p.x)) index = i;
    svg.current?.setPointerCapture?.(event.pointerId);
    drag.current = { lane, index };
    setPoint(lane, index, p.y);
  };
  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    const p = d && toSvg(event);
    if (d && p) setPoint(d.lane, d.index, p.y);
  };
  const onUp = () => { drag.current = null; };

  const path = (lane: "a" | "b") => curve[lane]
    .map((v, i) => `${i ? "L" : "M"}${CURVE_X[i]} ${LANE[lane].top + (1 - v) * LANE[lane].height}`)
    .join(" ");

  return (
    <div className="px-6 pb-3">
      <svg
        ref={svg}
        viewBox="0 0 400 220"
        className="h-48 w-full touch-none select-none rounded-xl bg-black/40"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        role="group"
        aria-label="Arrastra los puntos para dibujar el volumen: arriba la canción que sale, abajo la que entra"
      >
        <line x1={0} x2={400} y1={110} y2={110} stroke="rgba(255,255,255,0.12)" />
        <text x={8} y={26} fill="rgba(255,255,255,0.55)" fontSize={12} fontWeight={700}>A</text>
        <text x={8} y={134} fill="rgba(255,255,255,0.55)" fontSize={12} fontWeight={700}>B</text>
        {(["a", "b"] as const).map((lane) => (
          <g key={lane}>
            <path d={path(lane)} stroke="#5b8def" strokeWidth={3} fill="none" />
            {curve[lane].map((v, i) => (
              <circle key={i} cx={CURVE_X[i]} cy={LANE[lane].top + (1 - v) * LANE[lane].height} r={9} fill="#fff" stroke="#5b8def" strokeWidth={3} />
            ))}
          </g>
        ))}
      </svg>
      <p className="mt-2 text-xs text-sub">Arriba suena la canción que sale; abajo, la que entra. Cada punto es un momento de la transición.</p>
    </div>
  );
}

/** Velocidad de la canción que entra, de −30 % a +30 %. */
export function SpeedControl({ pct, onChange }: { pct: number; onChange: (pct: number) => void }) {
  const set = (value: number) => onChange(Math.max(-30, Math.min(30, Math.round(value))));
  const label = `${pct > 0 ? "+" : ""}${pct} %`;
  return (
    <div className="px-6 pb-4">
      <div className="flex items-center justify-center gap-5 py-2">
        <button type="button" aria-label="Más lenta" onClick={() => set(pct - 1)} className="tap relative grid h-12 w-12 place-items-center rounded-full bg-white/10"><Minus className="h-5 w-5" /></button>
        <output className="w-28 text-center text-3xl font-black tabular-nums" aria-live="polite">{label}</output>
        <button type="button" aria-label="Más rápida" onClick={() => set(pct + 1)} className="tap relative grid h-12 w-12 place-items-center rounded-full bg-white/10"><Plus className="h-5 w-5" /></button>
      </div>
      <input
        type="range"
        min={-30}
        max={30}
        step={1}
        value={pct}
        onChange={(event) => set(Number(event.target.value))}
        aria-label="Velocidad de la canción"
        className="mt-2 w-full accent-[#1ed760]"
      />
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {[-10, -5, 0, 5, 10].map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => set(value)}
            aria-pressed={pct === value}
            className={`min-h-[40px] rounded-full px-4 text-sm font-bold ${pct === value ? "bg-white text-black" : "bg-white/10 text-white"}`}
          >
            {value === 0 ? "Normal" : `${value > 0 ? "+" : ""}${value} %`}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-sub">Solo durante la transición. Con el beatmatching activado, la velocidad se ajusta sola al tempo de la otra canción.</p>
    </div>
  );
}

/* ============================ Rueda Camelot ============================ */

const CAMELOT_KEYS: Record<string, string> = {
  "1A": "La♭ menor", "1B": "Si mayor", "2A": "Mi♭ menor", "2B": "Fa♯ mayor", "3A": "Si♭ menor", "3B": "Re♭ mayor",
  "4A": "Fa menor", "4B": "La♭ mayor", "5A": "Do menor", "5B": "Mi♭ mayor", "6A": "Sol menor", "6B": "Si♭ mayor",
  "7A": "Re menor", "7B": "Fa mayor", "8A": "La menor", "8B": "Do mayor", "9A": "Mi menor", "9B": "Sol mayor",
  "10A": "Si menor", "10B": "Re mayor", "11A": "Fa♯ menor", "11B": "La mayor", "12A": "Do♯ menor", "12B": "Mi mayor",
};

/** Nombre de la tonalidad de una clave Camelot (8A → La menor). */
export const camelotKeyName = (camelot: string) => CAMELOT_KEYS[camelot.toUpperCase()] ?? "";

/** Qué es la rueda Camelot y qué tonalidades combinan, con las de la transición marcadas. */
export function CamelotWheelSheet({ onClose, highlight = [] }: { onClose: () => void; highlight?: (string | undefined)[] }) {
  const marked = new Set(highlight.filter(Boolean).map((key) => key!.toUpperCase()));
  const cell = (hour: number, ring: "A" | "B") => {
    const key = `${hour}${ring}`;
    const [r0, r1] = ring === "B" ? [118, 160] : [74, 116];
    const a0 = ((hour - 1) * 30 - 105) * (Math.PI / 180), a1 = (hour * 30 - 105) * (Math.PI / 180);
    const pt = (r: number, ang: number) => `${(170 + r * Math.cos(ang)).toFixed(1)} ${(170 + r * Math.sin(ang)).toFixed(1)}`;
    const mid = (a0 + a1) / 2, rm = (r0 + r1) / 2;
    const on = marked.has(key);
    return (
      <g key={key}>
        <path d={`M${pt(r0, a0)} L${pt(r1, a0)} A${r1} ${r1} 0 0 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 0 0 ${pt(r0, a0)} Z`}
          fill={camelotColor(key)} opacity={marked.size && !on ? 0.45 : 1} stroke={on ? "#fff" : "#1f1f1f"} strokeWidth={on ? 4 : 2} />
        <text x={170 + rm * Math.cos(mid)} y={170 + rm * Math.sin(mid) + 5} textAnchor="middle" fontSize={14} fontWeight={800} fill="#fff">{key}</text>
      </g>
    );
  };
  return (
    <MixSheet title="Rueda Camelot" onClose={onClose}>
      <div className="px-6 pb-4">
        <svg viewBox="0 0 340 340" className="mx-auto h-64 w-64" role="img" aria-label="Rueda Camelot: 12 números; A son tonalidades menores y B mayores">
          {Array.from({ length: 12 }, (_, i) => cell(i + 1, "B"))}
          {Array.from({ length: 12 }, (_, i) => cell(i + 1, "A"))}
          <text x={170} y={166} textAnchor="middle" fontSize={13} fill="rgba(255,255,255,0.7)">A menor</text>
          <text x={170} y={184} textAnchor="middle" fontSize={13} fill="rgba(255,255,255,0.7)">B mayor</text>
        </svg>
        <p className="mt-3 text-sm leading-relaxed text-white/85">
          Cada tonalidad tiene un número del 1 al 12 y una letra: <b>A</b> para las menores y <b>B</b> para las mayores.
          Dos canciones combinan si tienen la misma clave, el número de al lado (8A con 7A o 9A) o el mismo número con la otra letra (8A con 8B).
        </p>
        {marked.size > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {[...marked].map((key) => (
              <li key={key} className="flex items-center gap-2">
                <span className="rounded px-1.5 text-xs font-black" style={{ backgroundColor: camelotColor(key) }}>{key}</span>
                <span className="text-sub">{camelotKeyName(key)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </MixSheet>
  );
}

/* ====================== Velocidad de la canción entera ====================== */

/**
 * «Cambiar velocidad de la canción»: toda la canción suena así en el Mix de la playlist.
 * Muestra el BPM resultante, la canción anterior como referencia y deja escucharla.
 */
export function SongSpeedSheet({ track, bpm, initialPct, previous, onListen, listening, onCancel, onSave }: {
  track: Track;
  bpm?: number;
  initialPct: number;
  previous?: { track: Track; bpm?: number; pct: number } | null;
  onListen?: (pct: number) => void;
  listening?: boolean;
  onCancel: () => void;
  onSave: (pct: number) => void;
}) {
  const [pct, setPct] = useState(() => Math.max(-30, Math.min(30, Math.round(initialPct))));
  const set = (value: number) => setPct(Math.max(-30, Math.min(30, Math.round(value))));
  const bpmNow = bpm ? bpm * (1 + pct / 100) : null;
  const prevBpm = previous?.bpm ? previous.bpm * (1 + previous.pct / 100) : null;
  return (
    <MixSheet title="Cambiar velocidad de la canción" onClose={onCancel}>
      <div className="px-6 pb-2">
        <div className="flex items-center gap-3">
          <Cover src={track.image} alt="" className="h-11 w-11 rounded" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{track.title}</p>
            <p className="truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</p>
          </div>
        </div>
        <div className="mt-4 text-center">
          <output className="block text-5xl font-black tabular-nums" aria-live="polite">{bpmNow ? Math.round(bpmNow) : "—"}</output>
          <p className="text-xs font-bold text-sub">BPM{bpm ? ` · original ${Math.round(bpm)}` : " · sin analizar todavía"}</p>
          <p className={`mt-1 text-lg font-black tabular-nums ${pct ? "text-green" : "text-white/70"}`}>{pct > 0 ? "+" : ""}{pct} %</p>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" aria-label="Más lenta" onClick={() => set(pct - 1)} className="tap relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10"><Minus className="h-5 w-5" /></button>
          <div className="relative flex-1">
            {/* Regla: una marca por cada 5 % */}
            <div className="pointer-events-none absolute inset-x-1.5 top-1/2 flex -translate-y-1/2 justify-between" aria-hidden>
              {Array.from({ length: 13 }, (_, i) => (
                <span key={i} className={`w-px ${i === 6 ? "h-5 bg-white" : i % 2 ? "h-2 bg-white/30" : "h-3.5 bg-white/50"}`} />
              ))}
            </div>
            <input type="range" min={-30} max={30} step={1} value={pct} onChange={(event) => set(Number(event.target.value))}
              aria-label="Velocidad de la canción" className="relative w-full accent-[#1ed760]" />
          </div>
          <button type="button" aria-label="Más rápida" onClick={() => set(pct + 1)} className="tap relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10"><Plus className="h-5 w-5" /></button>
        </div>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {[-30, -10, -5, 0, 5, 10, 30].map((value) => (
            <button key={value} type="button" onClick={() => set(value)} aria-pressed={pct === value}
              className={`min-h-[36px] rounded-full px-3 text-xs font-bold ${pct === value ? "bg-white text-black" : "bg-white/10 text-white"}`}>
              {value === 0 ? "Original" : `${value > 0 ? "+" : ""}${value} %`}
            </button>
          ))}
        </div>
        {previous && (
          <div className="mt-4 flex items-center gap-3 rounded-xl bg-white/5 p-3">
            <Cover src={previous.track.image} alt="" className="h-9 w-9 rounded" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-bold uppercase tracking-wide text-sub">Canción anterior</p>
              <p className="truncate text-sm font-bold">{previous.track.title}</p>
            </div>
            <p className="shrink-0 text-sm font-black tabular-nums">{prevBpm ? `${Math.round(prevBpm)} bpm` : "— bpm"}</p>
          </div>
        )}
        <p className="mt-3 text-xs text-sub">La canción entera suena a esta velocidad cuando la playlist tiene el Mix activado.</p>
        {onListen && (
          <button type="button" onClick={() => onListen(pct)}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-white/30 text-sm font-bold">
            {listening ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-white" />} Escuchar
          </button>
        )}
        <div className="mt-3 flex gap-2 pb-2">
          <button type="button" onClick={onCancel} className="min-h-[44px] flex-1 rounded-full bg-white/10 text-sm font-bold">Cancelar</button>
          <button type="button" onClick={() => onSave(pct)} className="min-h-[44px] flex-1 rounded-full bg-white text-sm font-black text-black">Guardar</button>
        </div>
      </div>
    </MixSheet>
  );
}
