"use client";

import { useSyncExternalStore } from "react";

/**
 * Actualización del APK disponible, compartida entre el aviso (MobileUpdatePrompt) y el
 * botón de la barra superior. Sigue publicada aunque se cierre el aviso con «Más tarde»:
 * así se puede revisar e instalar a mano cuando se quiera.
 */
export interface AvailableUpdate {
  versionName: string;
  /** Ya descargada y verificada: tocar el botón lleva directo a instalar. */
  ready: boolean;
}

let current: AvailableUpdate | null = null;
const listeners = new Set<() => void>();
let opener: (() => void) | null = null;

export function publishAvailableUpdate(next: AvailableUpdate | null): void {
  if (current?.versionName === next?.versionName && current?.ready === next?.ready) return;
  current = next;
  for (const listener of listeners) listener();
}

/** El aviso registra cómo volver a abrirse. */
export function registerUpdateOpener(open: (() => void) | null): void {
  opener = open;
}

export function openAvailableUpdate(): void {
  opener?.();
}

export function useAvailableUpdate(): AvailableUpdate | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => current,
    () => null,
  );
}
