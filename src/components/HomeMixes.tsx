"use client";

/** Estantes de mixes en Inicio: tus artistas, géneros, décadas y momentos. */

import { Loader2, Pause, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { sessionHeaders } from "@/lib/api";
import { apiFetch } from "@/lib/backend";
import { cleanAiTracks } from "@/lib/ai-playlist";
import { homeMixShelves, MIX_CACHE_MS, mixContextId, type HomeMix } from "@/lib/home-mixes";
import { buildMix } from "@/lib/reco";
import { useTasteProfile } from "@/lib/taste-profile";
import type { Track } from "@/lib/types";
import { getYouTubeMode } from "@/lib/youtube-mode";

const cache = new Map<string, { at: number; tracks: Track[] }>();

async function loadMix(mix: HomeMix): Promise<Track[]> {
  const cached = cache.get(mix.id);
  if (cached && Date.now() - cached.at < MIX_CACHE_MS) return cached.tracks;
  let tracks: Track[] = [];
  if (mix.artists?.length) {
    tracks = await buildMix(mix.artists);
  } else if (mix.prompt) {
    const res = await apiFetch("/api/dj", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...sessionHeaders() },
      body: JSON.stringify({ prompt: `${mix.prompt}, 50 canciones`, mode: "query" }),
    });
    const data = (await res.json().catch(() => ({}))) as { tracks?: Track[]; error?: string };
    if (!res.ok) throw new Error(data.error || "No se pudo armar el mix.");
    tracks = data.tracks ?? [];
  }
  const clean = cleanAiTracks(tracks, getYouTubeMode());
  if (clean.length) cache.set(mix.id, { at: Date.now(), tracks: clean });
  return clean;
}

function MixCard({ mix }: { mix: HomeMix }) {
  const player = usePlayer();
  const [busy, setBusy] = useState(false);
  const contextId = mixContextId(mix);
  const active = player.contextId === contextId;
  const playing = active && !player.paused;

  const play = async () => {
    if (active) { void player.toggle(); return; }
    setBusy(true);
    try {
      const tracks = await loadMix(mix);
      if (tracks.length === 0) { player.flash("No encontramos canciones para este mix ahora. Prueba más tarde."); return; }
      player.play(tracks, 0, contextId);
    } catch (error) {
      player.flash(error instanceof Error ? error.message : "No se pudo armar el mix.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void play()}
      aria-label={`${playing ? "Pausar" : "Reproducir"} ${mix.title}`}
      className="group w-36 shrink-0 text-left md:w-44"
    >
      <span
        className="relative flex aspect-square w-full flex-col justify-end overflow-hidden rounded-lg p-3 shadow-lg transition-transform group-active:scale-[0.98]"
        style={{ background: `linear-gradient(135deg, ${mix.colors[0]}, ${mix.colors[1]})` }}
      >
        <span className="absolute left-0 top-0 h-full w-1.5" style={{ background: mix.colors[0] }} aria-hidden />
        <span className="text-lg font-black leading-tight text-white drop-shadow md:text-xl">{mix.title.replace(/^Mix (de )?/, "")}</span>
        <span className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-white/80">Mix</span>
        <span className={`absolute bottom-2 right-2 grid h-10 w-10 place-items-center rounded-full bg-green text-black shadow-xl transition-opacity ${active || busy ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : playing ? <Pause className="h-5 w-5 fill-current" /> : <Play className="h-5 w-5 fill-current" />}
        </span>
      </span>
      <span className={`mt-2 block truncate text-sm font-semibold ${active ? "text-green" : ""}`}>{mix.title}</span>
      <span className="block truncate text-xs text-sub">{mix.subtitle}</span>
    </button>
  );
}

function Shelf({ title, mixes }: { title: string; mixes: HomeMix[] }) {
  if (mixes.length === 0) return null;
  return (
    <section className="mb-6" aria-label={title}>
      <h2 className="mb-3 px-1 text-xl font-bold">{title}</h2>
      <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
        {mixes.map((mix) => <MixCard key={mix.id} mix={mix} />)}
      </div>
    </section>
  );
}

export default function HomeMixes() {
  const taste = useTasteProfile();
  const topNames = useMemo(() => taste.topArtists.map((a) => a.name), [taste.topArtists]);
  const shelves = useMemo(() => homeMixShelves(topNames), [topNames]);
  return (
    <>
      <Shelf title="Tus mixes" mixes={shelves.artists} />
      <Shelf title="Mixes por género" mixes={shelves.genres} />
      <Shelf title="Para cada momento" mixes={shelves.moods} />
      <Shelf title="Viaja en el tiempo" mixes={shelves.decades} />
    </>
  );
}
