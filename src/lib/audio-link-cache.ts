/**
 * Caché de enlaces de audio del servidor (`/api/yt/audio` y `/api/yt/stream`).
 *
 * Los enlaces de googlevideo van firmados y caducan a las ~6 h (`expire` en la URL). La web los
 * reutiliza hasta 4 h desde que los recibe, así que aquí solo se reparten mientras les quede ese
 * tiempo de vida. Antes se guardaban 4 h en memoria y hasta 28 h en la CDN: llegaban caducados.
 */

import { isSelectableDownloadQuality, type SelectableDownloadQuality } from "@/lib/download-quality";

/** Lo que la web guarda un enlace (`STREAM_TTL_MS` en player.tsx y stream-race.ts). */
export const CLIENT_LINK_TTL_MS = 4 * 3600_000;
/** Vida supuesta cuando el enlace no declara su caducidad. */
const DEFAULT_LIFETIME_MS = 6 * 3600_000;
/** Para que una canción que empieza al final del plazo no se quede sin enlace a la mitad. */
const SAFETY_MARGIN_MS = 10 * 60_000;
const MAX_ENTRIES = 2000;

export interface AudioLinkRequest {
  /** La app pide un enlace recién sacado (`fresh=1`): no se lee ninguna copia. */
  fresh: boolean;
  /** Calidad elegida para una descarga; sin ella, la selección normal de la web. */
  quality?: SelectableDownloadQuality;
  key: string;
}

export function parseAudioLinkRequest(params: URLSearchParams, videoId: string): AudioLinkRequest {
  const raw = params.get("quality");
  const quality = isSelectableDownloadQuality(raw) ? raw : undefined;
  return { fresh: params.get("fresh") === "1", quality, key: `${videoId}:${quality ?? ""}` };
}

/** Hasta cuándo se puede repartir un enlace sin que caduque en manos de quien lo recibe. */
export function shareableUntil(url: string, now: number): number {
  let expiresAt = now + DEFAULT_LIFETIME_MS;
  try {
    const declared = Number(new URL(url).searchParams.get("expire"));
    if (Number.isFinite(declared) && declared > 0) expiresAt = Math.min(expiresAt, declared * 1000);
  } catch {
    /* sin caducidad legible: la supuesta */
  }
  return expiresAt - CLIENT_LINK_TTL_MS - SAFETY_MARGIN_MS;
}

export class AudioLinkCache<T extends { url: string }> {
  private readonly entries = new Map<string, { value: T; until: number }>();

  get(request: AudioLinkRequest, now = Date.now()): { value: T; until: number } | null {
    if (request.fresh) return null;
    const hit = this.entries.get(request.key);
    if (!hit) return null;
    if (hit.until > now) return hit;
    this.entries.delete(request.key);
    return null;
  }

  /** Guarda el enlace si aún se puede repartir y devuelve hasta cuándo. */
  set(request: AudioLinkRequest, value: T, now = Date.now()): number {
    const until = shareableUntil(value.url, now);
    if (until > now) {
      if (this.entries.size >= MAX_ENTRIES) this.entries.clear();
      this.entries.set(request.key, { value, until });
    } else {
      this.entries.delete(request.key);
    }
    return until;
  }
}

/** Cabeceras para la CDN: nunca más allá del plazo, y sin copias cuando se pidió uno nuevo. */
export function audioLinkHeaders(request: AudioLinkRequest, until: number, now = Date.now()): Record<string, string> {
  const seconds = Math.floor((until - now) / 1000);
  if (request.fresh || seconds <= 0) return { "cache-control": "no-store" };
  return { "cache-control": `public, s-maxage=${seconds}` };
}
