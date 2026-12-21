"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Minus, Plus } from "lucide-react";
import { useDismiss } from "@/hooks/useDismiss";
import type { VolumeCurve } from "@/lib/transitions";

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
        <button type="button" aria-label="Más lenta" onClick={() => set(pct - 1)} className="tap grid h-12 w-12 place-items-center rounded-full bg-white/10"><Minus className="h-5 w-5" /></button>
        <output className="w-28 text-center text-3xl font-black tabular-nums" aria-live="polite">{label}</output>
        <button type="button" aria-label="Más rápida" onClick={() => set(pct + 1)} className="tap grid h-12 w-12 place-items-center rounded-full bg-white/10"><Plus className="h-5 w-5" /></button>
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
