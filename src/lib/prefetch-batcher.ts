import type { Track } from "@/lib/types";

/**
 * Agrupa las filas visibles: solo 3 pistas por lote, sin mensajes bridge por cada render.
 * La espera es corta a propósito: en táctil la fila recibe pointerenter al apoyar el dedo,
 * ~100–200 ms antes del click. Con 180 ms la precarga salía DESPUÉS del toque y no
 * adelantaba nada; con 40 ms la resolución ya va en vuelo cuando llega el play.
 */
export function createPrefetchBatcher(send: (tracks: Track[]) => Promise<unknown>, delay = 40, max = 3) {
  const pending = new Map<string, Track>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    add(track: Track) {
      if (!track.key || pending.has(track.key) || pending.size >= max) return;
      pending.set(track.key, track);
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        const tracks = [...pending.values()]; pending.clear();
        if (tracks.length) void send(tracks).catch(() => undefined); // la precarga no cambia la canción ni muestra un falso fallo
      }, delay);
    },
    cancel() { if (timer) clearTimeout(timer); timer = null; pending.clear(); },
  };
}
