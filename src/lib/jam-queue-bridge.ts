import type { Track } from "@/lib/types";

/**
 * Puente entre la cola del reproductor y el Jam. Mientras eres invitado, «Añadir a la
 * cola» y «Quitar de la cola» van al Jam (la cola es la del anfitrión). Devuelve true
 * cuando el Jam se encargó y el reproductor no debe tocar su cola local.
 */
export interface JamQueueBridge {
  add(track: Track): boolean;
  remove(track: Track): boolean;
}

let bridge: JamQueueBridge | null = null;

export function setJamQueueBridge(next: JamQueueBridge | null): () => void {
  bridge = next;
  return () => { if (bridge === next) bridge = null; };
}

export function jamQueueBridge(): JamQueueBridge | null {
  return bridge;
}
