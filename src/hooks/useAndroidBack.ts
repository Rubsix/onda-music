"use client";
import { useEffect, useRef } from "react";
import { isAndroid } from "@/lib/native";

const handlers = new Map<symbol, { priority: number; order: number; callback: () => boolean }>();
let order = 0;
let shellHandler: (() => boolean) | null = null;

/** El shell (pila de vistas) se apunta aquí: se consulta tras los modales, antes de minimizar. */
export function setAndroidShellBackHandler(fn: (() => boolean) | null): void {
  shellHandler = fn;
}
export function handleAndroidBack(): boolean {
  const sorted = [...handlers.values()].sort((a, b) => b.priority - a.priority || b.order - a.order);
  if (sorted.some((handler) => handler.callback())) return true;
  if (shellHandler) {
    try {
      if (shellHandler()) return true;
    } catch {
      /* seguir */
    }
  }
  return false;
}
export function useAndroidBack(active: boolean, callback: () => boolean, priority = 0): void {
  const ref = useRef(callback);
  const id = useRef(Symbol("back"));
  useEffect(() => { ref.current = callback; });
  useEffect(() => {
    if (!active || !isAndroid()) return;
    const key = id.current;
    handlers.set(key, { priority, order: order++, callback: () => ref.current() });
    return () => { handlers.delete(key); };
  }, [active, priority]);
}
