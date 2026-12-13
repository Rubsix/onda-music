"use client";

/** Preferencia «Fondo animado» del reproductor (sustituto del Canvas de Spotify). */

import { useSyncExternalStore } from "react";

const KEY = "onda.np-backdrop.v1";
const EVENT = "onda:np-backdrop";

export function getAnimatedBackdrop(): boolean {
  if (typeof window === "undefined") return true;
  try { return localStorage.getItem(KEY) !== "off"; } catch { return true; }
}

export function setAnimatedBackdrop(on: boolean): void {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch { /* almacenamiento lleno */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

export function useAnimatedBackdrop(): boolean {
  return useSyncExternalStore(subscribe, getAnimatedBackdrop, () => true);
}
