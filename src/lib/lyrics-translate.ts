"use client";

import { apiFetch } from "@/lib/backend";
import { requestLyricTranslation } from "@/lib/lyrics-below";
import { isAndroid } from "@/lib/native";

/**
 * Traducción de letras por líneas (batches), con caché local por canción.
 *
 * Las letras llegan de Spotify sincronizadas (líneas con startMs). Para
 * traducir sin romper el sync, cada línea se traduce por separado (el
 * arranque en ms se conserva) y el resultado se cachea en localStorage por
 * track.key, así la segunda vez es instantáneo. El endpoint de la app acepta
 * batches de líneas (varios `q` en una llamada a Google), por lo que una
 * letra completa cuesta ~8 requests.
 */

const CACHE_KEY = "onda.lyrics_tr_es:v1";
const BATCH = 24;
const CONCURRENCY = 6;
const MAX_CACHED_TRACKS = 30;

interface CacheEntry {
  at: number;
  lines: (string | null)[];
  /** Huella de la letra: si cambia el proveedor, los números de línea ya no corresponden. */
  source?: string;
}

type CacheMap = Record<string, CacheEntry>;

function readCache(): CacheMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as CacheMap) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(map: CacheMap): void {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(map).sort((a, b) => b[1].at - a[1].at);
    const trimmed: CacheMap = {};
    for (const [k, v] of entries.slice(0, MAX_CACHED_TRACKS)) trimmed[k] = v;
    localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    /* sin espacio: se traduce igual, sin persistir */
  }
}

function lyricsFingerprint(lines: { words: string }[]): string {
  let hash = 5381;
  for (const { words } of lines) for (const char of `${words ?? ""}\n`) hash = (Math.imul(hash, 33) ^ char.codePointAt(0)!) >>> 0;
  return `${lines.length}:${hash.toString(36)}`;
}

async function translateBatch(texts: string[]): Promise<(string | null)[]> {
  const res = await apiFetch("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lines: texts, to: "es" }),
  });
  const d = (await res.json().catch(() => ({}))) as { ok?: boolean; texts?: (string | null)[]; error?: string };
  if (!d.ok || !Array.isArray(d.texts)) throw new Error(d.error ?? "translate_failed");
  return d.texts;
}

/**
 * Traduce las líneas que no estén vacías (las demás quedan null = se muestra
 * el original). Devuelve el arreglo alineado con `lines` y avisa del progreso
 * (0..1) y de cada línea lista (`onLine`) a medida que llegan. Si
 * `signal.aborted` deja de aplicar resultados.
 */
export async function translateLyricsLines(
  trackKey: string,
  lines: { startMs: number; words: string }[],
  onProgress: (p: number) => void,
  signal: { aborted: boolean },
  onLine?: (idx: number, text: string) => void,
): Promise<(string | null)[]> {
  const cache = readCache();
  const source = lyricsFingerprint(lines);
  const cached = cache[trackKey]?.source === source ? cache[trackKey].lines : undefined;
  const out: (string | null)[] = lines.map(() => null);

  let todo = 0;
  let done = 0;
  const jobs: { idx: number }[] = [];
  lines.forEach((l, idx) => {
    const w = (l.words ?? "").trim();
    if (!w || w === "♪") return;
    if (cached && cached[idx]) {
      out[idx] = cached[idx];
      onLine?.(idx, cached[idx]);
      done++;
      todo++;
    } else {
      jobs.push({ idx });
      todo++;
    }
  });

  if (todo > 0) onProgress(Math.min(1, done / todo));

  // En Android traduce el propio teléfono: Google rechaza las IP de servidores, así que
  // /api/translate (desde spotv3) casi siempre falla. Si el teléfono tampoco puede, sigue
  // con el servidor.
  // Mismas líneas que la traducción de Configuración, para compartir su caché.
  if (isAndroid() && jobs.length) {
    const filled = lines.map((line, idx) => ({ idx, words: (line.words ?? "").trim() })).filter((line) => line.words);
    const translated = await requestLyricTranslation(trackKey, filled.map((line) => line.words)).catch(() => null);
    if (translated && !signal.aborted) {
      filled.forEach((line, i) => {
        const text = translated.lines[i]?.trim();
        if (!text || line.words === "♪") return;
        out[line.idx] = text;
        onLine?.(line.idx, text);
      });
      onProgress(1);
      cache[trackKey] = { at: Date.now(), lines: out, source };
      writeCache(cache);
      return out;
    }
  }

  // Batches de índice contiguo: un request traduce hasta BATCH líneas.
  const batches: { idx: number }[][] = [];
  for (let i = 0; i < jobs.length; i += BATCH) batches.push(jobs.slice(i, i + BATCH));

  let consecutiveFails = 0;
  let b = 0;
  const worker = async () => {
    while (!signal.aborted) {
      const batch = batches[b++];
      if (!batch) return;
      try {
        const texts = await translateBatch(batch.map((j) => lines[j.idx].words.trim()));
        if (signal.aborted) return;
        batch.forEach((j, i) => {
          // Sin traducción se queda en null: se ve el original y se reintenta la próxima vez.
          const t = texts[i];
          if (!t) return;
          out[j.idx] = t;
          onLine?.(j.idx, t);
        });
        done += batch.length;
        consecutiveFails = 0;
      } catch {
        consecutiveFails++;
        if (consecutiveFails >= 3) signal.aborted = true;
      }
      if (todo > 0) onProgress(Math.min(1, done / todo));
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, worker));

  if (!signal.aborted) {
    cache[trackKey] = { at: Date.now(), lines: out, source };
    writeCache(cache);
  }
  return out;
}
