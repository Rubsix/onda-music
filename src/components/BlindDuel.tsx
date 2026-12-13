"use client";

import { ArrowRight, Headphones, Heart, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { createTournament, currentMatch, duelLeaders, duelPool, getBlindDuelClipWindow, pickDuelPair, readDuelStats, recordDuelVote, TOURNAMENT_SIZE, tournamentChampion, voteInTournament, type DuelStats, type DuelTournament } from "@/lib/blind-duel";
import { toast } from "@/lib/toast";
import { artistLine, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";

const panel = "rounded-3xl border border-white/10 bg-white/[0.035] p-5 sm:p-6";
const button = "inline-flex items-center justify-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white transition-colors hover:border-white/30 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50";

/** Duelo a ciegas: fragmentos de 12 s sin saber qué canción es; duelo rápido o torneo de 8. */
type BlindDuelClip = {
  label: "A" | "B";
  trackKey: string;
  startMs: number;
  endMs: number;
  started: boolean;
  finished: boolean;
  awaitingPause: boolean;
};

type DuelMode = "quick" | "tournament";

export default function BlindDuel({ tracks }: { tracks: Track[] }) {
  const player = usePlayer();
  const { current, contextId, paused, seek, toggle } = player;
  const positionMs = usePlayerClock(); // el recorte A/B necesita precisión de ~250 ms
  const clipRef = useRef<BlindDuelClip | null>(null);
  const [clipAttempt, setClipAttempt] = useState(0);
  const pool = useMemo(() => duelPool(tracks), [tracks]);
  const [mode, setMode] = useState<DuelMode>("quick");
  const [round, setRound] = useState(0);
  const usedRef = useRef(new Set<string>());
  const [pair, setPair] = useState<[Track, Track] | null>(null);
  const [tournament, setTournament] = useState<DuelTournament | null>(null);
  const [winner, setWinner] = useState<"A" | "B" | null>(null);
  const [heard, setHeard] = useState<{ A: boolean; B: boolean }>({ A: false, B: false });
  const [stats, setStats] = useState<DuelStats | null>(null);
  const { likedOf, toggle: toggleLike } = useLikes(pair ?? []);

  useEffect(() => { setStats(readDuelStats()); }, []);

  const match = mode === "tournament" && tournament ? currentMatch(tournament) : null;
  const champion = mode === "tournament" && tournament ? tournamentChampion(tournament) : null;
  const [a, b] = mode === "tournament" ? (match ? [match.a, match.b] : [null, null]) : (pair ?? [null, null]);

  const stopClip = () => {
    if (!paused && contextId?.startsWith("home-blind-duel:")) toggle();
    clipRef.current = null;
    setClipAttempt((attempt) => attempt + 1);
  };

  const newQuickPair = () => {
    const next = pickDuelPair(pool, usedRef.current);
    if (next) next.forEach((track) => usedRef.current.add(track.key));
    setPair(next);
  };

  // Primera pareja en cuanto hay candidatas.
  useEffect(() => {
    if (mode === "quick" && !pair && pool.length >= 2) newQuickPair();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pool.length]);

  useEffect(() => {
    const clip = clipRef.current;
    if (!clip || contextId !== `home-blind-duel:${clip.label}` || current?.key !== clip.trackKey) return;
    if (clip.finished) {
      if (clip.awaitingPause) {
        if (paused) clip.awaitingPause = false;
        return;
      }
      if (!paused) {
        clip.finished = false;
        clip.started = false;
        seek(clip.startMs);
      }
      return;
    }
    if (paused) return;
    if (!clip.started) {
      clip.started = true;
      seek(clip.startMs);
      return;
    }
    if (positionMs < clip.startMs - 300) {
      seek(clip.startMs);
      return;
    }
    if (positionMs >= clip.endMs) {
      clip.finished = true;
      clip.awaitingPause = true;
      toggle();
    }
  }, [clipAttempt, contextId, current?.key, paused, positionMs, seek, toggle]);

  const playCandidate = (label: "A" | "B", track: Track) => {
    const { startMs, endMs } = getBlindDuelClipWindow(track.key, round, label, track.durationMs);
    clipRef.current = { label, trackKey: track.key, startMs, endMs, started: false, finished: false, awaitingPause: false };
    setHeard((h) => ({ ...h, [label]: true }));
    setClipAttempt((attempt) => attempt + 1);
    player.play([track], 0, `home-blind-duel:${label}`);
  };

  const resetRound = () => {
    stopClip();
    setWinner(null);
    setHeard({ A: false, B: false });
    setRound((r) => r + 1);
  };

  const chooseWinner = (label: "A" | "B") => {
    const picked = label === "A" ? a : b;
    if (!picked) return;
    if (mode === "tournament" && tournament) {
      const next = voteInTournament(tournament, label);
      const champ = tournamentChampion(next);
      setStats(recordDuelVote(picked, { tournamentWon: Boolean(champ) }));
      setTournament(next);
      resetRound();
      if (champ) toast(`Tu campeona: ${champ.title}`);
      return;
    }
    stopClip();
    setWinner(label);
    setStats(recordDuelVote(picked));
  };

  const startNextDuel = () => {
    resetRound();
    newQuickPair();
  };

  const switchMode = (next: DuelMode) => {
    if (next === mode) return;
    resetRound();
    setMode(next);
    if (next === "tournament") setTournament(createTournament(pool));
    else if (!pair) newQuickPair();
  };

  const playing = (label: "A" | "B", track: Track) => contextId === `home-blind-duel:${label}` && current?.key === track.key;
  const clipProgress = (label: "A" | "B", track: Track) => {
    const clip = clipRef.current;
    if (!clip || clip.label !== label || !playing(label, track)) return 0;
    if (clip.finished) return 1;
    return Math.min(1, Math.max(0, (positionMs - clip.startMs) / (clip.endMs - clip.startMs)));
  };
  const leaders = stats ? duelLeaders(stats, 3) : [];
  const revealed = mode === "quick" && winner !== null;

  return (
    <section id="onda-blind-duel" className={`${panel} mb-8`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-fuchsia-200"><Headphones className="h-4 w-4" /> Duelo a ciegas</p>
          <h2 className="mt-1 text-xl font-extrabold">¿Cuál te gana sin saber quién es?</h2>
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-sub">Escucha 12 segundos de cada una, sacados del cuerpo de la canción. Canción, artista y portada quedan ocultos hasta que votes.</p>
        </div>
        <div role="tablist" aria-label="Modo de duelo" className="flex shrink-0 rounded-full border border-white/10 bg-black/20 p-1 text-xs font-bold">
          {([["quick", "Duelo rápido"], ["tournament", "Torneo de 8"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => switchMode(id)} disabled={id === "tournament" && pool.length < TOURNAMENT_SIZE} className={`rounded-full px-3.5 py-1.5 transition-colors disabled:opacity-40 ${mode === id ? "bg-white text-black" : "text-sub hover:text-white"}`}>{label}</button>
          ))}
        </div>
      </div>

      {mode === "tournament" && match && (
        <div className="mt-4 flex items-center gap-3 text-xs">
          <span className="rounded-full bg-fuchsia-400/15 px-3 py-1 font-extrabold text-fuchsia-100">{match.stage}</span>
          <span className="text-sub">Cruce {match.index + 1} de {match.total}</span>
          <div className="ml-auto flex gap-1" aria-hidden>
            {[8, 4, 2].map((size) => <span key={size} className={`h-1.5 w-6 rounded-full ${(tournament?.rounds[tournament.rounds.length - 1].length ?? 8) <= size ? "bg-fuchsia-300" : "bg-white/15"}`} />)}
          </div>
        </div>
      )}

      {champion ? (
        <div className="mt-5 rounded-2xl border border-fuchsia-300/30 bg-gradient-to-br from-fuchsia-500/15 to-transparent p-5 text-center">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-fuchsia-200">Tu campeona</p>
          <Cover src={champion.image} alt={champion.title} className="mx-auto mt-3 h-28 w-28 shadow-xl" rounded="rounded-xl" />
          <p className="mt-3 text-lg font-extrabold">{champion.title}</p>
          <p className="text-sm text-sub">{artistLine(champion)}</p>
          <p className="mx-auto mt-3 max-w-sm text-[11px] text-sub">Ganó {tournament!.rounds.length - 1} cruces sin que supieras quién era. Las finalistas:</p>
          <div className="mt-2 flex flex-wrap justify-center gap-1.5">
            {tournament!.rounds[0].map((track) => <span key={track.key} className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${track.key === champion.key ? "bg-fuchsia-300 text-black" : "bg-white/10 text-white/80"}`}>{track.title}</span>)}
          </div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => player.play([champion], 0, "blind-duel:champion")} className="inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black"><Play className="h-3.5 w-3.5 fill-current" /> Escuchar completa</button>
            <button type="button" onClick={() => player.play(tournament!.rounds[0], tournament!.rounds[0].indexOf(champion), "blind-duel:bracket")} className={button}>Escuchar las 8</button>
            <button type="button" onClick={() => { resetRound(); setTournament(createTournament(pool)); }} className={button}>Nuevo torneo</button>
          </div>
        </div>
      ) : a && b ? (
        <>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {([["A", a], ["B", b]] as const).map(([label, track]) => {
              const isPlaying = playing(label, track) && !paused;
              const progress = clipProgress(label, track);
              return (
                <div key={`${label}:${track.key}`} className={`min-w-0 rounded-2xl border p-4 transition-colors ${winner === label ? "border-green/50 bg-green/10" : revealed ? "border-white/10 bg-black/10 opacity-80" : isPlaying ? "border-fuchsia-300/40 bg-fuchsia-400/[0.07]" : "border-white/10 bg-black/15"}`}>
                  <div className="flex items-center gap-3">
                    {revealed ? (
                      <Cover src={track.image} alt={track.title} className="h-12 w-12" rounded="rounded-xl" />
                    ) : (
                      <span className="grid h-12 w-12 place-items-center rounded-xl bg-white/10 text-lg font-black">{label}</span>
                    )}
                    <div className="min-w-0 flex-1">
                      {revealed ? (
                        <><p className="truncate text-sm font-extrabold">{track.title}</p><p className="truncate text-[11px] text-sub">{artistLine(track)}{winner === label ? " · tu elegida" : ""}</p></>
                      ) : (
                        <><p className="text-sm font-extrabold">Pista {label}</p><p className="text-[11px] text-sub">{isPlaying ? "Sonando…" : playing(label, track) ? "En pausa" : heard[label] ? "Escuchada · repite cuando quieras" : "Identidad oculta"}</p></>
                      )}
                    </div>
                    {!revealed && (
                      <button type="button" onClick={() => (playing(label, track) && !clipRef.current?.finished ? toggle() : playCandidate(label, track))} aria-label={isPlaying ? `Pausar la pista ${label}` : `Escuchar fragmento de la pista ${label}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-green text-black transition-transform hover:scale-105">
                        {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
                      </button>
                    )}
                    {revealed && canLike(track) && (
                      <button type="button" onClick={() => void toggleLike(track)} aria-label={likedOf(track) ? "Quitar de Tus me gusta" : "Añadir a Tus me gusta"} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${likedOf(track) ? "text-green" : "text-sub hover:text-white"}`}>
                        <Heart className={`h-5 w-5 ${likedOf(track) ? "fill-current" : ""}`} />
                      </button>
                    )}
                  </div>
                  {!revealed && (
                    <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10" aria-hidden>
                      <div className="h-full rounded-full bg-fuchsia-300 transition-[width] duration-200" style={{ width: `${progress * 100}%` }} />
                    </div>
                  )}
                  {!winner && (
                    <button type="button" onClick={() => chooseWinner(label)} disabled={!heard.A || !heard.B} className="mt-3 w-full rounded-full border border-white/15 py-2.5 text-xs font-bold transition-colors hover:border-green/50 hover:text-green-hi disabled:cursor-not-allowed disabled:opacity-40">
                      Me quedo con {label}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {!winner && (!heard.A || !heard.B) && <p className="mt-3 text-center text-[11px] text-sub">Escucha las dos antes de votar.</p>}
          {revealed && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button type="button" onClick={startNextDuel} className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-extrabold text-black">Siguiente duelo <ArrowRight className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => { const w = winner === "A" ? a : b; player.play([w], 0, "blind-duel:winner"); }} className={button}><Play className="h-3.5 w-3.5 fill-current" /> Escuchar tu elegida</button>
            </div>
          )}
        </>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-sub">
          <p>{mode === "tournament" ? "Para un torneo hacen falta 8 canciones distintas en tu historial o recomendaciones." : "Cuando tengas al menos dos canciones en tu historial o recomendaciones, podrás enfrentarlas aquí."}</p>
          {pool.length > 1 && mode === "quick" && <button type="button" onClick={newQuickPair} className="mt-3 font-bold text-green-hi hover:text-white">Cargar candidatas</button>}
        </div>
      )}

      {stats && stats.duels > 0 && (
        <div className="mt-5 border-t border-white/10 pt-4">
          <div className="flex items-center justify-between text-[11px] text-sub">
            <span>{stats.duels} {stats.duels === 1 ? "voto" : "votos"}{stats.tournaments > 0 ? ` · ${stats.tournaments} ${stats.tournaments === 1 ? "torneo" : "torneos"}` : ""}</span>
            <span className="font-bold uppercase tracking-wider">Tus favoritas a ciegas</span>
          </div>
          <ol className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {leaders.map(({ track, wins }, index) => (
              <li key={track.key}>
                <button type="button" onClick={() => player.play([track], 0, "blind-duel:winner")} className="flex w-full min-w-0 items-center gap-2 rounded-xl bg-white/[0.04] p-2 text-left hover:bg-white/[0.08]">
                  <span className="w-4 text-center text-xs font-black text-fuchsia-200">{index + 1}</span>
                  <Cover src={track.image} alt={track.title} className="h-8 w-8" rounded="rounded-md" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-bold">{track.title}</span><span className="block text-[11px] text-sub">{wins} {wins === 1 ? "victoria" : "victorias"}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
