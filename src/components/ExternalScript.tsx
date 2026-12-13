"use client";

import { useEffect } from "react";

/** El script de YouTube solo se necesita en el reproductor web. */
export default function ExternalScript({ src }: { src: string; strategy?: string }) {
  useEffect(() => {
    if (Array.from(document.scripts).some((script) => script.src === src)) return;
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    document.head.appendChild(script);
  }, [src]);
  return null;
}
