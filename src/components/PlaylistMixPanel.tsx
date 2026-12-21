"use client";

import { useEffect, useState } from "react";
import { AudioWaveform, Sparkles } from "lucide-react";
import TransitionEditor from "@/components/TransitionEditor";
import { Cover } from "@/components/ui";
import {
  programLabel,
  readMixConfig,
  saveTransition,
  setPlaylistMixEnabled,
  subscribeMixConfig,
  transitionFor,
  type MixConfig,
} from "@/lib/transitions";
import type { Track } from "@/lib/types";

function useMixConfig(): MixConfig {
  const [config, setConfig] = useState<MixConfig>(() => readMixConfig());
  useEffect(() => subscribeMixConfig(setConfig), []);
  return config;
}

/** ¿Esta playlist tiene Mix activado? (para el botón de la barra). */
export function usePlaylistMixEnabled(playlistId: string): boolean {
  return useMixConfig().playlists[playlistId]?.enabled === true;
}

/**
 * Vista Mix de una playlist (como el Mix de Spotify): cada par de canciones seguidas
 * muestra su transición; al tocarla se abre el editor. Con Mix activado, el reproductor
 * aplica estas transiciones al sonar la playlist en orden.
 */
export default function PlaylistMixPanel({ playlistId, tracks, onPlayRow }: {
  playlistId: string;
  tracks: Track[];
  onPlayRow: (index: number) => void;
}) {
  const config = useMixConfig();
  const enabled = config.playlists[playlistId]?.enabled === true;
  const [editing, setEditing] = useState<number | null>(null);
  const pair = editing !== null && tracks[editing] && tracks[editing + 1] ? [tracks[editing]!, tracks[editing + 1]!] as const : null;

  return (
    <div className="px-4 pb-24 md:px-6">
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#5b8def] to-[#b06ee8]">
          <AudioWaveform className="h-5 w-5 text-white" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-white">Mix {enabled ? "activado" : "desactivado"}</p>
          <p className="text-[11px] leading-snug text-sub">
            {enabled
              ? "Las canciones se enlazan con transiciones a tempo al reproducir esta playlist en orden."
              : "Actívalo para que esta playlist suene como una sesión de DJ, sin cortes entre canciones."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Activar Mix en esta playlist"
          onClick={() => setPlaylistMixEnabled(playlistId, !enabled)}
          className={`tap relative h-7 w-12 shrink-0 rounded-full transition-colors ${enabled ? "bg-green" : "bg-white/20"}`}
        >
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${enabled ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>

      <ol className="mt-3">
        {tracks.map((track, index) => {
          const next = tracks[index + 1];
          const program = next ? transitionFor(config, playlistId, track, next) : null;
          return (
            <li key={`${track.key}-${index}`}>
              <button
                type="button"
                onClick={() => onPlayRow(index)}
                className="flex w-full items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-white/5"
              >
                <Cover src={track.image} alt="" className="h-12 w-12 rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold text-white">{track.title}</span>
                  <span className="block truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</span>
                </span>
              </button>
              {next && (
                <div className="flex items-center gap-2 py-1 pl-[60px]">
                  <span className="h-px flex-1 bg-white/10" aria-hidden />
                  <button
                    type="button"
                    onClick={() => setEditing(index)}
                    aria-label={`Editar transición de ${track.title} a ${next.title}`}
                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors ${
                      program ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/15"
                    } ${enabled ? "" : "opacity-60"}`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {programLabel(program)}
                  </button>
                  <span className="h-px flex-1 bg-white/10" aria-hidden />
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {pair && (
        <TransitionEditor
          a={pair[0]}
          b={pair[1]}
          initial={transitionFor(config, playlistId, pair[0], pair[1])}
          onCancel={() => setEditing(null)}
          onSave={(program) => {
            saveTransition(playlistId, pair[0], pair[1], program);
            if (!enabled) setPlaylistMixEnabled(playlistId, true);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
