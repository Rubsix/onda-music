"use client";

import { Cover } from "@/components/ui";
import type { Track } from "@/lib/types";

/**
 * «Transición en directo»: mientras A y B suenan a la vez en el Mix, las dos portadas
 * quedan una junto a otra dentro de un marco amarillo, y la que entra llega deslizándose.
 */
export default function MixLiveBadge({ from, to }: { from: Track; to: Track }) {
  return (
    <div
      role="status"
      aria-label={`Transición en directo de ${from.title} a ${to.title}`}
      className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center rounded-lg bg-black/80 p-3 backdrop-blur-sm animate-[fade-in_.3s_ease-out]"
    >
      <div className="relative w-full rounded-2xl border-[3px] border-[#f7d23e] p-3 pt-6 shadow-[0_0_30px_rgba(247,210,62,0.25)]">
        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#f7d23e] px-3 py-1 text-xs font-black uppercase tracking-wide text-black">
          Transición en directo
        </span>
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <Cover src={from.image} alt="" className="aspect-square w-full shadow-lg" rounded="rounded-lg" size={640} />
            <p className="mt-2 truncate text-center text-xs font-bold text-white/70">{from.title}</p>
          </div>
          <div className="min-w-0 flex-1 animate-[mix-slide-in_.7s_cubic-bezier(0.22,0.68,0.36,1)_both]">
            <Cover src={to.image} alt="" className="aspect-square w-full shadow-lg" rounded="rounded-lg" size={640} />
            <p className="mt-2 truncate text-center text-xs font-black text-white">{to.title}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
