"use client";

/** Ahorro de datos al reproducir (Android): baja el bitrate del streaming. */

import { useSyncExternalStore } from "react";

export type DataSaverMode = "off" | "cellular" | "always";
const KEY = "onda.data-saver.v1";
const EVENT = "onda:data-saver";

export const DATA_SAVER_OPTIONS: ReadonlyArray<{ value: DataSaverMode; label: string; description: string }> = [
  { value: "off", label: "Desactivado", description: "Siempre la mejor calidad disponible." },
  { value: "cellular", label: "Solo con datos móviles", description: "Baja la calidad cuando no estás en Wi-Fi." },
  { value: "always", label: "Siempre", description: "Usa el stream más ligero en cualquier red." },
];

export function getDataSaver(): DataSaverMode {
  if (typeof window === "undefined") return "off";
  try {
    const value = localStorage.getItem(KEY);
    return value === "cellular" || value === "always" ? value : "off";
  } catch {
    return "off";
  }
}

export function setDataSaver(mode: DataSaverMode): void {
  try { localStorage.setItem(KEY, mode); } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

export function useDataSaver(): DataSaverMode {
  return useSyncExternalStore(subscribe, getDataSaver, () => "off");
}
