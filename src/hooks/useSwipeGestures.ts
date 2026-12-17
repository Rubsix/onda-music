"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Reconoce el gesto de un trazo: horizontal, vertical, toque o nada. Pura: se prueba sin DOM. */
export function classifySwipe(dx: number, dy: number, elapsedMs: number): "left" | "right" | "up" | "down" | "tap" | null {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax < 10 && ay < 10 && elapsedMs < 350) return "tap";
  // Rápido y corto también cuenta (un «flick»), como en Spotify.
  const fast = elapsedMs < 250;
  const minX = fast ? 40 : 70, minY = fast ? 50 : 90;
  if (ax > ay * 1.4 && ax >= minX) return dx < 0 ? "left" : "right";
  if (ay > ax * 1.4 && ay >= minY) return dy < 0 ? "up" : "down";
  return null;
}

/**
 * Controles que se arrastran solos (volumen, crossfade, velocidad…) o paneles que los contienen.
 * Un arrastre que empieza ahí es del control: la barra no debe seguir al dedo ni cambiar de canción.
 */
const SWIPE_EXEMPT = 'input, textarea, select, [role="slider"], [data-no-swipe]';
export function isSwipeExempt(target: EventTarget | null): boolean {
  return typeof Element !== "undefined" && target instanceof Element && target.closest(SWIPE_EXEMPT) !== null;
}

export interface SwipeHandlers {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onSwipeUp?: () => void;
  onSwipeDown?: () => void;
  onDoubleTap?: () => void;
}

/**
 * Gestos táctiles de reproductor: deslizar para cambiar de canción, arrastrar
 * hacia abajo para cerrar, doble toque para «Me gusta». Devuelve los manejadores
 * y el desplazamiento actual (para que el contenido siga al dedo).
 */
export function useSwipeGestures(handlers: SwipeHandlers) {
  const start = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const lastTap = useRef(0);
  const swiped = useRef(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const ref = useRef(handlers);
  useEffect(() => { ref.current = handlers; });

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    // Gestos de dedo (app Android / pantallas táctiles). Con el mouse en PC no hay
    // arrastre: la barra y la portada se quedan quietas, como en Spotify de escritorio.
    if (e.pointerType === "mouse") return;
    if (isSwipeExempt(e.target)) { start.current = null; return; }
    start.current = { x: e.clientX, y: e.clientY, at: performance.now(), id: e.pointerId };
    swiped.current = false;
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    const h = ref.current;
    // Solo se mueve en los ejes que tienen gesto; con amortiguación para que se sienta elástico.
    const x = (dx < 0 ? h.onSwipeLeft : h.onSwipeRight) && Math.abs(dx) > Math.abs(dy) ? dx * 0.6 : 0;
    const y = dy > 0 && h.onSwipeDown && Math.abs(dy) > Math.abs(dx) ? dy * 0.6 : 0;
    if (x !== 0 || y !== 0) setOffset({ x, y });
  }, []);

  const finish = useCallback((e: React.PointerEvent, cancelled: boolean) => {
    const s = start.current;
    start.current = null;
    setOffset({ x: 0, y: 0 });
    if (!s || s.id !== e.pointerId || cancelled) return;
    const kind = classifySwipe(e.clientX - s.x, e.clientY - s.y, performance.now() - s.at);
    const h = ref.current;
    if (kind === "tap") {
      const now = performance.now();
      if (h.onDoubleTap && now - lastTap.current < 300) {
        lastTap.current = 0;
        swiped.current = true; // el segundo toque no debe abrir/cerrar nada
        h.onDoubleTap();
      } else {
        lastTap.current = now;
      }
      return;
    }
    const action = kind === "left" ? h.onSwipeLeft : kind === "right" ? h.onSwipeRight : kind === "up" ? h.onSwipeUp : kind === "down" ? h.onSwipeDown : undefined;
    if (action) {
      swiped.current = true;
      action();
    }
  }, []);

  return {
    offset,
    bind: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: React.PointerEvent) => finish(e, false),
      onPointerCancel: (e: React.PointerEvent) => finish(e, true),
      // Tras un gesto, el «click» que lo acompaña no debe abrir el panel ni pulsar botones.
      onClickCapture: (e: React.MouseEvent) => {
        if (swiped.current) {
          swiped.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      },
    },
  };
}
