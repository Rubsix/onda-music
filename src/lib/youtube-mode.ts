"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "onda.youtube-mode.v1";
const CHANGE_EVENT = "onda:youtube-mode-change";

function readMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "enabled";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Preferencia local para ampliar las búsquedas con canciones de YouTube Music. */
export function useYouTubeMode(): boolean {
  return useSyncExternalStore(subscribe, readMode, () => false);
}

export function getYouTubeMode(): boolean {
  return readMode();
}

export function setYouTubeMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (enabled) window.localStorage.setItem(STORAGE_KEY, "enabled");
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* La preferencia se puede volver a activar desde Configuraciones. */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
