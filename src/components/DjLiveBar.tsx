"use client";

import { Mic2, Plus, ThumbsDown } from "lucide-react";
import { useEffect, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { getListeningHistory } from "@/lib/listening-history";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";
import {
  countPlays,
  DJ_HOST_MODES,
  getDjHostMode,
  insertAfterCurrent,
  isDjContext,
  nowPlayingLine,
  removeArtistFromUpcoming,
  setDjHostMode,
  type DjHostMode,
} from "@/lib/dj-live";
import { artistLine } from "@/lib/types";
import { Cover } from "@/components/ui";

/**
 * «Livi en vivo»: reacciona a la sesión de DJ mientras suena. Cambia lo que
 * viene sin reiniciar la sesión y Livi responde con su voz.
 */
export default function DjLiveBar({ speak }: { speak: (text: string) => void }) {
  const p = usePlayer();
  const [busy, setBusy] = useState<"more" | null>(null);
  const [hostMode, setHostModeState] = useState<DjHostMode>("sometimes");
  useEffect(() => setHostModeState(getDjHostMode()), []);

  const current = p.current;
  if (!current || !isDjContext(p.contextId)) return null;
  const upcoming = Math.max(0, p.queue.length - p.queueIndex - 1);

  const moreLikeThis = async () => {
    setBusy("more");
    try {
      const recs = await fetchSmartRecommendations([current], 10);
      const latest = p.queue;
      const index = latest.findIndex((track) => track.key === current.key);
      if (index < 0) return;
      const { queue, added } = insertAfterCurrent(latest, index, recs);
      if (!added.length) {
        speak("No encontré más como esta ahora mismo. Prueba en un rato.");
        return;
      }
      p.syncQueue(queue, index, p.contextId);
      speak(`¡Anotado! Te puse ${added.length} más en la onda de ${current.title}.`);
    } catch {
      speak("Uy, no pude buscar parecidas ahora.");
    } finally {
      setBusy(null);
    }
  };

  const notMyVibe = () => {
    const artist = current.artists[0]?.name ?? "";
    const { queue, removed } = removeArtistFromUpcoming(p.queue, p.queueIndex, artist);
    if (removed > 0) p.syncQueue(queue, p.queueIndex, p.contextId);
    p.next();
    speak(removed > 0 ? `Entendido. Saco a ${artist} del resto de la sesión.` : "Entendido, pasamos a la siguiente.");
  };

  const whatsPlaying = () => {
    const plays = countPlays(getListeningHistory(), current.key);
    // El historial ya contó la escucha actual.
    speak(nowPlayingLine(current, Math.max(0, plays - 1)));
  };

  const chooseHost = (mode: DjHostMode) => {
    setDjHostMode(mode);
    setHostModeState(mode);
    speak(mode === "off" ? "Listo, me quedo calladita entre canciones." : mode === "always" ? "¡Perfecto! Te presento cada canción." : "Te presento una de cada tres canciones.");
  };

  return (
    <section className="mb-5 rounded-3xl border border-fuchsia-300/20 bg-gradient-to-br from-fuchsia-400/[0.08] to-transparent p-4" aria-label="Livi en vivo">
      <div className="flex items-center gap-3">
        <Cover src={current.image} alt="" className="h-12 w-12 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-fuchsia-200">Livi en vivo</p>
          <p className="truncate text-sm font-bold">{current.title}</p>
          <p className="truncate text-xs text-sub">{artistLine(current)} · {upcoming} en camino</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button type="button" onClick={() => void moreLikeThis()} disabled={busy !== null} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-white px-4 text-sm font-bold text-black disabled:opacity-60">
          <Plus className="h-4 w-4" /> {busy === "more" ? "Buscando…" : "Más como esta"}
        </button>
        <button type="button" onClick={notMyVibe} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/15 px-4 text-sm font-bold hover:bg-white/[0.06]">
          <ThumbsDown className="h-4 w-4" /> No es mi vibra
        </button>
        <button type="button" onClick={whatsPlaying} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/15 px-4 text-sm font-bold hover:bg-white/[0.06]">
          <Mic2 className="h-4 w-4" /> ¿Qué suena?
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-bold text-sub">Livi presenta canciones:</span>
        {DJ_HOST_MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            aria-pressed={hostMode === mode.id}
            onClick={() => chooseHost(mode.id)}
            className={`rounded-full border px-3 py-1 text-xs font-bold ${hostMode === mode.id ? "border-fuchsia-300/50 bg-fuchsia-400/15 text-fuchsia-100" : "border-white/10 text-sub hover:text-white"}`}
          >
            {mode.label}
          </button>
        ))}
      </div>
    </section>
  );
}
