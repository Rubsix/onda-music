"use client";

import { useEffect } from "react";

/** Registra el service worker (solo producción): shell offline + audio guardado. */
export function SwRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        // Revalida una vez por hora por si hubo despliegue nuevo.
        window.setInterval(() => {
          reg.update().catch(() => undefined);
        }, 3600_000);
      })
      .catch(() => undefined);
  }, []);
  return null;
}
