"use client";

import { useAndroidBack } from "@/hooks/useAndroidBack";
import { Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Selector Original/Español para la letra (compartido entre la caja y el
    karaoke a pantalla completa). Mientras traduce, muestra el progreso. */
export function LyricsLangToggle({
  lang,
  onToggleLang,
  transProgress,
}: {
  lang: "orig" | "es";
  onToggleLang: () => void;
  transProgress: number;
}) {
  const busy = lang === "es" && transProgress < 1;
  return (
    <div className="flex items-center overflow-hidden rounded-full border border-white/15 bg-white/5 text-[11px] font-bold">
      <button
        type="button"
        onClick={() => {
          if (lang !== "orig") onToggleLang();
        }}
        className={`px-2.5 py-1.5 transition-colors ${
          lang === "orig" ? "bg-green text-black" : "text-sub hover:text-white"
        }`}
      >
        Original
      </button>
      <button
        type="button"
        onClick={() => {
          if (lang !== "es") onToggleLang();
        }}
        className={`flex items-center gap-1 px-2.5 py-1.5 transition-colors ${
          lang === "es" ? "bg-green text-black" : "text-sub hover:text-white"
        }`}
      >
        {busy && <Loader2 className="h-3 w-3 animate-spin" />}
        {busy ? `ES ${Math.round(transProgress * 100)}%` : "Español"}
      </button>
    </div>
  );
}

/** Reparte el tiempo de la línea entre sus palabras según su largo (como un karaoke). */
export function karaokeWordProgress(words: string, ratio: number): { word: string; fill: number }[] {
  const parts = words.split(/(\s+)/).filter((part) => part.length > 0);
  const total = parts.reduce((sum, part) => sum + (part.trim() ? part.length : 0), 0) || 1;
  let done = 0;
  return parts.map((part) => {
    if (!part.trim()) return { word: part, fill: -1 };
    const start = done / total;
    done += part.length;
    const end = done / total;
    const fill = ratio >= end ? 1 : ratio <= start ? 0 : (ratio - start) / (end - start);
    return { word: part, fill };
  });
}

/** Línea activa: cada palabra se ilumina al cantarse. */
function KaraokeWords({ words, ratio }: { words: string; ratio: number }) {
  return (
    <span>
      {karaokeWordProgress(words, ratio).map((part, index) => part.fill < 0 ? part.word : (
        <span
          key={index}
          className="bg-clip-text text-transparent transition-[background-position] duration-200 ease-linear"
          style={{
            backgroundImage: "linear-gradient(90deg, #1ed760 0%, #ffffff 50%, rgba(255,255,255,0.4) 50%, rgba(255,255,255,0.4) 100%)",
            backgroundSize: "200% 100%",
            backgroundPosition: `${100 - Math.round(part.fill * 100)}% 0`,
          }}
        >
          {part.word}
        </span>
      ))}
    </span>
  );
}

/** Letra a pantalla completa con seguimiento de la línea activa. */
export function KaraokeOverlay({
  lines,
  activeLineIdx,
  synced,
  positionMs,
  title,
  artist,
  onSeek,
  onClose,
  lang,
  onToggleLang,
  transProgress,
  below,
}: {
  /** Traducción bajo cada línea (opción «Letras traducidas» de Configuración). */
  below?: readonly (string | null)[] | null;
  lines: { startMs: number; words: string }[];
  activeLineIdx: number;
  synced: boolean;
  positionMs: number;
  title: string;
  artist: string;
  onSeek: (ms: number) => void;
  onClose: () => void;
  lang: "orig" | "es";
  onToggleLang: () => void;
  transProgress: number;
}) {
  useAndroidBack(true, () => { onClose(); return true; }, 90);
  const boxRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef(new Map<number, HTMLButtonElement | null>());
  // Si el usuario se desplaza por su cuenta, el seguimiento se pausa 8 s.
  const [follow, setFollow] = useState(true);
  const programmaticUntil = useRef(0);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = synced ? activeLineIdx : -1;

  const scrollToActive = (idx: number) => {
    const box = boxRef.current;
    const el = lineRefs.current.get(idx);
    if (!box || !el || idx < 0) return;
    programmaticUntil.current = Date.now() + 700;
    box.scrollTo({
      top: Math.max(0, el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2),
      behavior: "smooth",
    });
  };

  useEffect(() => {
    if (!follow || active < 0) return;
    scrollToActive(active);
  }, [active, follow]);

  // Al cambiar de tema con el karaoke abierto, empezar desde arriba.
  useEffect(() => {
    setFollow(true);
    boxRef.current?.scrollTo({ top: 0 });
  }, [title]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
    };
  }, [onClose]);

  const onScrollBox = () => {
    if (Date.now() < programmaticUntil.current) return;
    if (follow) setFollow(false);
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setFollow(true), 8000);
  };

  // Progreso dentro de la línea activa (de su inicio al inicio de la siguiente).
  let lineRatio: number | null = null;
  if (synced && active >= 0 && active + 1 < lines.length) {
    const start = lines[active].startMs;
    const end = lines[active + 1].startMs;
    if (end > start) lineRatio = Math.min(1, Math.max(0, (positionMs - start) / (end - start)));
  }

  return (
    <div className="animate-fade-in fixed inset-0 z-[80] flex flex-col bg-black/95 backdrop-blur-xl">
      {/* Resplandor de marca arriba */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_55%_100%_at_50%_0%,rgba(29,185,84,0.22),transparent)]" />
      <div className="relative flex items-center justify-between gap-3 px-5 py-4 md:px-10">
        <div className="min-w-0">
          <p className="truncate text-base font-extrabold text-white md:text-lg">{title}</p>
          <p className="truncate text-xs text-sub md:text-sm">{artist}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold sm:flex ${
              synced ? "bg-green/15 text-green-hi" : "bg-white/10 text-sub"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${synced ? "animate-pulse bg-green" : "bg-white/40"}`}
            />
            {synced ? "Sincronizada" : "Sin sincronizar"}
          </span>
          <LyricsLangToggle lang={lang} onToggleLang={onToggleLang} transProgress={transProgress} />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar karaoke"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 text-white ring-1 ring-white/15 transition-all hover:scale-105 hover:bg-white/20 active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>
      <div className="pointer-events-none h-8 shrink-0 bg-gradient-to-b from-black/70 to-transparent" />
      <div ref={boxRef} onScroll={onScrollBox} className="relative flex-1 overflow-y-auto px-5 md:px-8">
        <div key={title} className="animate-fade-in mx-auto max-w-2xl pb-44 pt-8 text-center">
          {lines.map((line, idx) => {
            const isActive = idx === active;
            return (
              <button
                key={`${line.startMs}-${idx}`}
                ref={(el) => {
                  if (el) lineRefs.current.set(idx, el);
                  else lineRefs.current.delete(idx);
                }}
                type="button"
                onClick={() => synced && onSeek(line.startMs)}
                className={`my-5 block w-full text-[1.65rem] font-extrabold leading-[1.25] tracking-tight transition-all duration-500 md:my-6 md:text-5xl ${
                  isActive
                    ? "scale-[1.04] text-white drop-shadow-[0_2px_28px_rgba(29,185,84,0.35)]"
                    : active >= 0 && idx < active
                      ? "scale-100 text-white/20"
                      : `text-white/45 ${synced ? "cursor-pointer hover:text-white/90" : ""}`
                }`}
              >
                {isActive && lineRatio !== null && line.words
                  ? <KaraokeWords words={line.words} ratio={lineRatio} />
                  : line.words || "♪"}
                {below?.[idx] && <span className="mt-1 block text-base font-semibold leading-snug tracking-normal text-white/60 md:text-2xl">{below[idx]}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="pointer-events-none h-20 shrink-0 bg-gradient-to-t from-black/80 to-transparent" />
      {!follow && synced && active >= 0 && (
        <button
          type="button"
          onClick={() => {
            if (resumeTimer.current) clearTimeout(resumeTimer.current);
            setFollow(true);
            scrollToActive(active);
          }}
          className="animate-fade-in absolute bottom-16 left-1/2 -translate-x-1/2 rounded-full bg-green px-5 py-2.5 text-xs font-extrabold text-black shadow-lg transition-transform hover:scale-105 active:scale-95"
        >
          Volver a la línea actual
        </button>
      )}
      <p className="pointer-events-none absolute inset-x-0 bottom-5 px-4 text-center text-[11px] font-semibold text-white/35">
        {synced ? "Toca una línea para saltar · " : ""}Esc para cerrar
      </p>
    </div>
  );
}
