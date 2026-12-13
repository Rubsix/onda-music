"use client";

import { useEffect, useState } from "react";

const cache = new Map<string, string | null>();

/** Extrae el color dominante de una imagen (canvas) para los degradados de cabecera. */
export function useDominantColor(src: string | null | undefined): string | null {
  const [color, setColor] = useState<string | null>(
    src ? (cache.get(src) ?? null) : null,
  );

  useEffect(() => {
    if (!src) return;
    if (cache.has(src)) {
      setColor(cache.get(src) ?? null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = src;
    img.onload = () => {
      if (cancelled) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no ctx");
        ctx.drawImage(img, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        let r = 0,
          g = 0,
          b = 0,
          n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2]);
          if (max < 28) continue; // ignora píxeles casi negros
          r += d[i];
          g += d[i + 1];
          b += d[i + 2];
          n++;
        }
        if (n === 0) throw new Error("empty");
        const col = `rgb(${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)})`;
        cache.set(src, col);
        setColor(col);
      } catch {
        cache.set(src, null);
        setColor(null);
      }
    };
    img.onerror = () => {
      cache.set(src, null);
      if (!cancelled) setColor(null);
    };
    return () => {
      cancelled = true;
    };
  }, [src]);

  return color;
}
