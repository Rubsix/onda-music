"use client";

import { useCallback, useEffect, useRef } from "react";
import { getBackendUrl } from "@/lib/backend";
import { isOnline } from "@/lib/connectivity";
import { getDataSaver } from "@/lib/data-saver";
import { isAndroid, Onda } from "@/lib/native";
import type { Track } from "@/lib/types";

/**
 * Prepara (busca el video y saca el enlace de audio, SIN descargar música) las
 * canciones que se ven en pantalla cuando el usuario deja de desplazarse.
 * Medido en el teléfono: una canción sin preparar tardaba 2,7–3,6 s en sonar y
 * una preparada 0,6 s; ~2 s eran solo encontrar el audio.
 *
 * - Una fila cuenta si queda visible al menos SETTLE_MS (no mientras pasa volando).
 * - Lotes de hasta BATCH_MAX canciones; el teléfono resuelve 2 a la vez y, si la
 *   cola se llena, prioriza lo que se ve ahora.
 * - Cada canción se pide una vez cada REPEAT_MS (el teléfono guarda el enlace).
 * - Solo Android con conexión; con «ahorro de datos: siempre» no se adelanta nada.
 */
export const SETTLE_MS = 450;
export const BATCH_MAX = 8;
export const REPEAT_MS = 15 * 60_000;

export function shouldPrefetchVisible(options: { android: boolean; online: boolean; backend: string; dataSaver: string }): boolean {
  return options.android && options.online && Boolean(options.backend) && options.dataSaver !== "always";
}

/** Elige qué filas mandar: no repetidas recientemente, en orden de pantalla, máximo BATCH_MAX. */
export function pickBatch(candidates: readonly Track[], sentAt: ReadonlyMap<string, number>, now: number): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  for (const track of candidates) {
    if (!track?.key || seen.has(track.key)) continue;
    seen.add(track.key);
    const last = sentAt.get(track.key);
    if (last !== undefined && now - last < REPEAT_MS) continue;
    out.push(track);
    if (out.length >= BATCH_MAX) break;
  }
  return out;
}

/**
 * Al apoyar el dedo sobre una fila, el teléfono empieza a preparar esa canción (buscarla y sacar
 * el enlace) sin esperar a que se suelte: el toque llega ~100–150 ms después y se une a ese
 * trabajo. La misma canción se pide como mucho una vez cada TOUCH_REPEAT_MS.
 */
export const TOUCH_REPEAT_MS = 20_000;
const touchedAt = new Map<string, number>();

export function shouldPrefetchTouch(key: string, last: ReadonlyMap<string, number>, now: number): boolean {
  const previous = last.get(key);
  return Boolean(key) && (previous === undefined || now - previous >= TOUCH_REPEAT_MS);
}

export function prefetchOnTouch(track: Track | null | undefined): void {
  if (!track?.key || !track.title) return;
  if (!shouldPrefetchVisible({ android: isAndroid(), online: isOnline(), backend: getBackendUrl(), dataSaver: getDataSaver() })) return;
  const now = Date.now();
  if (!shouldPrefetchTouch(track.key, touchedAt, now)) return;
  touchedAt.set(track.key, now);
  if (touchedAt.size > 200) for (const [key, at] of touchedAt) if (now - at > TOUCH_REPEAT_MS) touchedAt.delete(key);
  void Onda.prefetch({ tracks: [track], backend: getBackendUrl(), touch: true }).catch(() => undefined);
}

const tracksByElement = new WeakMap<Element, { track: Track; order: number }>();
const visibleSince = new Map<Element, number>();
const sentAt = new Map<string, number>();
let observer: IntersectionObserver | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  timer = null;
  if (!shouldPrefetchVisible({ android: isAndroid(), online: isOnline(), backend: getBackendUrl(), dataSaver: getDataSaver() })) return;
  const now = Date.now();
  const settled = [...visibleSince.entries()]
    .filter(([element, since]) => now - since >= SETTLE_MS && element.isConnected)
    .map(([element]) => tracksByElement.get(element))
    .filter((entry): entry is { track: Track; order: number } => Boolean(entry))
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.track);
  const batch = pickBatch(settled, sentAt, now);
  if (!batch.length) return;
  for (const track of batch) sentAt.set(track.key, now);
  if (sentAt.size > 600) for (const [key, at] of sentAt) if (now - at > REPEAT_MS) sentAt.delete(key);
  void Onda.prefetch({ tracks: batch, backend: getBackendUrl(), visible: true }).catch(() => undefined);
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, SETTLE_MS);
}

function ensureObserver(): IntersectionObserver | null {
  if (observer || typeof IntersectionObserver === "undefined") return observer;
  observer = new IntersectionObserver((entries) => {
    const now = Date.now();
    for (const entry of entries) {
      if (entry.isIntersecting) visibleSince.set(entry.target, now);
      else visibleSince.delete(entry.target);
    }
    schedule(); // cada movimiento reinicia la espera: se manda cuando el dedo se detiene
  }, { rootMargin: "0px 0px 120px 0px", threshold: 0.6 });
  return observer;
}

/** Ref para una fila de canción: la prepara cuando queda quieta en pantalla (solo Android). */
export function useVisiblePrefetch(track: Track | null | undefined, order: number) {
  const element = useRef<Element | null>(null);
  const info = useRef({ track, order });
  useEffect(() => {
    info.current = { track, order };
    if (element.current && track) tracksByElement.set(element.current, { track, order });
  }, [track, order]);
  return useCallback((node: Element | null) => {
    const current = ensureObserver();
    if (element.current && current) { current.unobserve(element.current); visibleSince.delete(element.current); }
    element.current = node;
    if (!node || !current || !isAndroid() || !info.current.track) return;
    tracksByElement.set(node, { track: info.current.track, order: info.current.order });
    current.observe(node);
  }, []);
}
