"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Heart, Loader2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { usePlayerControls } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { canLike, useLikes } from "@/hooks/useLikes";
import { sp } from "@/lib/api";
import { setLabLive, useLabLive } from "@/lib/lab/store";
import { toTrack, type SearchResults } from "@/lib/types";
import { Cover } from "@/components/ui";
import DjVoiceInputButton from "@/components/DjVoiceInputButton";

/** «pon Bad Bunny», «quiero escuchar Despacito» → «Bad Bunny», «Despacito». */
export function carVoiceQuery(raw: string): string {
  return raw
    .trim()
    .replace(/^(oye\s+)?(onda|livi)[,\s]+/i, "")
    .replace(/^(por favor\s+)?(pon(me)?|reproduce|toca|quiero (escuchar|oír|oir)|ponme a|busca)\s+/i, "")
    .replace(/\s+(por favor)$/i, "")
    .trim();
}

/**
 * Modo coche (Laboratorio): todo grande para usarlo de un vistazo, con la pantalla encendida.
 * La voz busca y pone la canción o el artista que digas.
 */
export default function LabCarMode() {
  const { carModeOpen } = useLabLive();
  if (!carModeOpen || typeof document === "undefined") return null;
  return createPortal(<CarScreen />, document.body);
}

function CarScreen() {
  const player = usePlayerControls();
  const { current, paused, buffering } = player;
  const { likedOf, toggle } = useLikes([current]);
  const [searching, setSearching] = useState<string | null>(null);
  const close = () => setLabLive({ carModeOpen: false });
  useAndroidBack(true, () => { close(); return true; }, 300);

  // Pantalla encendida mientras el modo coche está abierto.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let active = true;
    const request = async () => {
      try {
        const wakeLock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
        const next = await wakeLock?.request("screen");
        if (!active) { void next?.release(); return; }
        lock = next ?? null;
      } catch { /* sin permiso o sin soporte: sigue funcionando */ }
    };
    void request();
    const onVisible = () => { if (document.visibilityState === "visible") void request(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  const playByVoice = async (transcript: string) => {
    const query = carVoiceQuery(transcript);
    if (!query) return;
    setSearching(query);
    try {
      const data = await sp<SearchResults>(`search?q=${encodeURIComponent(query)}&type=track&limit=20&market=from_token`);
      const tracks = (data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item));
      if (!tracks.length) { player.flash(`No encontré «${query}».`); return; }
      player.play(tracks, 0, "lab:car");
      player.flash(`Poniendo «${tracks[0].title}» de ${tracks[0].artists[0]?.name ?? "—"}.`);
    } catch {
      player.flash("No pude buscar ahora. Revisa la conexión.");
    } finally {
      setSearching(null);
    }
  };

  const liked = current ? likedOf(current) : false;
  const big = "tap relative grid place-items-center rounded-full transition-transform active:scale-95 disabled:opacity-40";
  return (
    <div role="dialog" aria-modal="true" aria-label="Modo coche" className="fixed inset-0 z-[120] flex flex-col bg-black px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-white">
      <div className="flex items-center justify-between">
        <p className="text-sm font-extrabold uppercase tracking-[0.25em] text-green">Modo coche</p>
        <button type="button" onClick={close} aria-label="Salir del modo coche" className={`${big} h-14 w-14 bg-white/10`}>
          <X className="h-7 w-7" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 text-center">
        {current ? (
          <>
            <Cover src={current.image} alt="" size={640} rounded="rounded-2xl" className="aspect-square w-[min(58vw,38vh)] shadow-2xl" />
            <div className="w-full min-w-0">
              <p className="line-clamp-2 text-3xl font-black leading-tight sm:text-4xl">{current.title}</p>
              <p className="mt-2 truncate text-xl font-bold text-white/70">{current.artists.map((artist) => artist.name).join(", ")}</p>
            </div>
          </>
        ) : (
          <p className="text-2xl font-bold text-white/70">Di lo que quieres escuchar o elige una canción.</p>
        )}
        {searching && <p role="status" className="flex items-center gap-2 text-lg font-bold text-green"><Loader2 className="h-5 w-5 animate-spin" /> Buscando «{searching}»…</p>}
      </div>

      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => player.previous()} disabled={!current} aria-label="Anterior" className={`${big} h-20 w-20 bg-white/10`}>
          <SkipBack className="h-9 w-9" fill="currentColor" />
        </button>
        <button type="button" onClick={() => player.toggle()} disabled={!current} aria-label={paused ? "Reproducir" : "Pausar"} className={`${big} h-28 w-28 bg-green text-black`}>
          {buffering ? <Loader2 className="h-12 w-12 animate-spin" /> : paused ? <Play className="ml-1 h-14 w-14" fill="currentColor" /> : <Pause className="h-14 w-14" fill="currentColor" />}
        </button>
        <button type="button" onClick={() => player.next()} disabled={!current} aria-label="Siguiente" className={`${big} h-20 w-20 bg-white/10`}>
          <SkipForward className="h-9 w-9" fill="currentColor" />
        </button>
      </div>

      <div className="mt-5 flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => current && toggle(current)}
          disabled={!current || !canLike(current)}
          aria-pressed={liked}
          aria-label={liked ? "Quitar de tus me gusta" : "Añadir a tus me gusta"}
          className={`${big} h-16 w-16 ${liked ? "bg-green/20 text-green" : "bg-white/10"}`}
        >
          <Heart className="h-8 w-8" fill={liked ? "currentColor" : "none"} />
        </button>
        <DjVoiceInputButton
          disabled={Boolean(searching)}
          onTranscript={(text) => void playByVoice(text)}
          className="[&>button]:!h-16 [&>button]:!w-16 [&_svg]:!h-8 [&_svg]:!w-8"
        />
      </div>
      <p className="mt-3 text-center text-sm text-white/50">Toca el micrófono y di, por ejemplo, «pon Karol G».</p>
    </div>
  );
}
