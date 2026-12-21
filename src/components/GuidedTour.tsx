"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleHelp, X } from "lucide-react";
import type { View } from "@/lib/types";
import { isAndroid } from "@/lib/native";

export const GUIDED_TOUR_STORAGE_KEY = "onda.guided-tour.completed.v1";

export type TourChapter = "basics" | "discover" | "dj" | "sound" | "offline" | "data";

interface TourStep {
  title: string;
  description: string;
  details: string[];
  target?: string;
  view?: View;
  chapter: TourChapter;
  /** Forma parte del recorrido rápido. */
  quick?: boolean;
  /** Solo tiene sentido en la app de Android. */
  androidOnly?: boolean;
}

export const TOUR_CHAPTERS: { id: TourChapter; label: string }[] = [
  { id: "basics", label: "Lo básico" },
  { id: "discover", label: "Descubrir" },
  { id: "dj", label: "DJ Livi" },
  { id: "sound", label: "Sonido" },
  { id: "offline", label: "Sin conexión" },
  { id: "data", label: "Tus datos" },
];

export const GUIDED_TOUR_PROGRESS_KEY = "onda.guided-tour.progress.v1";

export const TOUR_STEPS: TourStep[] = [
  {
    title: "Bienvenido a ONDA",
    description: "Este tutorial te muestra dónde está cada cosa. No cambia tus listas ni publica nada, y puedes salir cuando quieras.",
    details: ["Elige el recorrido rápido, el completo o salta directo a un tema.", "Con las flechas del teclado también avanzas y retrocedes.", "El botón de ayuda de la barra superior vuelve a abrir este tutorial."],
    chapter: "basics",
    quick: true,
  },
  {
    title: "Muévete por la app",
    description: "En escritorio usa el menú lateral; en el celular, la barra inferior. Desde ahí entras a Inicio, Buscar, Novedades, DJ Livi, Biblioteca y Offline.",
    details: ["El menú de tu cuenta reúne tu perfil musical, preferencias y cierre de sesión.", "En escritorio puedes agrandar «Tu biblioteca» arrastrando su borde superior."],
    target: "navigation",
    view: { type: "home" },
    chapter: "basics",
    quick: true,
  },
  {
    title: "Encuentra lo que quieres escuchar",
    description: "Escribe una canción, artista o álbum. Las sugerencias aparecen mientras escribes; confirma la búsqueda para ver todos los resultados.",
    details: ["El micrófono reconoce una canción que esté sonando cerca.", "En Configuraciones puedes activar Modo YouTube para ampliar el catálogo."],
    target: "search",
    view: { type: "search" },
    chapter: "basics",
    quick: true,
  },
  {
    title: "La barra del reproductor",
    description: "Aquí controlas reproducción, pausa, canción anterior o siguiente y la posición dentro del tema.",
    details: ["Toca la canción para abrir el reproductor a pantalla completa, con letras y karaoke.", "En el menú ⋮ de cualquier canción está «Ver créditos»: quién la compuso y la produjo."],
    target: "player",
    view: { type: "home" },
    chapter: "basics",
    quick: true,
  },
  {
    title: "Cola y modos aleatorios",
    description: "La cola muestra qué sigue y te deja reordenar. El botón de aleatorio cambia entre Aleatorio, Inteligente (intercala recomendaciones), Temático y Full Random.",
    details: ["Si el aleatorio está activo y eliges otra lista, la nueva entra barajada empezando por la canción que tocaste.", "También tienes repetición, autoplay, temporizador y crossfade."],
    target: "queue-view",
    view: { type: "queue" },
    chapter: "basics",
  },
  {
    title: "Inicio: tu música primero",
    description: "Arriba están tus mixes y atajos. Cada lunes se renuevan el Radar de novedades (lo nuevo de tus artistas) y el Descubrimiento semanal; cada día, Descubrimientos diarios.",
    details: ["Ninguna de esas listas repite canciones que ya están en Tus me gusta.", "Se guardan como playlists de ONDA de solo lectura, listas para darle play."],
    target: "weekly-playlists",
    view: { type: "home" },
    chapter: "discover",
    quick: true,
  },
  {
    title: "Experiencias para jugar y descubrir",
    description: "Al final de Inicio hay pestañas con herramientas: Duelo a ciegas, Rutas musicales, DJ por momento, Por turnos, Reconocer y Tu archivo.",
    details: ["El Duelo a ciegas te pone fragmentos sin decir qué canción es: duelo rápido o torneo de 8.", "La app recuerda la última pestaña que abriste."],
    target: "home-experiences",
    view: { type: "home" },
    chapter: "discover",
  },
  {
    title: "Explorar: desliza y descubre",
    description: "Explorar te pone el estribillo de canciones nuevas, una tras otra. Desliza para pasar a la siguiente y dale corazón a lo que te guste.",
    details: ["Las siguientes canciones se precargan mientras escuchas, así el cambio es inmediato."],
    view: { type: "explore" },
    chapter: "discover",
  },
  {
    title: "Biblioteca y playlists",
    description: "Guarda canciones con el corazón y ábrelas en Tus me gusta. Crea playlists de ONDA o de Spotify, y mejora una lista con «Mejorar» para sumarle recomendaciones.",
    details: ["En listas grandes aparecen chips de género para filtrar.", "La papelera permite recuperar playlists de ONDA eliminadas recientemente."],
    target: "liked-view",
    view: { type: "liked" },
    chapter: "discover",
  },
  {
    title: "DJ Livi",
    description: "Pídele una sesión con tus palabras («algo para entrenar», «noche tranquila») o elige una vibra. Antes de sonar ves la selección y puedes ajustarla.",
    details: ["Los ajustes rápidos (más energía, más clásicas, solo descubrimientos…) cambian la selección sin reescribir tu pedido.", "Elige su voz: hay voces nuevas más naturales, como Ava, Emma, Andrew y Brian."],
    target: "dj-view",
    view: { type: "dj" },
    chapter: "dj",
    quick: true,
  },
  {
    title: "Ajusta cómo suena",
    description: "El ecualizador tiene bandas, preamplificador y ajustes de carácter del sonido. El PRE eleva la señal antes de la salida; es distinto al volumen maestro.",
    details: ["ONDA protege los picos para evitar saturación. Si escuchas distorsión, baja PRE o las bandas positivas.", "En Android además hay reverb, Audio 8D, velocidad, tono y efectos creativos."],
    target: "equalizer",
    view: { type: "home" },
    chapter: "sound",
  },
  {
    title: "Descargas y modo sin conexión",
    description: "Guarda canciones o colecciones para escucharlas sin red. La sección Offline muestra lo que está disponible en este dispositivo.",
    details: ["Al perder conexión, ONDA puede abrir automáticamente tu biblioteca descargada.", "Las descargas ocupan espacio local; puedes quitarlas desde la misma app."],
    target: "offline-view",
    view: { type: "offline" },
    chapter: "offline",
  },
  {
    title: "Caché, ahorro de datos y descarga automática",
    description: "ONDA guarda lo que escuchas para que al repetirlo suene al instante y sin datos. En Configuraciones eliges el tamaño de esa caché.",
    details: ["El Ahorro de datos usa audio más ligero con datos móviles.", "El botón «Auto» de una playlist de ONDA la mantiene descargada cuando hay Wi-Fi."],
    view: { type: "settings" },
    chapter: "offline",
    androidOnly: true,
  },
  {
    title: "Tu historial y estadísticas",
    description: "El historial guarda tus escuchas. Tus estadísticas usan hasta 50.000 escuchas, y el archivo mensual resume hasta cinco años.",
    details: ["La Cápsula del tiempo te devuelve lo que escuchabas hace un año.", "Ahí mismo están tus momentos guardados y tu Wrapped mensual y anual."],
    target: "history-view",
    view: { type: "history" },
    chapter: "data",
  },
  {
    title: "Privacidad y preferencias",
    description: "En Configuraciones activas la Sesión privada (lo que escuches no cuenta para nada durante 6 horas), el Modo YouTube y las animaciones.",
    details: ["Si sincronizas, tu historial, colas, playlists de ONDA y ajustes viajan entre tus dispositivos.", "Puedes volver a este tutorial desde Configuraciones o desde el botón de ayuda."],
    target: "settings-view",
    view: { type: "settings" },
    chapter: "data",
    quick: true,
  },
];

