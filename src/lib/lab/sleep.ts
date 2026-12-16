/** Modo dormir: música cada vez más tranquila + sonido de fondo + apagado con fundido largo. */
import type { Track } from "@/lib/types";

/** Búsquedas de más movidas a más calmadas: la cola va bajando de energía. */
export const SLEEP_STAGES: readonly string[][] = [
  ["acoustic chill", "acústico relajante"],
  ["piano relajante", "soft piano sleep"],
  ["ambient sleep music", "música para dormir"],
];

/** Junta las etapas en orden (primero lo menos calmado) hasta llenar el tiempo pedido. */
export function buildSleepQueue(stages: readonly Track[][], minutes: number): Track[] {
  const targetMs = minutes * 60_000 + 10 * 60_000;
  const share = targetMs / Math.max(1, stages.length);
  const out: Track[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (let index = 0; index < stages.length && total < targetMs; index++) {
    const last = index === stages.length - 1;
    let stageMs = 0;
    for (const track of stages[index]) {
      if (total >= targetMs || (!last && stageMs >= share)) break;
      if (seen.has(track.key)) continue;
      seen.add(track.key);
      out.push(track);
      const length = track.durationMs > 0 ? track.durationMs : 210_000;
      stageMs += length;
      total += length;
    }
  }
  return out;
}
