"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";

/**
 * Título de la vista en la barra superior de la app. Como en Spotify: al
 * bajar por una playlist, cuando su título grande sale de pantalla, la barra
 * de arriba pasa a mostrarlo (y lo quita al volver a subir).
 */
export interface PageTitleState {
  title: string;
  /** Color de la portada para teñir la barra. */
  color?: string | null;
  /** Quién lo puso: solo esa vista puede quitarlo. */
  owner: number;
}

let state: PageTitleState | null = null;
const listeners = new Set<() => void>();
let ownerSeq = 0;

function emit() {
  listeners.forEach((listener) => listener());
}

export function setPageTitle(next: PageTitleState | null): void {
  state = next;
  emit();
}

export function getPageTitle(): PageTitleState | null {
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePageTitle(): PageTitleState | null {
  return useSyncExternalStore(subscribe, getPageTitle, () => null);
}

/** Alto aproximado de la barra superior: lo que queda debajo no se ve. */
const TOP_BAR_PX = 72;

/**
 * Muestra `title` en la barra superior mientras el elemento de `ref` (el
 * título grande de la vista) esté por encima de la barra.
 */
export function useCollapsingTitle(
  ref: RefObject<HTMLElement | null>,
  title: string,
  color?: string | null,
): void {
  useEffect(() => {
    const element = ref.current;
    if (!element || !title || typeof IntersectionObserver === "undefined") return;
    const owner = ++ownerSeq;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        const top = entry.rootBounds?.top ?? TOP_BAR_PX;
        const above = !entry.isIntersecting && entry.boundingClientRect.bottom <= top + 1;
        if (above) setPageTitle({ title, color, owner });
        else if (state?.owner === owner) setPageTitle(null);
      },
      { rootMargin: `-${TOP_BAR_PX}px 0px 0px 0px`, threshold: 0 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (state?.owner === owner) setPageTitle(null);
    };
  }, [ref, title, color]);
}
