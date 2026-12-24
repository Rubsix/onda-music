"use client";

import { useEffect, type RefObject } from "react";
import type { Channel } from "@/lib/channel";

/** Canales con el arrastre del reproductor. Para la app oficial, añade "android" (nunca "web"). */
export const PLAYER_DRAG_CHANNELS: readonly Channel[] = ["android-test", "android"];

/** Cuánto hay que bajar (o qué tan rápido) para que el panel se cierre al soltar. */
export function shouldDismissPanel(dy: number, velocityPxPerMs: number, height: number): boolean {
  if (dy <= 0) return false;
  return dy > Math.min(160, height * 0.22) || (velocityPxPerMs > 0.55 && dy > 24);
}

/** Si un toque que empieza en `target` puede arrastrar el panel (no en barras, deslizadores ni campos). */
export function canStartPanelDrag(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null;
  if (!element) return true;
  return !element.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [data-no-panel-drag]');
}

const DIRECTION_LOCK_PX = 10;

/**
 * Arrastrar hacia abajo el reproductor abierto, como en Spotify: el panel sigue
 * al dedo desde cualquier punto mientras la lista esté arriba del todo, y al
 * soltar se cierra o vuelve a su sitio. Solo en pantallas táctiles estrechas.
 */
export function usePanelDragDismiss(
  panelRef: RefObject<HTMLElement | null>,
  scrollRef: RefObject<HTMLElement | null>,
  backdropRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  enabled = true,
): void {
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !enabled) return;
    if (window.matchMedia?.("(min-width: 1280px)")?.matches) return;

    let startX = 0, startY = 0, lastY = 0, lastT = 0, velocity = 0;
    let tracking = false, dragging = false, closing = false;
    // Altura medida una vez por gesto: leer offsetHeight en cada movimiento obligaba
    // al navegador a recalcular la página entera y el arrastre iba a tirones.
    let height = 0;
    let frame = 0, pendingDy = 0;

    const setOffset = (dy: number, animate: boolean) => {
      const transition = animate ? "transform 220ms cubic-bezier(.2,.8,.2,1), opacity 220ms ease" : "none";
      if (panel.style.transition !== transition) panel.style.transition = transition;
      panel.style.transform = dy > 0 ? `translate3d(0, ${dy}px, 0)` : "";
      const backdrop = backdropRef.current;
      if (backdrop) {
        if (backdrop.style.transition !== transition) backdrop.style.transition = transition;
        backdrop.style.opacity = String(Math.max(0, 1 - dy / Math.max(1, height)));
      }
    };
    /** Un cambio por cuadro de pantalla, aunque lleguen más eventos táctiles. */
    const scheduleOffset = (dy: number) => {
      pendingDy = dy;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (dragging) setOffset(pendingDy, false);
      });
    };
    const cancelFrame = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    const onStart = (event: TouchEvent) => {
      if (closing || event.touches.length !== 1 || !canStartPanelDrag(event.target)) { tracking = false; return; }
      const scroller = scrollRef.current;
      const inScroller = scroller?.contains(event.target as Node) ?? false;
      // Dentro de la lista solo se arrastra el panel si está arriba del todo.
      if (inScroller && scroller && scroller.scrollTop > 2) { tracking = false; return; }
      const touch = event.touches[0];
      startX = touch.clientX; startY = lastY = touch.clientY; lastT = event.timeStamp; velocity = 0;
      tracking = true; dragging = false;
    };

    const onMove = (event: TouchEvent) => {
      if (!tracking) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX, dy = touch.clientY - startY;
      if (!dragging) {
        if (Math.abs(dx) < DIRECTION_LOCK_PX && Math.abs(dy) < DIRECTION_LOCK_PX) return;
        // Horizontal (cambiar de canción) o hacia arriba (desplazar): no es nuestro gesto.
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) { tracking = false; return; }
        dragging = true;
        height = panel.offsetHeight || window.innerHeight;
        backdropRef.current?.style.setProperty("will-change", "opacity");
      }
      event.preventDefault();
      const dt = Math.max(1, event.timeStamp - lastT);
      velocity = 0.8 * ((touch.clientY - lastY) / dt) + 0.2 * velocity;
      lastY = touch.clientY; lastT = event.timeStamp;
      scheduleOffset(Math.max(0, dy));
    };

    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      cancelFrame();
      backdropRef.current?.style.removeProperty("will-change");
      const dy = Math.max(0, lastY - startY);
      if (shouldDismissPanel(dy, velocity, height)) {
        closing = true;
        setOffset(height + 40, true);
        window.setTimeout(onClose, 200);
      } else {
        setOffset(0, true);
      }
    };

    panel.addEventListener("touchstart", onStart, { passive: true });
    panel.addEventListener("touchmove", onMove, { passive: false });
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onEnd);
    return () => {
      cancelFrame();
      panel.removeEventListener("touchstart", onStart);
      panel.removeEventListener("touchmove", onMove);
      panel.removeEventListener("touchend", onEnd);
      panel.removeEventListener("touchcancel", onEnd);
    };
  }, [panelRef, scrollRef, backdropRef, onClose, enabled]);
}
