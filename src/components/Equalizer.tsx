"use client";

import { isNeutralTone, NEUTRAL_TONE, setToneShaping, TONE_LIMITS, TONE_PRESETS, tonePresetOf, useToneShaping } from "@/lib/tone-shaping";
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  EQ_BANDS,
  EQ_MAX,
  EQ_MIN,
  EQ_PRESETS,
  MAX_CUSTOM_EQ,
  clamp,
  deleteCustomEQ,
  eqResponseDb,
  presetOf,
  saveCustomEQ,
  useCustomEQs,
  useEqualizer,
} from "@/lib/equalizer";
import { REVERB_PREDELAY_MAX_MS, REVERB_TYPES, useReverb } from "@/lib/reverb";
import { CREATIVE_FX_TYPES, useCreativeFx } from "@/lib/creative-fx";
import {
  SPATIAL_8D_PATHS,
  SPATIAL_8D_STYLES,
  SPATIAL_MAX_CYCLE,
  SPATIAL_MIN_CYCLE,
  useSpatial8D,
} from "@/lib/spatial-audio";
import { isAndroid } from "@/lib/native";
import { Chip } from "@/components/ui";
import { usePlayerControls } from "@/hooks/player";

/* ------------------------- deslizador vertical ---------------------------- */

function BandSlider({
  index,
  value,
  disabled,
  onChange,
}: {
  index: number;
  value: number;
  disabled: boolean;
  onChange: (db: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const band = EQ_BANDS[index];

  const setFromClientY = (clientY: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const ratio = 1 - Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    onChange(clamp(EQ_MIN + ratio * (EQ_MAX - EQ_MIN)));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setFromClientY(e.clientY);
    const move = (ev: PointerEvent) => setFromClientY(ev.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const step = e.shiftKey ? 3 : 1;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      onChange(value + step);
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      onChange(value - step);
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(EQ_MIN);
    } else if (e.key === "End") {
      e.preventDefault();
      onChange(EQ_MAX);
    } else if (e.key === "0") {
      e.preventDefault();
      onChange(0);
    }
  };

  const pct = ((value - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
  const top = value >= 0;
  const fillTop = top ? 50 - (pct - 50) : 50;
  const fillH = Math.abs(pct - 50);

  return (
    <div className="flex flex-col items-center gap-1.5">
      <span
        className={`text-[10px] font-bold tabular-nums ${value === 0 ? "text-dim" : "text-green"}`}
        aria-hidden
      >
        {value > 0 ? `+${value}` : value}
      </span>
      <div
        ref={ref}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${band.label} hercios`}
        aria-valuemin={EQ_MIN}
        aria-valuemax={EQ_MAX}
        aria-valuenow={value}
        aria-disabled={disabled}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onDoubleClick={() => !disabled && onChange(0)}
        className="relative h-32 w-10 cursor-pointer touch-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-green"
      >
        {/* riel */}
        <div className="absolute left-1/2 top-1 h-[calc(100%-8px)] w-1 -translate-x-1/2 rounded-full bg-white/15" />
        {/* relleno desde el centro */}
        {fillH > 0 && (
          <div
            className={`absolute left-1/2 w-1 -translate-x-1/2 rounded-full ${disabled ? "bg-sub/50" : "bg-green"}`}
            style={{ top: `calc(${4 + (fillTop / 100) * (128 - 8)}px)`, height: `${(fillH / 100) * (128 - 8)}px` }}
          />
        )}
        {/* detente central */}
        <div className="absolute left-1/2 top-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 bg-white/40" />
        {/* perilla */}
        <div
          className={`absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_2px_8px_rgba(0,0,0,0.6)] transition-colors ${disabled ? "bg-sub" : "bg-white"}`}
          style={{ top: `calc(${4 + ((100 - pct) / 100) * (128 - 8)}px)` }}
        />
      </div>
      <span className="text-[10px] font-semibold tabular-nums text-sub">{band.label}</span>
    </div>
  );
}

/* ----------------------------- curva del sonido ----------------------------- */

const CURVE_W = 260, CURVE_H = 72, CURVE_DB = 12;
const curveX = (freq: number) => (Math.log10(freq / 20) / Math.log10(20000 / 20)) * CURVE_W;
const curveY = (db: number) => CURVE_H / 2 - (Math.max(-CURVE_DB, Math.min(CURVE_DB, db)) / CURVE_DB) * (CURVE_H / 2 - 3);

/** Cómo queda el sonido con las bandas actuales: graves a la izquierda, agudos a la derecha. */
function EqCurve({ gains, preamp, enabled }: { gains: number[]; preamp: number; enabled: boolean }) {
  const points: string[] = [];
  for (let i = 0; i <= 64; i++) {
    const freq = 20 * Math.pow(1000, i / 64);
    points.push(`${curveX(freq).toFixed(1)},${curveY(enabled ? eqResponseDb(gains, freq, preamp) : 0).toFixed(1)}`);
  }
  const line = points.join(" ");
  return (
    <svg viewBox={`0 0 ${CURVE_W} ${CURVE_H}`} className="mb-2 h-[72px] w-full" role="img" aria-label="Curva del ecualizador">
      <line x1={0} x2={CURVE_W} y1={CURVE_H / 2} y2={CURVE_H / 2} stroke="rgba(255,255,255,0.15)" strokeDasharray="3 3" />
      {[100, 1000, 10000].map((freq) => (
        <line key={freq} x1={curveX(freq)} x2={curveX(freq)} y1={0} y2={CURVE_H} stroke="rgba(255,255,255,0.06)" />
      ))}
      <polygon points={`0,${CURVE_H / 2} ${line} ${CURVE_W},${CURVE_H / 2}`} fill={enabled ? "rgba(30,215,96,0.14)" : "rgba(255,255,255,0.05)"} />
      <polyline points={line} fill="none" stroke={enabled ? "#1ed760" : "rgba(255,255,255,0.3)"} strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
}

/** «Mis ajustes»: guardar las bandas actuales con un nombre y volver a ellas con un toque. */
function CustomEqRow({ active, gains }: { active: string | null; gains: number[] }) {
  const customs = useCustomEQs();
  const eq = useEqualizer();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = () => {
    if (!saveCustomEQ(name, gains)) { setError("Usa otro nombre: ese es de un estilo de ONDA."); return; }
    setNaming(false); setName(""); setError(null);
  };
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {customs.map((item) => (
          <span key={item.name} className="inline-flex items-center">
            <Chip active={active === item.name} onClick={() => eq.applyGains(item.gains)}>
              ★ {item.name}
            </Chip>
            <button type="button" aria-label={`Borrar ${item.name}`} onClick={() => deleteCustomEQ(item.name)} className="-ml-1 px-1 text-xs text-sub hover:text-white">×</button>
          </span>
        ))}
        {!naming && active === null && (
          <button type="button" onClick={() => setNaming(true)} className="rounded-full border border-dashed border-white/25 px-3 py-1 text-[11px] font-bold text-sub hover:text-white">
            + Guardar mi ajuste
          </button>
        )}
      </div>
      {naming && (
        <form className="mt-2 flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); save(); }}>
          <input autoFocus value={name} maxLength={24} onChange={(event) => setName(event.target.value)} placeholder="Nombre, p. ej. Carro"
            className="min-w-0 flex-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs text-white outline-none placeholder:text-sub/60 focus:ring-1 focus:ring-green" aria-label="Nombre del ajuste" />
          <button type="submit" disabled={!name.trim()} className="rounded-lg bg-green px-3 py-1.5 text-xs font-extrabold text-black disabled:opacity-40">Guardar</button>
          <button type="button" onClick={() => { setNaming(false); setError(null); }} className="px-1.5 text-xs font-bold text-sub">Cancelar</button>
        </form>
      )}
      {error && <p className="mt-1 text-[10px] text-red-300">{error}</p>}
      {naming && customs.length >= MAX_CUSTOM_EQ && <p className="mt-1 text-[10px] text-sub/70">Caben {MAX_CUSTOM_EQ}: el más antiguo se reemplaza.</p>}
    </div>
  );
}

/** Cuántos efectos están cambiando el sonido y un botón para volver al sonido original. */
function ResetAllEffects() {
  const eq = useEqualizer();
  const tone = useToneShaping();
  const reverb = useReverb();
  const fx = useCreativeFx();
  const spatial = useSpatial8D();
  const active = [
    eq.enabled && (presetOf(eq.gains) !== "Plano" || eq.preamp !== 0) ? "Ecualizador" : null,
    !isNeutralTone(tone) ? "Carácter" : null,
    isAndroid() && reverb.type !== "off" ? "Reverb" : null,
    isAndroid() && fx.type !== "off" ? CREATIVE_FX_TYPES.find((item) => item.id === fx.type)?.label ?? "Efecto" : null,
    isAndroid() && (spatial.enabled || spatial.realism) ? "8D" : null,
  ].filter((item): item is string => Boolean(item));
  if (!active.length) return null;
  const resetAll = () => {
    eq.reset();
    setToneShaping(NEUTRAL_TONE);
    reverb.setType("off");
    fx.setType("off");
    spatial.setEnabled(false);
    spatial.setRealism(false);
  };
  return (
    <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-green/10 px-3 py-2">
      <p className="min-w-0 text-[11px] font-bold text-green">
        Activo: {active.join(" · ")}
      </p>
      <button type="button" onClick={resetAll} className="shrink-0 rounded-full bg-white/10 px-3 py-1 text-[11px] font-extrabold text-white hover:bg-white/20">
        Restablecer todo
      </button>
    </div>
  );
}

/* ------------------------------ panel común ------------------------------- */

export function EqualizerPanel() {
  const eq = useEqualizer();
  const active = presetOf(eq.gains);
  const { engineNow } = usePlayerControls();
  // En Android el motor es «native»: antes el aviso decía «En espera» aunque el ecualizador sonaba.
  const live = engineNow === "html" || engineNow === "native";

  if (!eq.supported) {
    return (
      <p className="py-4 text-center text-xs text-sub">
        Este navegador no soporta ecualizador (sin WebAudio).
      </p>
    );
  }

  return (
    <div>
      <ResetAllEffects />
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs font-extrabold uppercase tracking-wider text-sub">Ecualizador</p>
        <button
          type="button"
          role="switch"
          aria-checked={eq.enabled}
          aria-label="Activar ecualizador"
          onClick={() => eq.setEnabled(!eq.enabled)}
          className={`tap relative h-6 w-11 shrink-0 rounded-full transition-colors ${eq.enabled ? "bg-green" : "bg-white/20"}`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${eq.enabled ? "left-[22px]" : "left-0.5"}`}
          />
        </button>
      </div>

      <p className={`mb-3 flex items-center gap-1.5 text-[11px] font-bold ${live ? "text-green" : "text-sub"}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-green" : "bg-sub/50"}`} />
        {live ? "Activo en esta reproducción" : "En espera · el modo clásico de YouTube no admite efectos"}
      </p>

      <EqCurve gains={eq.gains} preamp={eq.preamp} enabled={eq.enabled} />

      <div className={`flex items-start justify-between gap-1 ${eq.enabled ? "" : "opacity-40 saturate-0"}`}>
        {EQ_BANDS.map((b, i) => (
          <BandSlider
            key={b.freq}
            index={i}
            value={eq.gains[i] ?? 0}
            disabled={!eq.enabled}
            onChange={(db) => eq.setBand(i, db)}
          />
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {Object.keys(EQ_PRESETS).map((name) => (
          <Chip key={name} active={active === name} onClick={() => eq.applyPreset(name)}>
            {name}
          </Chip>
        ))}
      </div>
      <CustomEqRow active={active} gains={eq.gains} />

      <div className="mt-3 flex items-center gap-2">
        <span className="w-7 shrink-0 text-[10px] font-bold text-sub">PRE</span>
        <input
          type="range"
          min={EQ_MIN}
          max={EQ_MAX}
          step={0.5}
          value={eq.preamp}
          disabled={!eq.enabled}
          onChange={(e) => eq.setPreamp(Number(e.target.value))}
          className="onda-range flex-1"
          aria-label="Preamplificador"
        />
        <span className="w-8 shrink-0 text-right text-[10px] font-bold tabular-nums text-green">
          {eq.preamp > 0 ? `+${eq.preamp}` : eq.preamp}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold text-white">Refuerzo de volumen · +3 dB</p>
          <p className="text-[10px] leading-snug text-sub/80">
            Suma un refuerzo fijo al preamplificador; no analiza ni iguala cada canción. Si notas saturación, desactívalo o baja PRE.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={eq.normalize}
          aria-label="Activar refuerzo fijo de volumen de +3 dB"
          onClick={() => eq.setNormalize(!eq.normalize)}
          className={`tap relative h-6 w-11 shrink-0 rounded-full transition-colors ${eq.normalize ? "bg-green" : "bg-white/20"}`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${eq.normalize ? "left-[22px]" : "left-0.5"}`}
          />
        </button>
      </div>

      <p className="mt-3 text-[10px] leading-relaxed text-sub/60">
        PRE y el refuerzo cambian la señal antes de la salida; el volumen maestro de la barra solo controla el nivel final. En Android, si las bandas realzadas o PRE distorsionan, reduce su ganancia. Doble clic centra una banda.
      </p>

      <ToneShapingCard />
      {isAndroid() && <ReverbCard />}
      {isAndroid() && <CreativeFxCard />}
      {isAndroid() && <Spatial8DCard />}
    </div>
  );
}

function EffectRange({
  label,
  value,
  min = 0,
  max,
  step,
  disabled,
  ariaLabel,
  suffix = "%",
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  step: number;
  disabled: boolean;
  ariaLabel: string;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div className={`mt-2 flex items-center gap-2 ${disabled ? "opacity-40" : ""}`}>
      <span className="w-20 shrink-0 text-[10px] font-bold text-sub">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="onda-range flex-1"
        aria-label={ariaLabel}
      />
      <span className="w-11 shrink-0 text-right text-[10px] font-bold tabular-nums text-green">
        {value}{suffix}
      </span>
    </div>
  );
}

function ToneShapingCard() {
  const tone = useToneShaping();
  const preset = tonePresetOf(tone);
  const widthLabel = tone.width === 0 ? "Mono" : `${Math.round(tone.width * 100)}`;
  const balanceLabel = tone.balance === 0 ? "Centro" : `${tone.balance < 0 ? "I" : "D"} ${Math.round(Math.abs(tone.balance) * 100)}`;
  return (
    <section className="mt-3 rounded-xl bg-white/[0.04] px-3 py-3" aria-label="Carácter del sonido">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-extrabold text-white">Carácter del sonido</p>
          <p className="text-[10px] leading-snug text-sub/80">Ajustes rápidos sin tocar las bandas. Un limitador evita que los realces distorsionen.</p>
        </div>
        {!isNeutralTone(tone) && (
          <button type="button" onClick={() => setToneShaping(NEUTRAL_TONE)} className="shrink-0 text-[10px] font-bold text-sub hover:text-white">
            Restablecer
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Estilos de sonido">
        {TONE_PRESETS.map((item) => (
          <Chip key={item.id} active={preset === item.id} onClick={() => setToneShaping(item.tone)}>
            {item.label}
          </Chip>
        ))}
      </div>
      <EffectRange label="Graves" value={tone.bassDb} max={TONE_LIMITS.bassDb} step={0.5} suffix=" dB" disabled={false} ariaLabel="Refuerzo de graves" onChange={(bassDb) => setToneShaping({ bassDb })} />
      <EffectRange label="Voces" value={tone.presenceDb} max={TONE_LIMITS.presenceDb} step={0.5} suffix=" dB" disabled={false} ariaLabel="Claridad de voces" onChange={(presenceDb) => setToneShaping({ presenceDb })} />
      <EffectRange label="Brillo" value={tone.trebleDb} max={TONE_LIMITS.trebleDb} step={0.5} suffix=" dB" disabled={false} ariaLabel="Brillo de los agudos" onChange={(trebleDb) => setToneShaping({ trebleDb })} />
      <EffectRange label="Quitar voz" value={Math.round(tone.vocalCut * 100)} max={100} step={5} disabled={false} ariaLabel="Quitar voz, modo karaoke" onChange={(value) => setToneShaping({ vocalCut: value / 100 })} />
      {tone.vocalCut > 0 && (
        <p className="mt-1 text-[10px] leading-snug text-sub/70">Funciona mejor con canciones de estudio, donde la voz va al centro. En grabaciones en vivo o muy anchas, la voz puede quedar parcialmente.</p>
      )}
      <div className="mt-2 flex items-center gap-2">
        <span className="w-20 shrink-0 text-[10px] font-bold text-sub">Amplitud</span>
        <input type="range" min={0} max={TONE_LIMITS.width} step={0.05} value={tone.width} onChange={(e) => setToneShaping({ width: Number(e.target.value) })} onDoubleClick={() => setToneShaping({ width: 1 })} className="onda-range flex-1" aria-label="Amplitud estéreo" />
        <span className="w-11 shrink-0 text-right text-[10px] font-bold tabular-nums text-green">{widthLabel}</span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <span className="w-20 shrink-0 text-[10px] font-bold text-sub">Balance</span>
        <input type="range" min={-1} max={1} step={0.05} value={tone.balance} onChange={(e) => setToneShaping({ balance: Number(e.target.value) })} onDoubleClick={() => setToneShaping({ balance: 0 })} className="onda-range flex-1" aria-label="Balance izquierda derecha" />
        <span className="w-11 shrink-0 text-right text-[10px] font-bold tabular-nums text-green">{balanceLabel}</span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold text-white">Volumen parejo</p>
          <p className="text-[10px] leading-snug text-sub/80">Sube las partes bajas y suaviza las fuertes. Ideal de noche o con ruido alrededor.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tone.leveler}
          aria-label="Volumen parejo"
          onClick={() => setToneShaping({ leveler: !tone.leveler })}
          className={`tap relative h-6 w-11 shrink-0 rounded-full transition-colors ${tone.leveler ? "bg-green" : "bg-white/20"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${tone.leveler ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
    </section>
  );
}

function ReverbCard() {
  const reverb = useReverb();
  const enabled = reverb.type !== "off";
  return (
    <section className="mt-3 rounded-xl bg-white/[0.04] px-3 py-3" aria-label="Reverb">
      <div className="mb-2">
        <p className="text-[11px] font-extrabold text-white">Reverb</p>
        <p className="text-[10px] leading-snug text-sub/80">Añade espacio y cola al sonido. Elige el carácter de la sala.</p>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de reverb">
        {REVERB_TYPES.map((preset) => (
          <Chip key={preset.id} active={reverb.type === preset.id} onClick={() => reverb.setType(preset.id)}>
            {preset.label}
          </Chip>
        ))}
      </div>
      <div className="mt-2">
        <EffectRange label="Intensidad" value={Math.round(reverb.amount * 100)} max={100} step={1} disabled={!enabled}
          ariaLabel="Intensidad del reverb" onChange={(value) => reverb.setAmount(value / 100)} />
        <EffectRange label="Cola" value={Math.round(reverb.decay * 100)} max={100} step={1} disabled={!enabled}
          ariaLabel="Duración de la cola del reverb" onChange={(value) => reverb.setDecay(value / 100)} />
        <EffectRange label="Pre-delay" value={Math.round(reverb.preDelayMs / 5) * 5} max={REVERB_PREDELAY_MAX_MS} step={5} disabled={!enabled}
          ariaLabel="Pre-delay del reverb en milisegundos" suffix=" ms" onChange={(value) => reverb.setPreDelay(value)} />
        <EffectRange label="Brillo de cola" value={Math.round(reverb.brightness * 100)} max={100} step={1} disabled={!enabled}
          ariaLabel="Brillo de la cola del reverb" onChange={(value) => reverb.setBrightness(value / 100)} />
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-sub/60">
        El sonido original permanece. Puedes combinar esta cola con el paneo y la habitación realista de 8D; ajusta las intensidades a tu gusto.
      </p>
    </section>
  );
}

function CreativeFxCard() {
  const fx = useCreativeFx();
  const enabled = fx.type !== "off";
  return (
    <section className="mt-3 rounded-xl bg-white/[0.04] px-3 py-3" aria-label="Efectos creativos">
      <div className="mb-2">
        <p className="text-[11px] font-extrabold text-white">Efectos creativos</p>
        <p className="text-[10px] leading-snug text-sub/80">Procesamiento en tiempo real. Elige un carácter y ajusta su intensidad.</p>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de efecto creativo">
        {CREATIVE_FX_TYPES.map((preset) => (
          <Chip key={preset.id} active={fx.type === preset.id} onClick={() => fx.setType(preset.id)}>
            {preset.label}
          </Chip>
        ))}
      </div>
      <div className={`mt-3 flex items-center gap-2 ${enabled ? "" : "opacity-40"}`}>
        <span className="w-16 shrink-0 text-[10px] font-bold text-sub">Intensidad</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(fx.amount * 100)}
          disabled={!enabled}
          onChange={(event) => fx.setAmount(Number(event.target.value) / 100)}
          className="onda-range flex-1"
          aria-label="Intensidad del efecto creativo"
        />
        <span className="w-10 shrink-0 text-right text-[10px] font-bold tabular-nums text-green">
          {Math.round(fx.amount * 100)}%
        </span>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-sub/60">{CREATIVE_FX_TYPES.find((item) => item.id === fx.type)?.description ?? ""}</p>
    </section>
  );
}

/* ---------------------------- efecto 8D (nativo) --------------------------- */

function Spatial8DCard() {
  const spatial = useSpatial8D();
  return (
    <section className="mt-3 rounded-xl bg-white/[0.04] px-3 py-3" aria-label="Audio 8D">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold text-white">Paneo espacial 8D</p>
          <p className="mt-0.5 text-[10px] leading-snug text-sub/80">
            Giro estéreo simulado; no es HRTF ni seguimiento de cabeza. Recomendado con audífonos.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={spatial.enabled}
          aria-label="Activar audio 8D"
          onClick={() => spatial.setEnabled(!spatial.enabled)}
          className={`tap relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors ${spatial.enabled ? "bg-green" : "bg-white/20"}`}
        >
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${spatial.enabled ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>

      <div className="mt-3">
        <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-sub">Recorrido</p>
        <div className={`flex flex-wrap gap-1.5 ${spatial.enabled ? "" : "opacity-40"}`} role="group" aria-label="Recorrido del sonido">
          {SPATIAL_8D_PATHS.map((path) => (
            <Chip key={path.id} active={spatial.path === path.id} onClick={() => spatial.setPath(path.id)}>
              {path.label}
            </Chip>
          ))}
        </div>
        <p className="mt-1 text-[10px] text-sub/70">{SPATIAL_8D_PATHS.find((path) => path.id === spatial.path)?.description}</p>
      </div>

      <div className="mt-3">
        <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-sub">Estilo del giro</p>
        <div className={`flex flex-wrap gap-1.5 ${spatial.enabled ? "" : "opacity-40"}`} role="group" aria-label="Estilo del efecto 8D">
          {SPATIAL_8D_STYLES.map((style) => (
            <Chip key={style.id} active={spatial.style === style.id} onClick={() => spatial.applyStyle(style.id)}>
              {style.label}
            </Chip>
          ))}
        </div>
      </div>

      <div className="mt-2">
        <EffectRange label="Intensidad" value={Math.round(spatial.depth * 100)} max={100} step={5} disabled={!spatial.enabled}
          ariaLabel="Intensidad del efecto 8D" onChange={(value) => spatial.setDepth(value / 100)} />
        <EffectRange label="Vuelta" value={spatial.cycleSeconds} min={SPATIAL_MIN_CYCLE} max={SPATIAL_MAX_CYCLE} step={1} disabled={!spatial.enabled}
          ariaLabel="Segundos por vuelta del efecto 8D" suffix=" s" onChange={(value) => spatial.setCycle(value)} />
        <EffectRange label="Ambiente" value={Math.round(spatial.roominess * 100)} max={100} step={5}
          disabled={!spatial.enabled && !spatial.realism}
          ariaLabel="Ambiente de habitación del efecto 8D" onChange={(value) => spatial.setRoominess(value / 100)} />
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={spatial.realism}
        aria-label="Habitación realista"
        onClick={() => spatial.setRealism(!spatial.realism)}
        className={`mt-3 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${spatial.realism ? "bg-green/15" : "bg-white/[0.04] hover:bg-white/[0.07]"}`}
      >
        <span className="min-w-0">
          <span className={`block text-[11px] font-extrabold ${spatial.realism ? "text-green" : "text-white"}`}>
            Habitación realista
          </span>
          <span className="block text-[10px] leading-snug text-sub/80">
            Crossfeed de parlantes y reflexiones; se suma al Reverb principal para ampliar la escena.
          </span>
        </span>
        <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${spatial.realism ? "bg-green" : "bg-white/20"}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${spatial.realism ? "left-[22px]" : "left-0.5"}`} />
        </span>
      </button>
    </section>
  );
}

/* ----------------------- botón + popover (PlayerBar) ------------------------ */

export function EqualizerPopover({ align = "right" }: { align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const eq = useEqualizer();
  const active = presetOf(eq.gains);
  const lit = open || (eq.enabled && active !== "Plano");

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        data-tour="equalizer"
        aria-label="Ecualizador"
        title="Ecualizador"
        onClick={() => setOpen((v) => !v)}
        className={`grid h-8 w-8 place-items-center rounded-full transition-colors ${
          lit ? "bg-white/10 text-green" : "text-sub hover:text-white"
        }`}
      >
        <SlidersHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div
          className={`absolute bottom-full z-[95] mb-3 w-[300px] rounded-2xl border border-white/15 bg-[#1b1b1b] p-4 shadow-[0_24px_60px_rgba(0,0,0,0.85)] ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <EqualizerPanel />
        </div>
      )}
    </div>
  );
}