/** Pasos visibles en esta plataforma. */
export function availableTourSteps(android: boolean): number[] {
  return TOUR_STEPS.map((step, index) => ({ step, index }))
    .filter(({ step }) => android || !step.androidOnly)
    .map(({ index }) => index);
}

export function quickTourPath(android: boolean): number[] {
  return availableTourSteps(android).filter((index) => TOUR_STEPS[index].quick);
}

export function chapterStart(chapter: TourChapter, android: boolean): number {
  const path = availableTourSteps(android);
  const pos = path.findIndex((index) => TOUR_STEPS[index].chapter === chapter);
  return Math.max(0, pos);
}

function readProgress(): number {
  try {
    const value = Number(localStorage.getItem(GUIDED_TOUR_PROGRESS_KEY));
    return Number.isInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeProgress(pos: number | null) {
  try {
    if (pos === null || pos <= 0) localStorage.removeItem(GUIDED_TOUR_PROGRESS_KEY);
    else localStorage.setItem(GUIDED_TOUR_PROGRESS_KEY, String(pos));
  } catch {
    /* el progreso es opcional */
  }
}

interface TargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function findVisibleTarget(name: string): HTMLElement | null {
  const candidates = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
  for (const element of candidates) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight) return element;
  }
  return null;
}

