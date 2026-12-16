"use client";

import { useEffect, useState } from "react";
import { isAndroid } from "@/lib/native";

/**
 * «Laboratorio»: funciones nuevas que se prueban solo en ONDA Test (paquete
 * app.onda.music.test) antes de pasar a la app oficial. En la web se activan en
 * desarrollo o abriendo la página con ?lab=1 (para probarlas desde el PC).
 */
const KEY = "onda.lab.enabled";
let testApp: boolean | null = null;
const listeners = new Set<(value: boolean) => void>();

function webOverride(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const param = new URLSearchParams(window.location.search).get("lab");
    if (param === "1") localStorage.setItem(KEY, "1");
    if (param === "0") localStorage.removeItem(KEY);
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function isTestAppId(appId: string | null | undefined): boolean {
  return Boolean(appId?.endsWith(".test"));
}

export async function detectLabEnabled(): Promise<boolean> {
  if (testApp !== null) return testApp;
  let enabled = process.env.NODE_ENV !== "production" || webOverride();
  if (!enabled && isAndroid()) {
    try {
      const { App } = await import("@capacitor/app");
      enabled = isTestAppId((await App.getInfo()).id);
    } catch {
      enabled = false;
    }
  }
  testApp = enabled;
  listeners.forEach((listener) => listener(enabled));
  return enabled;
}

export function useLabEnabled(): boolean {
  const [enabled, setEnabled] = useState(testApp ?? false);
  useEffect(() => {
    listeners.add(setEnabled);
    void detectLabEnabled().then(setEnabled);
    return () => { listeners.delete(setEnabled); };
  }, []);
  return enabled;
}
