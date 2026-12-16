"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/hooks/player";
import { djRefillTracks, needsDjRefill } from "@/lib/dj-live";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";

/**
 * Radio infinita de DJ Livi: cuando a la sesión le quedan pocas canciones,
 * añade más parecidas a lo último que sonó, sin cambiar de sesión, así Livi
 * sigue presentándolas con su voz en vez de terminar.
 */
export default function DjEndlessRadio() {
  const p = usePlayer();
  const latest = useRef(p);
  latest.current = p;
  const busy = useRef(false);
  const lastAttempt = useRef("");
  const { contextId, queue, queueIndex } = p;

  useEffect(() => {
    if (busy.current || !needsDjRefill(contextId, queue.length, queueIndex)) return;
    // Un intento por longitud de cola: si no hubo resultados no se reintenta en bucle.
    const attempt = `${contextId}:${queue.length}`;
    if (lastAttempt.current === attempt) return;
    lastAttempt.current = attempt;
    busy.current = true;
    const seeds = queue.slice(Math.max(0, queueIndex - 4), queueIndex + 1);
    void fetchSmartRecommendations(seeds, 12)
      .then((recommendations) => {
        const now = latest.current;
        if (now.contextId !== contextId) return;
        const fresh = djRefillTracks(now.queue, recommendations);
        if (fresh.length) now.syncQueue([...now.queue, ...fresh], now.queueIndex, now.contextId);
      })
      .catch(() => { /* sin red: se reintenta cuando cambie la cola */ })
      .finally(() => { busy.current = false; });
  }, [contextId, queue, queueIndex]);

  return null;
}
