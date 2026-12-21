"use client";

import { useEffect, useState } from "react";
import { isAndroid, Onda } from "@/lib/native";
import type { Track } from "@/lib/types";

/** BPM y tonalidad conocidos de una canción. */
export interface MixBadge { bpm: number; camelot: string; tone: string }

/**
 * BPM y tonalidad de las canciones de la lista del Mix, solo de lo ya analizado
 * (al editar una transición o al sonar el Mix). No pide nada a YouTube: lo que
 * falte simplemente no se muestra. `refresh` cambia para volver a leer la caché.
 */
export function useMixAnalyses(tracks: readonly Track[], refresh = 0): Map<string, MixBadge> {
  const [badges, setBadges] = useState<Map<string, MixBadge>>(() => new Map());
  const keys = tracks.map((track) => track.key).filter(Boolean).join("|");
  useEffect(() => {
    if (!isAndroid() || !keys) return;
    let alive = true;
    Onda.cachedAnalyses({ keys: keys.split("|").slice(0, 500) })
      .then(({ items }) => {
        if (!alive) return;
        const next = new Map<string, MixBadge>();
        for (const item of items ?? []) {
          if (item.key && item.bpm > 0) next.set(item.key, { bpm: item.bpm, camelot: item.camelot ?? "", tone: item.tone ?? "" });
        }
        setBadges(next);
      })
      // Una versión anterior del APK no tiene el método: la lista se ve sin datos.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [keys, refresh]);
  return badges;
}

/** Color de la clave Camelot (rueda: 1 a 12, como en las apps de DJ). */
export function camelotColor(camelot: string): string {
  const hour = Number.parseInt(camelot, 10);
  if (!Number.isFinite(hour) || hour < 1 || hour > 12) return "hsl(0 0% 40%)";
  const minor = /A$/i.test(camelot);
  return `hsl(${((hour - 1) * 30 + 140) % 360} 70% ${minor ? 42 : 52}%)`;
}
