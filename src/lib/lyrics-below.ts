"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/backend";
import { translateLyricLines } from "@/lib/lab/translate";
import { isAndroid, Onda } from "@/lib/native";

/**
 * «Letras traducidas» (Configuración): con la opción activa, cada línea de la letra
 * muestra debajo su traducción al español. En Android traduce el propio teléfono.
 */
const KEY = "onda.lyrics.translateBelow";
const EVENT = "onda:lyrics-below";

export function translatedLyricsOn(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function setTranslatedLyricsOn(on: boolean): void {
  try { if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch { /* noop */ }
  window.dispatchEvent(new Event(EVENT));
}

export function useTranslatedLyricsOn(): boolean {
  return useSyncExternalStore(
    (notify) => { window.addEventListener(EVENT, notify); window.addEventListener("storage", notify); return () => { window.removeEventListener(EVENT, notify); window.removeEventListener("storage", notify); }; },
    translatedLyricsOn,
    () => false,
  );
}

/** Traduce las líneas (con caché). Lanza un error con mensaje si Google bloquea la red. */
export function requestLyricTranslation(key: string, lines: readonly string[]): Promise<{ lines: string[]; source: string } | null> {
  return translateLyricLines(key, [...lines], {
    android: isAndroid(),
    native: (list) => Onda.translateLyrics({ lines: list }),
    server: async (clean) => {
      const response = await apiFetch("/api/lab/translate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lines: clean }),
        signal: AbortSignal.timeout(12_000),
      });
      const body = await response.json().catch(() => null) as { ok?: boolean; lines?: string[]; source?: string } | null;
      return body?.ok && Array.isArray(body.lines) ? { lines: body.lines, source: body.source ?? "" } : null;
    },
  });
}

/**
 * Traducción, línea a línea, de la letra de la canción que suena, si la opción está
 * activa. Devuelve null mientras no hay traducción o si la letra ya está en español.
 */
export function useLyricsBelow(trackKey: string | null | undefined, lines: readonly { words: string }[]): (string | null)[] | null {
  const on = useTranslatedLyricsOn();
  const [result, setResult] = useState<{ key: string; count: number; lines: (string | null)[] } | null>(null);
  useEffect(() => {
    if (!on || !trackKey || !lines.length) return;
    let alive = true;
    const filled = lines.map((line, index) => ({ index, words: line.words.trim() })).filter((line) => line.words);
    if (!filled.length) return;
    void requestLyricTranslation(trackKey, filled.map((line) => line.words))
      .then((translated) => {
        if (!alive || !translated || translated.source === "es") return;
        const out = new Array<string | null>(lines.length).fill(null);
        filled.forEach((line, i) => {
          const text = translated.lines[i]?.trim();
          if (text && text.toLowerCase() !== line.words.toLowerCase()) out[line.index] = text;
        });
        setResult({ key: trackKey, count: lines.length, lines: out });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [on, trackKey, lines]);
  return on && result && result.key === trackKey && result.count === lines.length ? result.lines : null;
}
