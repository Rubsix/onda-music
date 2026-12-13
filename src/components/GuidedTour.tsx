"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleHelp, X } from "lucide-react";
import type { View } from "@/lib/types";

export const GUIDED_TOUR_STORAGE_KEY = "onda.guided-tour.completed.v1";

interface TourStep {
  title: string;
  description: string;
  details: string[];
  target?: string;
  view?: View;
}

const TOUR_STEPS: TourStep[] = [
  {
    title: "Bienvenido a ONDA",
    description: "Este recorrido te muestra dónde están las funciones principales. No cambia tus listas ni publica nada; puedes salir cuando quieras.",
    details: ["Usa Siguiente para avanzar y Anterior para repasar.", "El botón de ayuda de la barra superior vuelve a abrir este tutorial."],
  },
  {
    title: "Muévete por la app",
    description: "En escritorio usa el menú lateral; en el celular, la barra inferior. Desde ahí entras a Inicio, Buscar, Novedades, DJ Livi, Biblioteca y Offline.",
    details: ["El menú de tu cuenta reúne tu perfil musical, preferencias y cierre de sesión.", "El botón de ayuda siempre está disponible en la barra superior."],
    target: "navigation",
    view: { type: "home" },
  },
  {
    title: "Encuentra lo que quieres escuchar",
    description: "Escribe una canción, artista o álbum. Las sugerencias aparecen mientras escribes; confirma la búsqueda para ver todos los resultados.",
    details: ["El micrófono reconoce una canción que esté sonando cerca.", "En Configuraciones puedes activar Modo YouTube para ampliar el catálogo."],
    target: "search",
    view: { type: "search" },
  },
  {
    title: "Inicio: música y atajos para descubrir",
    description: "Inicio combina tus escuchas, novedades y herramientas para cambiar la vibra sin salir de ONDA.",
    details: ["Prueba la ruleta, una sesión por estado de ánimo o la voz de DJ Livi.", "Las rutas musicales y el duelo a ciegas ayudan a encontrar algo distinto."],
    target: "quick-tools",
    view: { type: "home" },
  },
  {
    title: "Juega y explora",
    description: "En «Descubre, compara y juega» puedes valorar recomendaciones y probar actividades musicales.",
    details: ["Incluye match de gustos, memoria de portadas, playlist doctor, festival, letras y máquina del tiempo.", "Tus respuestas de recomendación se guardan localmente para orientar futuras sugerencias."],
    target: "playful-tools",
    view: { type: "home" },
  },
  {
    title: "Biblioteca, canciones y playlists",
    description: "Guarda canciones con el corazón y abre Tus me gusta desde la Biblioteca. También puedes crear playlists locales o de Spotify.",
    details: ["En el menú lateral puedes filtrar playlists, álbumes y artistas.", "La papelera permite recuperar playlists locales eliminadas recientemente."],
    target: "liked-view",
    view: { type: "liked" },
  },
  {
    title: "La barra del reproductor",
    description: "Aquí controlas reproducción, pausa, canción anterior o siguiente y posición dentro del tema.",
    details: ["El volumen de esta barra es el volumen maestro; no es el preamplificador.", "Toca la canción o el botón de cola para abrir la pantalla completa del reproductor."],
    target: "player",
    view: { type: "home" },
  },
  {
    title: "Cola y controles de escucha",
    description: "La cola muestra qué sigue y permite reordenar canciones. El reproductor también tiene letras, karaoke y opciones para guardar momentos.",
    details: ["Encontrarás aleatorio, repetición, autoplay, temporizador y crossfade en los controles del reproductor.", "En audio nativo también puedes ajustar velocidad y tono."],
    target: "queue-view",
    view: { type: "queue" },
  },
  {
    title: "Ajusta el sonido",
    description: "El ecualizador ofrece cinco bandas y preamplificador. El PRE eleva la señal antes de la salida; es distinto al volumen maestro.",
    details: ["ONDA compensa realces del ecualizador y protege los picos para reducir saturación. Si escuchas distorsión, baja PRE o las bandas positivas.", "En Android hay reverb, Audio 8D y efectos creativos: Radio, Submarine y Vinilo."],
    target: "equalizer",
    view: { type: "home" },
  },
  {
    title: "DJ Livi y funciones para compartir",
    description: "Pide una sesión a DJ Livi, prueba sus voces o abre el mezclador DJ. En la parte superior también están Jam y el buzón musical.",
    details: ["Novedades reúne avisos de artistas; Jam sincroniza la escucha con otras personas.", "Desde la pantalla del reproductor puedes compartir una tarjeta de canción."],
    target: "dj-view",
    view: { type: "dj" },
  },
  {
    title: "Descargas y modo sin conexión",
    description: "Guarda canciones o colecciones para escucharlas sin red. La sección Offline muestra lo que está disponible en este dispositivo.",
    details: ["Las descargas ocupan espacio local; puedes quitarlas desde la misma app.", "Al perder conexión, ONDA puede abrir automáticamente tu biblioteca descargada."],
    target: "offline-view",
    view: { type: "offline" },
  },
  {
    title: "Tu historial y perfil musical",
    description: "El historial guarda tus escuchas en el dispositivo. Desde ahí puedes revisar estadísticas, momentos guardados y tu resumen Wrapped.",
    details: ["Mi perfil musical muestra gustos y descubrimientos.", "El historial es local a este navegador o dispositivo, salvo que uses las herramientas de importación/sincronización disponibles."],
    target: "history-view",
    view: { type: "history" },
  },
  {
    title: "Personaliza tus preferencias",
    description: "En Configuraciones eliges si las búsquedas incluyen YouTube y cómo se muestran las animaciones.",
    details: ["«Sistema» respeta el ajuste de movimiento del dispositivo; también puedes activar o reducir animaciones.", "Puedes volver a recorrer esta guía desde Configuraciones o desde el botón de ayuda."],
    target: "settings-view",
    view: { type: "settings" },
  },
];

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
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const targetElement = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const navigateRef = useRef(onNavigate);
  const closeRef = useRef(onClose);
  navigateRef.current = onNavigate;
  closeRef.current = onClose;
  const step = TOUR_STEPS[stepIndex];
  const stepView = step.view;
  const stepTarget = step.target;

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
  }, [open, startToken]);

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

  if (!open) return null;

  const goNext = () => {
    if (stepIndex >= TOUR_STEPS.length - 1) onClose();
    else setStepIndex((index) => Math.min(index + 1, TOUR_STEPS.length - 1));
  };
  const goPrevious = () => setStepIndex((index) => Math.max(0, index - 1));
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
            <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.2em] text-green-hi"><CircleHelp className="h-4 w-4" /> Tutorial guiado · {stepIndex + 1}/{TOUR_STEPS.length}</p>
            <h2 id="onda-tour-title" className="mt-2 text-xl font-black tracking-tight sm:text-2xl">{step.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar tutorial" title="Cerrar tutorial" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10" aria-label={`Paso ${stepIndex + 1} de ${TOUR_STEPS.length}`}>
          <div className="h-full rounded-full bg-green transition-[width] duration-300" style={{ width: `${((stepIndex + 1) / TOUR_STEPS.length) * 100}%` }} />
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
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
          <button type="button" onClick={onClose} className="text-xs font-bold text-white/50 transition hover:text-white">Ahora no</button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={goPrevious} disabled={stepIndex === 0} aria-label="Paso anterior" className="grid h-10 w-10 place-items-center rounded-full border border-white/15 text-white/75 transition hover:bg-white/10 disabled:opacity-35">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button ref={nextButtonRef} type="button" onClick={goNext} className="inline-flex h-10 items-center gap-2 rounded-full bg-green px-5 text-sm font-extrabold text-black transition hover:bg-green-hi">
              {stepIndex === TOUR_STEPS.length - 1 ? "Terminar" : "Siguiente"}
              {stepIndex < TOUR_STEPS.length - 1 && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
