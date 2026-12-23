"use client";

import { useEffect, useRef, useState } from "react";
import { Swords } from "lucide-react";
import type { JamDuelLite, JamDuelSide } from "@/lib/jam-store";
import { duelSecondsLeft } from "@/lib/lab/jam-duel";
import { Cover } from "@/components/ui";

/**
 * Duelo en el Jam (Laboratorio). El anfitrión lo abre con las dos siguientes de la cola;
 * todos votan 45 s y la ganadora suena justo después.
 */
export default function JamDuelPanel({
  duel, host, canStart, onStart, onVote, onFinish,
}: {
  duel: JamDuelLite | null;
  host: boolean;
  canStart: boolean;
  onStart: () => void;
  onVote: (side: "a" | "b") => void;
  onFinish: (duelId: string) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const finished = useRef<string | null>(null);
  useEffect(() => {
    if (!duel) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [duel]);
  const left = duel ? duelSecondsLeft(duel.endsAt, now) : 0;
  // Al terminar el tiempo, el anfitrión cierra el duelo una sola vez.
  useEffect(() => {
    if (!host || !duel || left > 0 || finished.current === duel.id) return;
    finished.current = duel.id;
    onFinish(duel.id);
  }, [host, duel, left, onFinish]);

  if (!duel) {
    if (!host) return null;
    return (
      <button type="button" onClick={onStart} disabled={!canStart}
        className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-left transition hover:bg-white/[0.06] disabled:opacity-50">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-fuchsia-500/20 text-fuchsia-200"><Swords className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold text-white">Duelo de canciones <span className="ml-1 rounded-full bg-green px-1.5 py-0.5 text-[9px] font-black uppercase text-black">Lab</span></span>
          <span className="block text-[11px] leading-snug text-sub">{canStart ? "Las dos siguientes de la cola se enfrentan: todos votan y la ganadora suena después." : "Necesitas al menos dos canciones en la cola."}</span>
        </span>
      </button>
    );
  }
  const total = duel.a.votes + duel.b.votes;
  return (
    <div className="rounded-2xl border border-fuchsia-400/30 bg-fuchsia-500/10 p-3" role="group" aria-label="Duelo de canciones">
      <p className="flex items-center justify-between text-xs font-extrabold text-white">
        <span className="flex items-center gap-1.5"><Swords className="h-3.5 w-3.5 text-fuchsia-200" /> Duelo: ¿cuál suena después?</span>
        <span className="tabular-nums text-fuchsia-100" aria-live="polite">{left > 0 ? `${left} s` : "Cerrado"}</span>
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <DuelOption side={duel.a} picked={duel.myVote === "a"} total={total} disabled={left <= 0} onPick={() => onVote("a")} />
        <DuelOption side={duel.b} picked={duel.myVote === "b"} total={total} disabled={left <= 0} onPick={() => onVote("b")} />
      </div>
    </div>
  );
}

function DuelOption({ side, picked, total, disabled, onPick }: { side: JamDuelSide; picked: boolean; total: number; disabled: boolean; onPick: () => void }) {
  const share = total > 0 ? Math.round((side.votes / total) * 100) : 0;
  return (
    <button type="button" onClick={onPick} disabled={disabled} aria-pressed={picked}
      className={`relative min-w-0 overflow-hidden rounded-xl border p-2 text-left transition ${picked ? "border-green bg-green/15" : "border-white/10 bg-black/30 hover:bg-white/[0.06]"} disabled:cursor-default`}>
      <span className="pointer-events-none absolute inset-y-0 left-0 bg-white/[0.06] transition-[width]" style={{ width: `${share}%` }} />
      <span className="relative flex min-w-0 items-center gap-2">
        <Cover src={side.image} alt="" className="h-10 w-10 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate text-xs font-extrabold text-white">{side.title}</span>
          <span className="block truncate text-[11px] text-sub">{side.artist}</span>
        </span>
      </span>
      <span className="relative mt-1.5 block text-[11px] font-bold text-white/80">{side.votes} {side.votes === 1 ? "voto" : "votos"}{picked ? " · tu voto" : ""}</span>
    </button>
  );
}
