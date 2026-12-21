"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, AudioWaveform, Check, Sparkles } from "lucide-react";
import TransitionEditor, { CamelotBadge } from "@/components/TransitionEditor";
import { useMixAnalyses, type MixBadge } from "@/hooks/useMixAnalyses";
import { useChannel } from "@/lib/channel";
import { Cover } from "@/components/ui";
import {
  camelotCompatible,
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
  // Prueba de una sugerencia: A hacia otra canción de la playlist, solo para escuchar.
  const [trying, setTrying] = useState<Track | null>(null);
  const pair = editing !== null && tracks[editing] && tracks[editing + 1] ? [tracks[editing]!, tracks[editing + 1]!] as const : null;
  // BPM, tonalidad y sugerencias: de momento solo en ONDA Test.
  const v2 = useChannel() === "android-test";
  const [reads, setReads] = useState(0);
  const badges = useMixAnalyses(v2 ? tracks : [], reads);
  const close = () => { setEditing(null); setTrying(null); setReads((n) => n + 1); };
  const suggestions = v2 && pair ? compatibleWith(pair[0], tracks, badges, [pair[0].key, pair[1].key]) : [];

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
                {v2 && <TrackBadge badge={badges.get(track.key)} />}
              </button>
              {next && (() => {
                const fit = v2 ? pairFit(badges.get(track.key), badges.get(next.key)) : null;
                return (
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
                    {fit === "good" && <Check className="h-3.5 w-3.5 text-green" aria-label="Combinan bien" />}
                    {fit === "warn" && <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-label="Tonalidad o tempo poco compatibles" />}
                  </button>
                  <span className="h-px flex-1 bg-white/10" aria-hidden />
                </div>
                );
              })()}
            </li>
          );
        })}
      </ol>

      {pair && !trying && (
        <TransitionEditor
          key={`${pair[0].key}>${pair[1].key}`}
          a={pair[0]}
          b={pair[1]}
          initial={transitionFor(config, playlistId, pair[0], pair[1])}
          onCancel={close}
          onSave={(program) => {
            saveTransition(playlistId, pair[0], pair[1], program);
            if (!enabled) setPlaylistMixEnabled(playlistId, true);
            close();
          }}
          suggestions={suggestions}
          onTry={setTrying}
        />
      )}
      {pair && trying && (
        // Solo para escuchar: sin Guardar, porque en la playlist no van seguidas.
        <TransitionEditor
          key={`try:${pair[0].key}>${trying.key}`}
          a={pair[0]}
          b={trying}
          initial={transitionFor(config, playlistId, pair[0], pair[1])}
          onCancel={() => setTrying(null)}
        />
      )}
    </div>
  );
}

/** ✓ si tonalidad y tempo combinan, ⚠ si no; null si falta el análisis de alguna. */
export function pairFit(a: MixBadge | undefined, b: MixBadge | undefined): "good" | "warn" | null {
  if (!a || !b) return null;
  const tempo = Math.abs(a.bpm - b.bpm) / a.bpm <= 0.08
    || Math.abs(a.bpm - 2 * b.bpm) / a.bpm <= 0.08
    || Math.abs(2 * a.bpm - b.bpm) / b.bpm <= 0.08;
  const key = !a.camelot || !b.camelot || camelotCompatible(a.camelot, b.camelot);
  return tempo && key ? "good" : "warn";
}

/** Canciones de la playlist que combinan con `from`, las de tempo más parecido primero. */
export function compatibleWith(from: Track, tracks: readonly Track[], badges: Map<string, MixBadge>, exclude: string[]) {
  const base = badges.get(from.key);
  if (!base) return [];
  const seen = new Set(exclude);
  const out: { track: Track; bpm: number; camelot: string }[] = [];
  for (const track of tracks) {
    if (seen.has(track.key)) continue;
    seen.add(track.key);
    const badge = badges.get(track.key);
    if (badge && pairFit(base, badge) === "good") out.push({ track, bpm: badge.bpm, camelot: badge.camelot });
  }
  return out.sort((x, y) => Math.abs(x.bpm - base.bpm) - Math.abs(y.bpm - base.bpm)).slice(0, 8);
}

function TrackBadge({ badge }: { badge: MixBadge | undefined }) {
  if (!badge) return null;
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
      <span className="text-xs font-bold tabular-nums text-white">{Math.round(badge.bpm)} bpm</span>
      {badge.camelot && <CamelotBadge camelot={badge.camelot} tone={badge.tone} />}
    </span>
  );
}
