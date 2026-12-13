/**
 * Resolución de stream de audio por videoId (compartida): gana la primera
 * URL de la carrera entre proveedores — mismo esquema que el reproductor
 * principal, pero como módulo independiente para contextos públicos
 * (p. ej. la página de buzon, que no usa el provider del player).
 *
 * Patas (paralelas, ~12 s máximo):
 *  1. /api/yt/audio  — extracción Innertube en nuestro servidor
 *  2. /api/yt/stream — nuestra ruta con caché CDN
 *  3-5. Instancias Piped vivas (directo al API público)
 *
 * Caché: memoria + localStorage `onda.st.<videoId>` (mismo formato y TTL
 * que el player: los streams ya resueltos en la app sirven aquí y a la
 * inversa, y viceversa).
 */

import { apiFetch } from "@/lib/backend";
import { liveInstancesFast, pickPipedAudio } from "./piped";

const STREAM_TTL_MS = 4 * 3600_000;
const RACE_TIMEOUT_MS = 12_000;
const NEG_TTL_MS = 5 * 60_000;

const mem = new Map<string, { url: string; at: number }>();
const neg = new Map<string, number>();
const inflight = new Map<string, Promise<string | null>>();

const okUrl = (u: unknown): string | null =>
  typeof u === "string" && u.startsWith("https://") ? u : null;

const timeout = (ms: number) =>
  typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(ms) : undefined;

function getCached(videoId: string): string | null {
  const m = mem.get(videoId);
  if (m && Date.now() - m.at < STREAM_TTL_MS) return m.url;
  try {
    const raw = localStorage.getItem(`onda.st.${videoId}`);
    if (raw) {
      const d = JSON.parse(raw) as { url?: string; at?: number };
      if (d?.url && typeof d.at === "number" && Date.now() - d.at < STREAM_TTL_MS) {
        mem.set(videoId, { url: d.url, at: d.at });
        return d.url;
      }
    }
  } catch {
    /* noop */
  }
  return null;
}

function cache(videoId: string, url: string): void {
  const rec = { url, at: Date.now() };
  mem.set(videoId, rec);
  try {
    localStorage.setItem(`onda.st.${videoId}`, JSON.stringify(rec));
  } catch {
    /* noop */
  }
}

/** La URL ya no sirve (fallo de reproducción): descártala y marca negativa. */
export function invalidateStreamUrl(videoId: string): void {
  mem.delete(videoId);
  neg.set(videoId, Date.now());
  try {
    localStorage.removeItem(`onda.st.${videoId}`);
  } catch {
    /* noop */
  }
}

/** Lee la URL cachéada sin lanzar ninguna resolución (null = sin caché). */
export function peekStreamUrl(videoId: string): string | null {
  return getCached(videoId);
}

/* --------------------------------- patas -------------------------------- */

async function legSrv(videoId: string): Promise<string | null> {
  const res = await apiFetch(`/api/yt/audio?videoId=${encodeURIComponent(videoId)}`, {
    signal: timeout(11_000),
  });
  if (!res.ok) return null;
  const d = (await res.json().catch(() => ({}))) as { url?: string };
  return okUrl(d?.url);
}

async function legRoute(videoId: string): Promise<string | null> {
  const res = await apiFetch(`/api/yt/stream?videoId=${encodeURIComponent(videoId)}`, {
    signal: timeout(6_000),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const d = (await res.json().catch(() => ({}))) as { url?: string };
  return okUrl(d?.url);
}

async function legDirect(base: string, videoId: string): Promise<string | null> {
  const res = await fetch(`${base}/streams/${videoId}`, {
    signal: timeout(6_000),
    cache: "no-store",
  });
  if (!res.ok) return null;
  const d = (await res.json().catch(() => ({}))) as unknown;
  const best = pickPipedAudio(d);
  return best ? best.url : null;
}

/* --------------------------------- API ---------------------------------- */

/**
 * Resuelve (y cachea) el audio directo de un video. `null` = ninguna pata
 * devolvió URL en el tiempo límite (intentar de nuevo más tarde).
 * Con `force` se ignora el veredicto negativo reciente (reintento manual).
 */
export function resolveStreamUrl(videoId: string, opts?: { force?: boolean }): Promise<string | null> {
  const hit = getCached(videoId);
  if (hit) return Promise.resolve(hit);
  if (!opts?.force) {
    const n = neg.get(videoId);
    if (n && Date.now() - n < NEG_TTL_MS) return Promise.resolve(null);
  }
  const running = inflight.get(videoId);
  if (running) return running;

  const bases = liveInstancesFast().slice(0, 3);
  const legs: Array<() => Promise<string | null>> = [
    () => legSrv(videoId).catch(() => null),
    () => legRoute(videoId).catch(() => null),
    ...bases.map((b) => () => legDirect(b, videoId).catch(() => null)),
  ];

  const q = new Promise<string | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      fail();
      resolve(null);
    }, RACE_TIMEOUT_MS);
    let pending = legs.length;
    const onLeg = (url: string | null) => {
      if (settled) return;
      if (url) {
        settled = true;
        clearTimeout(timer);
        cache(videoId, url);
        resolve(url);
        return;
      }
      pending -= 1;
      if (pending <= 0) {
        settled = true;
        clearTimeout(timer);
        fail();
        resolve(null);
      }
    };
    const fail = () => {
      if (neg.size > 500) neg.clear();
      neg.set(videoId, Date.now());
    };
    legs.forEach((run) => {
      void run().then(onLeg);
    });
  })
    .finally(() => inflight.delete(videoId)) as Promise<string | null>;

  inflight.set(videoId, q);
  return q;
}
