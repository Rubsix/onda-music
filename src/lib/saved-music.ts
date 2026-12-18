"use client";

import { getListeningHistory } from "@/lib/listening-history";
import { isAndroid, Onda } from "@/lib/native";
import { getOfflineEntries } from "@/lib/offline";
import type { Track } from "@/lib/types";

/**
 * «Escuchar lo guardado»: cuando YouTube rechaza la red, todo lo que ya está en el teléfono
 * (descargado o entero en la caché de audio) sigue sonando sin pedirle nada a YouTube. Se arma
 * con lo que la app conoce con sus datos completos: descargas, la cola actual y el historial.
 */
export function savedCandidates(
  downloads: readonly { track: Track }[],
  queue: readonly Track[],
  history: readonly { track: Track }[],
): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const track of [...downloads.map((entry) => entry.track), ...queue, ...history.map((entry) => entry.track)]) {
    if (!track?.key || !track.title || seen.has(track.key)) continue;
    seen.add(track.key);
    out.push(track);
  }
  return out;
}

/** Baraja sin tocar la lista original (Fisher–Yates); `random` inyectable para las pruebas. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Las canciones que suenan sin YouTube, barajadas. Vacío fuera de Android o si no hay ninguna. */
export async function savedMusic(queue: readonly Track[]): Promise<Track[]> {
  if (!isAndroid()) return [];
  const candidates = savedCandidates(getOfflineEntries(), queue, getListeningHistory());
  if (!candidates.length) return [];
  const { keys } = await Onda.offlineKeys({ keys: candidates.map((track) => track.key) });
  const playable = new Set(keys);
  return shuffled(candidates.filter((track) => playable.has(track.key)));
}
