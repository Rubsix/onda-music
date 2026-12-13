"use client";

import { useEffect } from "react";
import { isAndroid } from "@/lib/native";
import {
  buildGiftAppIntentUri,
  isAndroidBrowser,
  jamAppOpenAlreadyFellBack,
} from "@/lib/jam-app-open";

/**
 * Salto a la app instalada desde la página PÚBLICA del regalo (navegador Android).
 * El INTENT nativo no depende de que Google haya verificado los App Links del
 * dominio: si ONDA está instalada se abre directamente y reproduce la
 * dedicatoria dentro (onda://gift); si no, el fallback vuelve a esta misma
 * página con noapp=1 y se reproduce en el navegador sin volver a intentarlo.
 */
export default function GiftAppJump({ code }: { code: string }) {
  useEffect(() => {
    if (typeof window === "undefined" || isAndroid()) return;
    if (!isAndroidBrowser(navigator.userAgent, false)) return;
    if (jamAppOpenAlreadyFellBack(window.location.search)) return;
    const uri = buildGiftAppIntentUri(code, window.location.href.split("?")[0]);
    if (!uri) return;
    const timer = window.setTimeout(() => { window.location.href = uri; }, 600);
    return () => window.clearTimeout(timer);
  }, [code]);
  return null;
}
