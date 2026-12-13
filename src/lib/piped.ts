/**
 * Piped (API pública) como fuente de audio directo. La red pública cambia
 * mucho (instancias que mueren): la lista oficial dice que hay que parsearla
 * dinámicamente, así que se obtiene en vivo con respaldo hardcodeado.
 */

const LIST_URLS = [
  // Espejo JSON (jsDelivr) de la lista oficial, regenerado a diario.
  "https://cdn.jsdelivr.net/gh/jayxdcode/piped-instances@main/public/minimal.json",
  // Agregador oficial (parseo tolerante: array o { instances }).
  "https://piped-instances.kavin.rocks/",
];

/** Respaldo verificado vivo (2026-09-29). */
const HARDCODED = ["https://pipedapi.ducks.party", "https://api.piped.private.coffee"];

let listCache: { at: number; bases: string[] } | null = null;
const LIST_TTL_MS = 24 * 3600_000;

/** Síncrona: caché vigente o respaldo; refresca en fondo si toca. */
export function liveInstancesFast(): string[] {
  if (listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.bases;
  void refreshLiveInstances();
  if (listCache && listCache.bases.length > 0) return listCache.bases;
  return HARDCODED;
}

async function refreshLiveInstances(): Promise<string[]> {
  for (const u of LIST_URLS) {
    try {
      const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(4000) : undefined;
      const r = await fetch(u, signal ? { signal } : undefined);
      if (!r.ok) continue;
      const d = (await r.json()) as unknown;
      const arr = (
        Array.isArray(d) ? d : (d as { instances?: unknown })?.instances
      ) as Array<{ api_url?: string }> | undefined;
      const bases = (arr ?? [])
        .map((i) => (typeof i?.api_url === "string" ? i.api_url.replace(/\/$/, "") : ""))
        .filter((b) => b.startsWith("https://"));
      if (bases.length > 0) {
        const uniq = [...new Set(bases)].slice(0, 6);
        listCache = { at: Date.now(), bases: uniq };
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem("onda.pipedlist", JSON.stringify(listCache));
          }
        } catch {
          /* noop */
        }
        return uniq;
      }
    } catch {
      /* siguiente fuente */
    }
  }
  if (!listCache) listCache = { at: 0, bases: HARDCODED };
  return listCache.bases.length > 0 ? listCache.bases : HARDCODED;
}

/** URLs base de API vivas (caché 24h en memoria + localStorage). */
export async function getLiveInstances(): Promise<string[]> {
  if (listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.bases;
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem("onda.pipedlist");
      if (raw) {
        const d = JSON.parse(raw) as { at: number; bases: string[] };
        if (Date.now() - d.at < LIST_TTL_MS && Array.isArray(d.bases) && d.bases.length > 0) {
          listCache = d;
          return d.bases;
        }
      }
    }
  } catch {
    /* noop */
  }
  return refreshLiveInstances();
}

import { selectQualityStream, type DownloadQuality } from "@/lib/download-quality";

export interface PipedAudio {
  url?: string;
  format?: string;
  codec?: string;
  mimeType?: string;
  bitrate?: number;
}

export interface PipedPick {
  url: string;
  mime: string;
  bitrate: number;
}

/** Mejor audio: m4a/AAC (universal) primero, opus/webm después, más bitrate. */
export function pickPipedAudio(data: unknown, quality?: DownloadQuality): PipedPick | null {
  // Con calidad explícita se respeta la preferencia de descarga (idéntico al
  // comportamiento histórico); sin ella, mejor AAC/m4a primero (versión web).
  if (quality !== undefined) {
    const audios = (data as { audioStreams?: PipedAudio[] } | null)?.audioStreams;
    if (!Array.isArray(audios)) return null;
    const valid = audios.filter((a) => a?.url && a.url.startsWith("https://"));
    const picked = selectQualityStream(valid, quality);
    return picked ? { url: picked.url as string, mime: picked.mimeType ?? "", bitrate: picked.bitrate ?? 0 } : null;
  }
  const audios = (data as { audioStreams?: PipedAudio[] } | null)?.audioStreams;
  if (!Array.isArray(audios)) return null;
  let best: PipedPick | null = null;
  let bestScore = -1;
  for (const a of audios) {
    if (!a?.url || !a.url.startsWith("https://")) continue;
    const sig = `${a.format ?? ""} ${a.codec ?? ""} ${a.mimeType ?? ""}`.toLowerCase();
    const fmt =
      sig.includes("m4a") || sig.includes("mp4a") || sig.includes("aac") || sig.includes("mp4")
        ? 2
        : sig.includes("opus") || sig.includes("webm") || sig.includes("ogg")
          ? 1
          : 0;
    const score = fmt * 10_000_000 + (a.bitrate ?? 0);
    if (score > bestScore) {
      bestScore = score;
      best = { url: a.url, mime: a.mimeType ?? "", bitrate: a.bitrate ?? 0 };
    }
  }
  return best;
}
