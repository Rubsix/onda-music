"use client";

import { useSyncExternalStore } from "react";
import { isAndroid } from "@/lib/native";

/**
 * Dónde se está mostrando ONDA. La web de escritorio tiene su propio diseño
 * (estilo Spotify web); la app Android y la web en pantallas estrechas
 * comparten el diseño móvil de la app. La lógica es la misma en ambos.
 */
export type Surface = "web" | "app";

export function currentSurface(): Surface {
  return isAndroid() ? "app" : "web";
}

/** Ancho a partir del cual la web usa su diseño de escritorio. */
export const WEB_DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeDesktop(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(WEB_DESKTOP_QUERY);
  query.addEventListener?.("change", onChange);
  return () => query.removeEventListener?.("change", onChange);
}

function readDesktop(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(WEB_DESKTOP_QUERY).matches;
}

/** true solo en la web con pantalla de escritorio; nunca en la app Android. */
export function useWebDesktop(): boolean {
  const wide = useSyncExternalStore(subscribeDesktop, readDesktop, () => false);
  return wide && currentSurface() === "web";
}
