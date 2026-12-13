"use client";

import { Loader2, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useSWRConfig } from "swr";
import { refreshWatchedSpFast } from "@/lib/use-sp-fast";

/** Distancia (px) que hay que tirar para soltar y actualizar. */
export const PULL_THRESHOLD = 72;

/** Resistencia elástica del tirón: al principio sigue al dedo, luego se frena. */
export function pullDistance(rawDy: number): number {
  if (rawDy <= 0) return 0;
  return Math.min(120, rawDy * 0.5);
}

/**
 * «Arrastrar para actualizar» como en Spotify móvil: con la vista arriba del
 * todo, tirar hacia abajo vuelve a pedir lo que se está mostrando.
 */
export default function PullToRefresh({ scrollRef }: { scrollRef: RefObject<HTMLElement | null> }) {
  const { mutate } = useSWRConfig();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const state = useRef<{ y: number; active: boolean } | null>(null);
  const pullRef = useRef(0);
  const refreshingRef = useRef(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onStart = (e: TouchEvent) => {
      state.current = el.scrollTop <= 0 && e.touches.length === 1 ? { y: e.touches[0]!.clientY, active: true } : null;
    };
    const onMove = (e: TouchEvent) => {
      const s = state.current;
      if (!s?.active || refreshingRef.current) return;
      if (el.scrollTop > 0) { state.current = null; pullRef.current = 0; setPull(0); return; }
      const distance = pullDistance(e.touches[0]!.clientY - s.y);
      pullRef.current = distance;
      setPull(distance);
    };
    const onEnd = () => {
      const distance = pullRef.current;
      state.current = null;
      pullRef.current = 0;
      setPull(0);
      if (distance < PULL_THRESHOLD || refreshingRef.current) return;
      refreshingRef.current = true;
      setRefreshing(true);
      refreshWatchedSpFast();
      void mutate(() => true)
        .catch(() => undefined)
        .finally(() => {
          window.setTimeout(() => { refreshingRef.current = false; setRefreshing(false); }, 500);
        });
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [scrollRef, mutate]);

  const visible = refreshing ? PULL_THRESHOLD * 0.75 : pull;
  if (visible <= 2) return null;
  const ready = pull >= PULL_THRESHOLD;
  return (
    <div
      className="pointer-events-none sticky top-0 z-40 flex h-0 justify-center md:hidden"
      aria-live="polite"
    >
      <span
        className="mt-2 grid h-9 w-9 place-items-center rounded-full bg-white text-black shadow-lg"
        style={{ transform: `translateY(${visible - 20}px) rotate(${refreshing ? 0 : pull * 3}deg)`, opacity: Math.min(1, visible / 40) }}
      >
        {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className={`h-4 w-4 ${ready ? "text-green" : ""}`} />}
        <span className="sr-only">{refreshing ? "Actualizando" : ready ? "Suelta para actualizar" : "Tira para actualizar"}</span>
      </span>
    </div>
  );
}
