"use client";
import { useEffect, useRef } from "react";
import { useAndroidBack } from "@/hooks/useAndroidBack";

/** Ventanas abiertas que se cierran con Escape; la última es la de encima. */
const openLayers: symbol[] = [];

/**
 * Cierra una ventana con Atrás (Android) y con Escape (teclado).
 * `onDismiss` hace lo mismo que su botón Cerrar. Si hay una operación en curso que
 * no debe interrumpirse, que no haga nada: la pulsación se consume igual y no
 * llega a la pantalla de debajo.
 */
export function useDismiss(active: boolean, onDismiss: () => void, priority = 0): void {
  const ref = useRef(onDismiss);
  useEffect(() => { ref.current = onDismiss; });
  useAndroidBack(active, () => { ref.current(); return true; }, priority);
  useEffect(() => {
    if (!active) return;
    const layer = Symbol("dismiss");
    openLayers.push(layer);
    const onKeyDown = (event: KeyboardEvent) => {
      // isComposing: ese Escape cancela la palabra que se está escribiendo, no la ventana.
      if (event.key !== "Escape" || event.isComposing || openLayers.at(-1) !== layer) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      ref.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      const index = openLayers.indexOf(layer);
      if (index >= 0) openLayers.splice(index, 1);
    };
  }, [active]);
}
