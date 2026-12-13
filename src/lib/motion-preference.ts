"use client";

import { useSyncExternalStore } from "react";

export type MotionPreference = "system" | "full" | "reduced";

const STORAGE_KEY = "onda.motion-preference.v1";
const CHANGE_EVENT = "onda:motion-preference-change";

function readPreference(): MotionPreference {
  if (typeof window === "undefined") return "system";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "full" || stored === "reduced" ? stored : "system";
  } catch {
    return "system";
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

/** Lets users explicitly opt into full motion even when their OS reduces motion. */
export function useMotionPreference(): MotionPreference {
  return useSyncExternalStore(subscribe, readPreference, () => "system");
}

export function setMotionPreference(preference: MotionPreference): void {
  if (typeof window === "undefined") return;
  try {
    if (preference === "system") window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    /* Keep the preference available for this page even if storage is blocked. */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
