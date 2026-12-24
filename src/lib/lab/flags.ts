"use client";

import { useEffect, useState } from "react";
import { detectChannel, isOn, isTestAppId, useChannel, type Channel } from "@/lib/channel";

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

export { isTestAppId };

export async function detectLabEnabled(): Promise<boolean> {
  if (testApp !== null) return testApp;
  let enabled = process.env.NODE_ENV !== "production" || webOverride();
  if (!enabled) enabled = (await detectChannel()) === "android-test";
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

/**
 * Funciones del Laboratorio que ya pasaron a la app oficial de Android. Allí se ven en
 * «Extras» (sin el resto del Laboratorio); en ONDA Test siguen en el Laboratorio completo.
 * La web aún no las tiene. Para pasar otra, añade el id de su tarjeta (ver LabView).
 */
export const GRADUATED_LAB_CARDS: ReadonlySet<string> = new Set([
  "car-mode", "translated-lyrics", "status-clip", "fusion", "shared-playlist",
  "genre-roulette", "pulse", "roulette", "second-chance", "capsule", "guess", "rediscover", "fit",
  "focus", "sleep", "time", "blend", "weather", "clock", "trivia", "places", "run", "gestures", "alarm",
  // Sin tarjeta: vive en el panel del Jam.
  "jam-duel",
]);
export const EXTRAS_CHANNELS: readonly Channel[] = ["android"];
/**
 * Las que tienen un sitio propio en la app oficial y no se repiten en «Extras»: la fusión
 * en la Biblioteca, la playlist en común en el chat, las letras traducidas en
 * Configuración, el clip en «Compartir» de la canción y el modo coche en el menú de tu cuenta.
 */
export const PLACED_LAB_CARDS: ReadonlySet<string> = new Set(["fusion", "shared-playlist", "translated-lyrics", "status-clip", "car-mode"]);

/** "lab": Laboratorio completo · "extras": solo lo que pasó a la oficial · "none": nada. */
export type LabAccess = "lab" | "extras" | "none";

export function useLabAccess(): LabAccess {
  const lab = useLabEnabled();
  const channel = useChannel();
  if (lab) return "lab";
  return isOn(channel, EXTRAS_CHANNELS) ? "extras" : "none";
}

/** ¿Está disponible esta función (por id de tarjeta) en este canal? */
export function useLabFeature(id: string): boolean {
  const access = useLabAccess();
  return access === "lab" || (access === "extras" && GRADUATED_LAB_CARDS.has(id));
}
