/** «Lista a la medida»: canciones que suman justo el tiempo que tienes (un viaje, una ducha…). */
import type { Track } from "@/lib/types";

type Random = () => number;

export interface FittedList {
  tracks: Track[];
  totalMs: number;
}

const MIN_TRACK_MS = 60_000;
const MAX_TRACK_MS = 12 * 60_000;

function shuffle<T>(items: readonly T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Elige canciones al azar sin pasarse del objetivo y luego cambia alguna por otra que acerque el
 * total. Con una biblioteca normal queda a menos de 30 s del tiempo pedido.
 */
export function fitToDuration(source: readonly Track[], targetMs: number, random: Random = Math.random): FittedList {
  const seen = new Set<string>();
  const candidates = shuffle(source.filter((track) => {
    if (!track?.key || seen.has(track.key) || track.durationMs < MIN_TRACK_MS || track.durationMs > MAX_TRACK_MS) return false;
    seen.add(track.key);
    return true;
  }), random).slice(0, 800);
  const chosen: Track[] = [];
  const rest: Track[] = [];
  let total = 0;
  for (const track of candidates) {
    if (total + track.durationMs <= targetMs) { chosen.push(track); total += track.durationMs; }
    else rest.push(track);
  }
  // Una más si cabe con poco exceso (mejor 30 s de más que 3 min de menos).
  const gap = targetMs - total;
  if (gap > 20_000 && rest.length) {
    let best = -1;
    for (let i = 0; i < rest.length; i++) {
      const over = total + rest[i].durationMs - targetMs;
      if (Math.abs(over) < gap && (best < 0 || Math.abs(over) < Math.abs(total + rest[best].durationMs - targetMs))) best = i;
    }
    if (best >= 0) { total += rest[best].durationMs; chosen.push(rest.splice(best, 1)[0]); }
  }
  // Cambios uno por uno mientras acerquen el total al objetivo.
  for (let pass = 0; pass < 3 && Math.abs(targetMs - total) > 5_000; pass++) {
    let improved = false;
    for (let i = 0; i < chosen.length && !improved; i++) {
      for (let j = 0; j < rest.length; j++) {
        const next = total - chosen[i].durationMs + rest[j].durationMs;
        if (Math.abs(targetMs - next) + 1_000 < Math.abs(targetMs - total)) {
          const swapped = chosen[i];
          chosen[i] = rest[j];
          rest[j] = swapped;
          total = next;
          improved = true;
          break;
        }
      }
    }
    if (!improved) break;
  }
  return { tracks: chosen, totalMs: total };
}
