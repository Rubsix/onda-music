"use client";

import { useEffect } from "react";
import { isAndroid } from "@/lib/native";
import { buildPartyAppIntentUri, isAndroidBrowser, jamAppOpenAlreadyFellBack } from "@/lib/jam-app-open";

/**
 * Salto a la app instalada desde la página pública de la Wrapped Party (navegador
 * Android), como en el Buzón: el INTENT no depende de que Google haya verificado los
 * App Links. Si ONDA no está, vuelve aquí con noapp=1 y se juega en el navegador.
 */
export default function PartyAppJump({ code }: { code: string }) {
  useEffect(() => {
    if (typeof window === "undefined" || isAndroid()) return;
    if (!isAndroidBrowser(navigator.userAgent, false)) return;
    if (jamAppOpenAlreadyFellBack(window.location.search)) return;
    const uri = buildPartyAppIntentUri(code, window.location.href.split("?")[0]);
    if (!uri) return;
    const timer = window.setTimeout(() => { window.location.href = uri; }, 600);
    return () => window.clearTimeout(timer);
  }, [code]);
  return null;
}
