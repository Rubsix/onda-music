"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, AudioWaveform, Check, ChevronRight, Info, Loader2, MoreVertical, Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import TransitionEditor, { CamelotBadge } from "@/components/TransitionEditor";
import { CamelotWheelSheet, SongSpeedSheet } from "@/components/mix/MixSheets";
import { usePlaylistRecommendations } from "@/components/PlaylistRecommendations";
import { usePlayerControls } from "@/hooks/player";
import { useDismiss } from "@/hooks/useDismiss";
import { useMixAnalyses, type MixBadge } from "@/hooks/useMixAnalyses";
import { getBackendUrl } from "@/lib/backend";
import { useChannel } from "@/lib/channel";
import { isAndroid, Onda } from "@/lib/native";
import { Cover } from "@/components/ui";
import {
  autoOutPoint,
  autoProgram,
  barsDurationMs,
  camelotCompatible,
  programLabel,
  readMixConfig,
  saveTransition,
  setPlaylistMixEnabled,
  setSongSpeed,
  songSpeed,
  songSpeedFor,
  speedWithSongs,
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
/** Recomendaciones para añadir a la playlist desde la vista Mix (solo si se puede editar). */
export interface MixRecommendSource {
  recentFirst: Track[];
  ready: boolean;
  onAdd: (track: Track) => Promise<void>;
}

export default function PlaylistMixPanel({ playlistId, tracks, onPlayRow, recommend }: {
  playlistId: string;
  tracks: Track[];
  onPlayRow: (index: number) => void;
  recommend?: MixRecommendSource;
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
  const player = usePlayerControls();
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [speedFor, setSpeedFor] = useState<number | null>(null);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const toggleMix = () => {
    setPlaylistMixEnabled(playlistId, !enabled);
    if (v2) player.flash(enabled ? "Mix desactivado" : "Mix activado");
  };
  const pctOf = (track: Track) => (v2 ? songSpeedFor(config, playlistId, track) : 0);

  /** «Escuchar» en la hoja de velocidad: la transición desde la anterior (o hacia la siguiente) a esa velocidad. */
  const listenSpeed = async (index: number, pct: number) => {
    if (!isAndroid()) { player.flash("Escuchar necesita el motor de audio de Android."); return; }
    const intoThis = index > 0;
    const a = intoThis ? tracks[index - 1]! : tracks[index]!;
    const b = intoThis ? tracks[index]! : tracks[index + 1];
    if (!b) return;
    const program = transitionFor(config, playlistId, a, b) ?? autoProgram();
    const pctA = intoThis ? pctOf(a) : pct, pctB = intoThis ? pct : pctOf(b);
    const bpmA = badges.get(a.key)?.bpm ?? 120, bpmB = badges.get(b.key)?.bpm ?? 120;
    const durationMs = barsDurationMs(program.bars, bpmA);
    const outPointMs = program.outMs ?? autoOutPoint(null, a.durationMs, durationMs, bpmA);
    setListening(true);
    try {
      await Onda.stopMixPreview().catch(() => undefined);
      await Onda.startMix({
        a, b, program,
        outPointMs: Math.round(outPointMs),
        inPointMsB: Math.max(0, Math.round((program.inMs ?? 0) + program.nudgeMs)),
        durationMs,
        speedB: speedWithSongs(program, bpmA, bpmB, songSpeed(pctA), songSpeed(pctB)),
        bpmA,
        preRollMs: Math.round(8 * 60_000 / bpmA),
        preview: true,
        songSpeedPctA: pctA,
        songSpeedPctB: pctB,
        backend: getBackendUrl(),
      });
    } catch (error) {
      player.flash(error instanceof Error ? error.message : "No se pudo reproducir.");
    } finally {
      setListening(false);
    }
  };

  return (
    <div className="px-4 pb-24 md:px-6">
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#5b8def] to-[#b06ee8]">
          <AudioWaveform className="h-5 w-5 text-white" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-black text-white">
            Mix {enabled ? "activado" : "desactivado"}
            {v2 && (
              <button type="button" onClick={() => setWheelOpen(true)} aria-label="Qué es la rueda Camelot"
                className="grid h-6 w-6 place-items-center rounded-full text-sub hover:text-white">
                <Info className="h-4 w-4" />
              </button>
            )}
          </p>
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
          onClick={toggleMix}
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
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => onPlayRow(index)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1 py-2 text-left hover:bg-white/5"
                >
                  <Cover src={track.image} alt="" className="h-12 w-12 rounded-md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold text-white">{track.title}</span>
                    <span className="block truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</span>
                  </span>
                  {v2 && <TrackBadge badge={badges.get(track.key)} pct={pctOf(track)} />}
                </button>
                {v2 && (
                  <div className="relative shrink-0">
                    <button type="button" aria-label={`Más opciones de ${track.title}`} aria-expanded={menuFor === index}
                      onClick={() => setMenuFor(menuFor === index ? null : index)}
                      className="grid h-11 w-9 place-items-center text-sub hover:text-white">
                      <MoreVertical className="h-5 w-5" />
                    </button>
                    {menuFor === index && (
                      <RowMenu onClose={() => setMenuFor(null)}>
                        <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setSpeedFor(index); }}
                          className="block min-h-[44px] w-full px-4 text-left text-sm font-bold hover:bg-white/10">
                          Cambiar velocidad de la canción
                        </button>
                        {next && (
                          <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setEditing(index); }}
                            className="block min-h-[44px] w-full px-4 text-left text-sm font-bold hover:bg-white/10">
                            Editar la transición siguiente
                          </button>
                        )}
                      </RowMenu>
                    )}
                  </div>
                )}
              </div>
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
                    {v2 && program && program.preset !== "auto" ? <SlidersHorizontal className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {v2 ? programLabel(program) : classicLabel(program)}
                    {v2 && <ChevronRight className="-mr-1 h-3.5 w-3.5" aria-hidden />}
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

      {v2 && recommend && (
        <MixRecommendations source={recommend} tracks={tracks} />
      )}

      {speedFor !== null && tracks[speedFor] && (
        <SongSpeedSheet
          key={tracks[speedFor]!.key}
          track={tracks[speedFor]!}
          bpm={badges.get(tracks[speedFor]!.key)?.bpm}
          initialPct={pctOf(tracks[speedFor]!)}
          previous={speedFor > 0 ? { track: tracks[speedFor - 1]!, bpm: badges.get(tracks[speedFor - 1]!.key)?.bpm, pct: pctOf(tracks[speedFor - 1]!) } : null}
          onListen={tracks.length > 1 ? (pct) => void listenSpeed(speedFor, pct) : undefined}
          listening={listening}
          onCancel={() => { setSpeedFor(null); void Onda.stopMixPreview?.().catch(() => undefined); }}
          onSave={(pct) => {
            setSongSpeed(playlistId, tracks[speedFor]!, pct);
            setSpeedFor(null);
            void Onda.stopMixPreview?.().catch(() => undefined);
            player.flash(pct ? `«${tracks[speedFor]!.title}» sonará al ${pct > 0 ? "+" : ""}${pct} % en el Mix.` : "La canción vuelve a su velocidad original.");
          }}
        />
      )}
      {wheelOpen && <CamelotWheelSheet onClose={() => setWheelOpen(false)} />}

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

/** Menú ⋮ de una canción: se cierra tocando fuera o con Atrás. */
function RowMenu({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useDismiss(true, onClose, 95);
  return (
    <>
      <button type="button" aria-label="Cerrar menú" className="fixed inset-0 z-20 cursor-default" onClick={onClose} />
      <div role="menu" className="absolute right-0 top-10 z-30 w-64 overflow-hidden rounded-xl bg-[#2a2a2a] py-1 shadow-2xl">{children}</div>
    </>
  );
}

/* Nombres de siempre en la app oficial y la web (el Mix nuevo solo está en ONDA Test). */
const CLASSIC_LABELS: Partial<Record<string, string>> = { crescendo: "Crescendo" };
function classicLabel(program: Parameters<typeof programLabel>[0]): string {
  return (program && CLASSIC_LABELS[program.preset]) || programLabel(program);
}

/** BPM (el ajustado si la canción va a otra velocidad en el Mix) y clave Camelot. */
function TrackBadge({ badge, pct = 0 }: { badge: MixBadge | undefined; pct?: number }) {
  if (!badge && !pct) return null;
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
      {badge && (
        <span className={`text-xs font-bold tabular-nums ${pct ? "text-green" : "text-white"}`}>
          {Math.round(badge.bpm * (1 + pct / 100))} bpm
        </span>
      )}
      <span className="flex items-center gap-1">
        {pct ? <span className="text-[11px] font-bold tabular-nums text-green">{pct > 0 ? "+" : ""}{pct} %</span> : null}
        {badge?.camelot && <CamelotBadge camelot={badge.camelot} tone={badge.tone} />}
      </span>
    </span>
  );
}

/**
 * «Canciones recomendadas según esta playlist» en la vista Mix, con su BPM y clave si ya
 * se analizaron (solo caché: no se pide nada a YouTube para mostrarlas) y + para añadirlas.
 */
function MixRecommendations({ source, tracks }: { source: MixRecommendSource; tracks: Track[] }) {
  const player = usePlayerControls();
  const { items, loading, consume, available } = usePlaylistRecommendations(source.recentFirst, source.ready);
  const badges = useMixAnalyses(items.map((r) => r.track));
  const tail = tracks[tracks.length - 1];
  const [adding, setAdding] = useState<string | null>(null);
  if (!available) return null;
  const add = async (track: Track) => {
    if (adding) return;
    setAdding(track.key);
    try {
      await source.onAdd({ ...track, isRecommended: undefined, recommendationReason: undefined });
      consume(track.key);
      player.flash(`Se agregó «${track.title}» al final del Mix.`);
    } catch (error) {
      player.flash(error instanceof Error ? error.message : "No se pudo agregar la canción.");
    } finally {
      setAdding(null);
    }
  };
  return (
    <section className="mt-6" aria-label="Canciones recomendadas según esta playlist">
      <h2 className="text-base font-black text-white">Canciones recomendadas según esta playlist</h2>
      {tail && <p className="mt-0.5 text-xs text-sub">Se añaden al final, después de «{tail.title}»</p>}
      <div className="mt-2">
        {loading && items.length === 0 ? (
          <p className="flex items-center gap-2 py-4 text-sm text-sub"><Loader2 className="h-4 w-4 animate-spin" /> Buscando canciones…</p>
        ) : items.length === 0 ? (
          <p className="py-4 text-sm text-sub">No hay recomendaciones nuevas por ahora.</p>
        ) : items.map(({ track }) => (
          <div key={track.key} className="flex items-center gap-3 py-1.5">
            <Cover src={track.image} alt="" className="h-11 w-11 rounded" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-white">{track.title}</span>
              <span className="block truncate text-xs text-sub">{track.artists.map((artist) => artist.name).join(", ")}</span>
            </span>
            <TrackBadge badge={badges.get(track.key)} />
            <button type="button" onClick={() => void add(track)} disabled={adding !== null} aria-label={`Agregar ${track.title} al Mix`}
              className="grid h-11 w-11 shrink-0 place-items-center disabled:opacity-50">
              {adding === track.key ? <Loader2 className="h-5 w-5 animate-spin text-sub" /> : (
                <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-sub text-sub hover:border-white hover:text-white"><Plus className="h-4 w-4" /></span>
              )}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
