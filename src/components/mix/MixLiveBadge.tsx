"use client";

import { ArrowRight } from "lucide-react";
import { Cover } from "@/components/ui";
import type { Track } from "@/lib/types";

/** «Transición en directo»: las dos portadas mientras A y B suenan a la vez en el Mix. */
export default function MixLiveBadge({ from, to }: { from: Track; to: Track }) {
  return (
    <div
      role="status"
      aria-label={`Transición en directo de ${from.title} a ${to.title}`}
      className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center animate-[fade-in_.25s_ease-out]"
    >
      <span className="flex items-center gap-2 rounded-full bg-black/75 py-1 pl-1 pr-3 shadow-lg backdrop-blur">
        <Cover src={from.image} alt="" className="h-7 w-7 shrink-0" rounded="rounded-full" />
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden />
        <Cover src={to.image} alt="" className="h-7 w-7 shrink-0 animate-pulse" rounded="rounded-full" />
        <span className="text-xs font-extrabold text-white">Transición en directo</span>
      </span>
    </div>
  );
}