function getTargetRect(element: HTMLElement | null): TargetRect | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const left = Math.max(6, rect.left - 7);
  const top = Math.max(6, rect.top - 7);
  const right = Math.min(window.innerWidth - 6, rect.right + 7);
  const bottom = Math.min(window.innerHeight - 6, rect.bottom + 7);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

export default function GuidedTour({
  open,
  onClose,
  onNavigate,
  startToken = 0,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (view: View) => void;
  startToken?: number;
}) {
  const android = useMemo(() => isAndroid(), []);
  const fullPath = useMemo(() => availableTourSteps(android), [android]);
  const quickPath = useMemo(() => quickTourPath(android), [android]);
  const [path, setPath] = useState<number[]>(fullPath);
  const [pos, setPos] = useState(0);
  const [resumeFrom, setResumeFrom] = useState(0);
  const stepIndex = path[pos] ?? 0;
  const isQuick = path === quickPath;
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const targetElement = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const navigateRef = useRef(onNavigate);
  const closeRef = useRef(onClose);
  navigateRef.current = onNavigate;
  closeRef.current = onClose;
  const goNext = () => {
    if (pos >= path.length - 1) {
      writeProgress(null);
      onClose();
    } else setPos((current) => Math.min(current + 1, path.length - 1));
  };
  const goPrevious = () => setPos((current) => Math.max(0, current - 1));
  const goNextRef = useRef(goNext);
  const goPreviousRef = useRef(goPrevious);
  goNextRef.current = goNext;
  goPreviousRef.current = goPrevious;
  const step = TOUR_STEPS[stepIndex];
  const stepView = step.view;
  const stepTarget = step.target;

  useEffect(() => {
    if (!open) return;
    setPath(fullPath);
    setPos(0);
    const saved = readProgress();
    setResumeFrom(saved > 0 && saved < fullPath.length ? saved : 0);
  }, [open, startToken, fullPath]);

  // Guarda por dónde vas en el recorrido completo para retomarlo otro día.
  useEffect(() => {
    if (open && path === fullPath && pos > 0) writeProgress(pos);
  }, [open, path, fullPath, pos]);

  useEffect(() => {
    if (!open || !stepView) return;
    navigateRef.current(stepView);
  }, [open, stepIndex, stepView]);

  useEffect(() => {
    if (!open) {
      setTargetRect(null);
      targetElement.current = null;
      return;
    }

    setViewport({ width: window.innerWidth, height: window.innerHeight });
    setTargetRect(null);
    targetElement.current = null;
    if (!stepTarget) return;

    let disposed = false;
    let attempts = 0;
    let timer = 0;
    const locate = () => {
      if (disposed) return;
      const element = findVisibleTarget(stepTarget);
      if (!element && attempts++ < 24) {
        timer = window.setTimeout(locate, 100);
        return;
      }
      targetElement.current = element;
      if (element) {
        try {
          element.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        } catch {
          /* Scroll spotlight is optional; the instructions remain usable. */
        }
      }
      timer = window.setTimeout(() => {
        if (!disposed) setTargetRect(getTargetRect(targetElement.current));
      }, element ? 220 : 0);
    };
    timer = window.setTimeout(locate, 80);

    const update = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      if (targetElement.current) setTargetRect(getTargetRect(targetElement.current));
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, stepIndex, stepTarget]);

  useEffect(() => {
    if (!open) return;
    const focusFirst = window.setTimeout(() => dialogRef.current?.querySelector<HTMLElement>("button")?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const target = event.target;
        if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return;
        event.preventDefault();
        if (event.key === "ArrowRight") goNextRef.current();
        else goPreviousRef.current();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not([disabled])"));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusFirst);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) nextButtonRef.current?.focus();
  }, [stepIndex, open]);
  const currentChapter = TOUR_STEPS[stepIndex]?.chapter;

  if (!open) return null;

  const isLast = pos >= path.length - 1;
  const startQuick = () => { setPath(quickPath); setPos(Math.min(1, quickPath.length - 1)); };
  const jumpToChapter = (chapter: TourChapter) => { setPath(fullPath); setPos(chapterStart(chapter, android)); };
  const placeCardAboveTarget = Boolean(targetRect && targetRect.top + targetRect.height / 2 > viewport.height / 2);
  const centered = !targetRect;

  return (
    <div className="fixed inset-0 z-[200]" data-testid="guided-tour">
      <svg
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
        width={viewport.width || "100%"}
        height={viewport.height || "100%"}
      >
        <defs>
          <mask id="onda-guided-tour-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={viewport.width || 1} height={viewport.height || 1}>
            <rect width={viewport.width || 1} height={viewport.height || 1} fill="white" />
            {targetRect && (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx="14"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(0, 0, 0, 0.76)" mask="url(#onda-guided-tour-mask)" />
        {targetRect && (
          <rect
            x={targetRect.left}
            y={targetRect.top}
            width={targetRect.width}
            height={targetRect.height}
            rx="14"
            fill="none"
            stroke="#86efac"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onda-tour-title"
        aria-describedby="onda-tour-description"
        className={`absolute left-1/2 z-[201] w-[min(460px,calc(100vw-28px))] overflow-y-auto rounded-3xl border border-white/15 bg-[#171b19] p-5 text-white shadow-[0_24px_90px_rgba(0,0,0,.75)] sm:p-6 ${centered ? "top-1/2 max-h-[calc(100dvh-28px)] -translate-x-1/2 -translate-y-1/2" : `max-h-[calc(100dvh-28px)] -translate-x-1/2 ${placeCardAboveTarget ? "top-3" : "bottom-3"}`}`}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.2em] text-green-hi"><CircleHelp className="h-4 w-4" /> {isQuick ? "Recorrido rápido" : "Tutorial guiado"} · {pos + 1}/{path.length}</p>
            <h2 id="onda-tour-title" className="mt-2 text-xl font-black tracking-tight sm:text-2xl">{step.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar tutorial" title="Cerrar tutorial" className="tap relative grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10" aria-label={`Paso ${pos + 1} de ${path.length}`}>
          <div className="h-full rounded-full bg-green transition-[width] duration-300" style={{ width: `${((pos + 1) / path.length) * 100}%` }} />
        </div>
        <div className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Temas del tutorial">
          {TOUR_CHAPTERS.map((chapter) => (
            <button
              key={chapter.id}
              type="button"
              aria-pressed={currentChapter === chapter.id}
              onClick={() => jumpToChapter(chapter.id)}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-bold transition ${currentChapter === chapter.id ? "border-green/50 bg-green/15 text-green-hi" : "border-white/10 text-white/60 hover:bg-white/10 hover:text-white"}`}
            >
              {chapter.label}
            </button>
          ))}
        </div>
        <p id="onda-tour-description" className="text-sm leading-relaxed text-white/80">{step.description}</p>
        <ul className="mt-3 space-y-2">
          {step.details.map((detail) => (
            <li key={detail} className="flex gap-2 text-xs leading-relaxed text-white/60">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-green-hi" />
              <span>{detail}</span>
            </li>
          ))}
        </ul>
        {pos === 0 && path === fullPath && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" onClick={startQuick} className="rounded-2xl border border-green/40 bg-green/10 px-4 py-3 text-left text-sm font-extrabold text-green-hi transition hover:bg-green/15">
              Recorrido rápido
              <span className="mt-0.5 block text-xs font-normal text-white/60">{quickPath.length - 1} pasos con lo esencial</span>
            </button>
            {resumeFrom > 0 ? (
              <button type="button" onClick={() => setPos(resumeFrom)} className="rounded-2xl border border-white/15 px-4 py-3 text-left text-sm font-extrabold text-white transition hover:bg-white/10">
                Continuar donde quedaste
                <span className="mt-0.5 block text-xs font-normal text-white/60">Paso {resumeFrom + 1}: {TOUR_STEPS[fullPath[resumeFrom]]?.title}</span>
              </button>
            ) : (
              <p className="rounded-2xl border border-white/10 px-4 py-3 text-xs leading-relaxed text-white/55">«Siguiente» hace el recorrido completo ({fullPath.length - 1} pasos). Los temas de arriba te llevan directo a cada parte.</p>
            )}
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <button type="button" onClick={onClose} className="text-xs font-bold text-white/50 transition hover:text-white">Ahora no</button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={goPrevious} disabled={pos === 0} aria-label="Paso anterior" className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-white/75 transition hover:bg-white/10 disabled:opacity-35">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button ref={nextButtonRef} type="button" onClick={goNext} className="inline-flex h-10 items-center gap-2 rounded-full bg-green px-5 text-sm font-extrabold text-black transition hover:bg-green-hi">
              {isLast ? "Terminar" : "Siguiente"}
              {!isLast && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
