"use client";

import { Loader2, Play, Sun } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { useTasteProfile } from "@/lib/taste-profile";
import { useListeningHistory } from "@/lib/listening-history";
import { buildMix } from "@/lib/reco";
import { daySlot, daylistTitle, interleaveDaylist, nextSlotChange, slotFavorites } from "@/lib/daylist";
import { Cover } from "@/components/ui";

/** Tarjeta de inicio «daylist»: cambia sola de nombre y vibra varias veces al día. */
export default function DaylistCard({ variant = "banner" }: { variant?: "banner" | "tile" } = {}) {
  const player = usePlayer();
  const history = useListeningHistory();
  const taste = useTasteProfile();
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState(false);

  // Se renueva al empezar la siguiente franja del día.
  useEffect(() => {
    const ms = Math.max(1000, nextSlotChange(now).getTime() - Date.now() + 500);
    const timer = window.setTimeout(() => setNow(new Date()), ms);
    return () => window.clearTimeout(timer);
  }, [now]);

  const slot = daySlot(now);
  const favorites = useMemo(() => slotFavorites(history, now), [history, now]);
  const artists = favorites.artists.length > 0 ? favorites.artists : taste.topArtists.map((a) => a.name);
  const title = daylistTitle(slot, artists[0]);
  const covers = favorites.tracks.slice(0, 4).map((t) => t.image).filter(Boolean) as string[];
  const changeAt = nextSlotChange(now).toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" });
  const contextId = `daylist:${slot.id}`;
  const playing = player.contextId === contextId;

  if (artists.length === 0) return null; // sin historial ni gustos aún no hay con qué armarla

  const play = async () => {
    if (playing) { player.toggle(); return; }
    setBusy(true);
    try {
      const known = new Set(favorites.tracks.map((t) => t.key));
      const discoveries = await buildMix(artists.slice(0, 4), known).catch(() => []);
      const tracks = interleaveDaylist(favorites.tracks, discoveries);
      if (tracks.length === 0) { player.flash("Escucha un poco más a esta hora y tu daylist tendrá con qué armarse."); return; }
      player.play(tracks, 0, contextId);
      player.flash(`Tu daylist: ${title}`);
    } finally {
      setBusy(false);
    }
  };

  const playIcon = busy ? <Loader2 className="h-5 w-5 animate-spin" /> : playing && !player.paused ? <span className="text-xs font-black">❚❚</span> : <Play className="ml-0.5 h-5 w-5 fill-current" />;

  if (variant === "tile") {
    // Web de escritorio: tarjeta cuadrada dentro del estante «Hecho para ti».
    return (
      <button type="button" onClick={() => void play()} aria-label={`Tu daylist: ${title}`} className="onda-web-card group flex flex-col rounded-md p-3 text-left">
        <span className="relative mb-3 flex aspect-square w-full flex-col justify-end overflow-hidden rounded-md bg-gradient-to-br from-[#f7a541] via-[#e5577e] to-[#7b4bd8] p-3 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          <Sun className="absolute right-3 top-3 h-7 w-7 text-white/85" />
          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-white/85">daylist</span>
          <span className="line-clamp-3 text-lg font-black leading-tight text-white">{title}</span>
          <span className="onda-web-card-play absolute bottom-2 right-2 grid h-12 w-12 place-items-center rounded-full bg-green text-black shadow-xl">{playIcon}</span>
        </span>
        <span className="truncate text-sm font-bold">Tu daylist</span>
        <span className="line-clamp-2 text-xs text-sub">Cambia a las {changeAt}</span>
      </button>
    );
  }

  return (
    <section className="mb-6 px-1" aria-label="Tu daylist">
      <button
        type="button"
        onClick={() => void play()}
        className="group flex w-full items-center gap-4 overflow-hidden rounded-2xl bg-gradient-to-br from-[#f7a541]/90 via-[#e5577e]/85 to-[#7b4bd8]/85 p-3.5 text-left shadow-lg transition-transform active:scale-[0.99]"
      >
        <span className="relative grid h-20 w-20 shrink-0 grid-cols-2 overflow-hidden rounded-xl bg-black/20">
          {covers.length >= 4
            ? covers.map((src, i) => <Cover key={i} src={src} alt="" className="h-10 w-10" rounded="rounded-none" />)
            : <span className="col-span-2 grid place-items-center"><Sun className="h-9 w-9 text-white" /></span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-black uppercase tracking-[0.2em] text-white/80">daylist</span>
          <span className="mt-0.5 line-clamp-2 block text-lg font-black leading-tight text-white">{title}</span>
          <span className="mt-1 block text-[11px] font-bold text-white/75">Cambia a las {changeAt}</span>
        </span>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-black/85 text-white shadow-lg">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : playing && !player.paused ? <span className="text-xs font-black">❚❚</span> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
        </span>
      </button>
    </section>
  );
}
