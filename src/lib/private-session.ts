"use client";

/**
 * Sesión privada (como en Spotify): mientras está activa, lo que suena no
 * entra al historial, al perfil de gustos, a las recomendaciones ni al Wrapped.
 * Se apaga sola a las 6 horas.
 */

import { useSyncExternalStore } from "react";

const KEY = "onda.private-session.v1";
const EVENT = "onda:private-session";
export const PRIVATE_SESSION_MS = 6 * 60 * 60 * 1000;

function readUntil(): number {
  if (typeof window === "undefined") return 0;
  try {
    const until = Number(localStorage.getItem(KEY) ?? 0);
    return Number.isFinite(until) ? until : 0;
  } catch {
    return 0;
  }
}

export function isPrivateSession(now = Date.now()): boolean {
  return readUntil() > now;
}

export function privateSessionEndsAt(): number | null {
  const until = readUntil();
  return until > Date.now() ? until : null;
}

export function setPrivateSession(on: boolean, now = Date.now()): void {
  try {
    if (on) localStorage.setItem(KEY, String(now + PRIVATE_SESSION_MS));
    else localStorage.removeItem(KEY);
  } catch { /* sin almacenamiento */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", listener);
  // Re-evalúa cada minuto para apagarla a tiempo en pantalla.
  const timer = window.setInterval(listener, 60_000);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", listener);
    window.clearInterval(timer);
  };
}

export function usePrivateSession(): boolean {
  return useSyncExternalStore(subscribe, () => isPrivateSession(), () => false);
}
