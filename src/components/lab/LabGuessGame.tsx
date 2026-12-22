"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Music2, Share2, Trophy, X } from "lucide-react";
import { usePlayer, usePlayerClock } from "@/hooks/player";
import type { PlayerControlsApi } from "@/hooks/player-context";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { buildGuessRounds, GUESS_CLIP_MS, GUESS_CONTEXT, guessPoints, guessShareText, type GuessRound } from "@/lib/lab/guess";
import { setLabLive, useLabLive, type GuessGameState, type SavedSession } from "@/lib/lab/store";
import { isAndroid, Onda } from "@/lib/native";
import { artistLine, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";

const BEST_KEY = "onda.lab.guess.best";
/** Si un fragmento no empieza en este tiempo, se pasa a la siguiente ronda. */
const ROUND_LOAD_LIMIT_MS = 20_000;

/**
 * Las canciones del juego que ya están en el teléfono (descargadas o enteras en la caché): el
 * fragmento suena al instante y también cuando YouTube está rechazando la red.
 */
export async function readyGuessKeys(pool: readonly Track[]): Promise<string[]> {
  if (!isAndroid() || !pool.length) return [];
  try {
    const answer = await Promise.race([
      Onda.offlineKeys({ keys: pool.map((track) => track.key) }),
      new Promise<{ keys: string[] }>((resolve) => window.setTimeout(() => resolve({ keys: [] }), 1_500)),
    ]);
    return Array.isArray(answer?.keys) ? answer.keys : [];
  } catch {
    return []; // versión anterior de la app: se juega como antes
  }
}

export function readBestGuess(): number {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
}

/** Foto de lo que sonaba, para devolverlo al terminar. */
export function snapshotSession(player: PlayerControlsApi): SavedSession | null {
  if (!player.queue.length || player.queueIndex < 0) return null;
  return {
    queue: player.queue,
    queueIndex: player.queueIndex,
    contextId: player.contextId,
    positionMs: player.getPositionMs(),
    paused: player.paused,
  };
}

/** Vuelve a poner lo que sonaba, en la misma canción y segundo (y en pausa si lo estaba). */
export function restoreSession(player: PlayerControlsApi, saved: SavedSession | null): void {
  if (!saved || !saved.queue.length) {
    player.setPlaybackPaused(true);
    player.setTransientGain(1);
    return;
  }
  const track = saved.queue[saved.queueIndex];
  // Silencio mientras vuelve al segundo exacto: no se oye el principio de la canción.
  player.setTransientGain(0);
  setLabLive({ pendingRestore: { key: track?.key ?? "", positionMs: saved.positionMs, paused: saved.paused, since: Date.now() } });
  player.play(saved.queue, saved.queueIndex, saved.contextId);
}

export default function LabGuessGame() {
  const { guessGame } = useLabLive();
  if (!guessGame) return null;
  return <GuessGame key={guessGame.id} game={guessGame} />;
}

type Phase = "loading" | "listening" | "revealed" | "done";

function GuessGame({ game }: { game: GuessGameState }) {
  const player = usePlayer();
  const live = useRef(player);
  useEffect(() => { live.current = player; });
  const positionMs = usePlayerClock(200);
  const [rounds, setRounds] = useState<GuessRound[]>(game.rounds);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [picked, setPicked] = useState<number | null>(null);
  const [points, setPoints] = useState(0);
  const [hits, setHits] = useState(0);
  const [best, setBest] = useState(() => readBestGuess());
  const audibleAt = useRef(0);
  const seekedAt = useRef(0);
  const seekTries = useRef(0);
  const roundStartedAt = useRef(0);
  const round = rounds[index];
  const context = `${GUESS_CONTEXT}:${index}`;

  const close = () => {
    setLabLive({ guessGame: null });
    restoreSession(live.current, game.saved);
  };
  useAndroidBack(true, () => { close(); return true; }, 320);

  // Cada ronda: en silencio pone la canción y salta al fragmento.
  useEffect(() => {
    if (!round || phase === "done") return;
    seekedAt.current = 0;
    seekTries.current = 0;
    audibleAt.current = 0;
    setPicked(null);
    setPhase("loading");
    roundStartedAt.current = Date.now();
    live.current.setTransientGain(0);
    live.current.play([round.track], 0, context);
    const watchdog = window.setTimeout(() => {
      if (audibleAt.current) return;
      live.current.flash("Ese fragmento no cargó; vamos con otro.");
      setIndex((value) => value + 1);
    }, ROUND_LOAD_LIMIT_MS);
    return () => window.clearTimeout(watchdog);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, rounds]);

  // Se acabaron las rondas.
  useEffect(() => {
    if (index < rounds.length || phase === "done") return;
    setPhase("done");
    live.current.setPlaybackPaused(true);
    live.current.setTransientGain(1);
    setBest((previous) => {
      const next = Math.max(previous, points);
      try { localStorage.setItem(BEST_KEY, String(next)); } catch { /* sin espacio */ }
      return next;
    });
  }, [index, rounds.length, phase, points]);

  // Si la canción de la ronda no puede sonar (p. ej. YouTube rechaza la red), se pasa a la
  // siguiente al momento en vez de esperar los 20 s.
  const roundError = phase === "loading" && player.contextId === context ? player.playbackError : null;
  useEffect(() => {
    if (!roundError || Date.now() - roundStartedAt.current < 400) return;
    live.current.flash("Ese fragmento no cargó; vamos con otro.");
    setIndex((value) => value + 1);
  }, [roundError]);

  const onThisRound = Boolean(round) && player.contextId === context && player.current?.key === round?.track.key;
  useEffect(() => {
    if (!round || !onThisRound) return;
    if (phase === "loading") {
      if (player.paused || player.buffering) return;
      if (positionMs >= round.startMs - 400 && seekedAt.current) {
        player.setTransientGain(1);
        audibleAt.current = Date.now();
        setPhase("listening");
        // Mientras suena este fragmento, se prepara la canción de la ronda siguiente.
        const upcoming = rounds[index + 1];
        if (upcoming) player.prefetch(upcoming.track);
        return;
      }
      // Salta al fragmento; si el salto no se aplicó (sigue sonando el principio), lo repite.
      if (seekTries.current < 3 && (!seekedAt.current || Date.now() - seekedAt.current > 2_500)) {
        seekTries.current++;
        seekedAt.current = Date.now();
        player.seek(round.startMs);
      }
      return;
    }
    if (phase === "listening" && positionMs >= round.startMs + GUESS_CLIP_MS) {
      setPicked(-1); // se acabó el tiempo
      setPhase("revealed");
    }
  }, [index, onThisRound, phase, player, player.paused, player.buffering, positionMs, round, rounds]);

  const choose = (option: number) => {
    if (phase !== "listening" || !round) return;
    const correct = option === round.answer;
    setPicked(option);
    setPhase("revealed");
    if (correct) {
      setHits((value) => value + 1);
      setPoints((value) => value + guessPoints(true, Date.now() - audibleAt.current));
    }
  };

  const again = () => {
    const next = buildGuessRounds(game.pool, undefined, undefined, new Set(game.ready ?? []));
    if (!next.length) return;
    setRounds(next);
    setIndex(0);
    setPoints(0);
    setHits(0);
    setPhase("loading");
  };

  const share = async () => {
    const text = guessShareText(points, hits, rounds.length);
    try {
      if (isAndroid()) await Onda.share({ title: "Adivina la canción · ONDA", text });
      else if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); player.flash("Copiado para compartir."); }
    } catch { /* cancelado */ }
  };

  const clipElapsed = round && phase === "listening" ? Math.min(GUESS_CLIP_MS, Math.max(0, positionMs - round.startMs)) : 0;
  const remaining = Math.ceil((GUESS_CLIP_MS - clipElapsed) / 1000);

  return (
    <div className="fixed inset-0 z-[300] flex flex-col bg-[#0b0b12] text-white" role="dialog" aria-label="Adivina la canción">
      <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-pink-300">Adivina la canción</p>
          <p className="text-sm text-white/70">
            {phase === "done" ? "Resultado" : `Ronda ${Math.min(index + 1, rounds.length)} de ${rounds.length}`} · {points} puntos
          </p>
        </div>
        <button type="button" onClick={close} aria-label="Salir del juego y volver a tu música" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 hover:bg-white/20">
          <X className="h-6 w-6" />
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-md min-w-0 flex-1 flex-col overflow-y-auto px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {phase === "done" ? (
          <div className="my-auto text-center">
            <Trophy className="mx-auto h-14 w-14 text-yellow-300" />
            <p className="mt-4 text-5xl font-black tabular-nums">{hits}/{rounds.length}</p>
            <p className="mt-2 text-lg font-bold">{points} puntos</p>
            <p className="mt-1 text-sm text-white/60">{points >= best && points > 0 ? "¡Tu mejor partida!" : `Tu récord: ${best} puntos`}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={again} className="rounded-full bg-green px-6 py-3 text-sm font-bold text-black">Otra partida</button>
              <button type="button" onClick={() => void share()} className="inline-flex items-center gap-2 rounded-full border border-white/20 px-5 py-3 text-sm font-bold"><Share2 className="h-4 w-4" /> Compartir</button>
            </div>
            <button type="button" onClick={close} className="mt-4 text-sm font-bold text-white/70 underline-offset-4 hover:underline">Volver a mi música</button>
          </div>
        ) : round ? (
          <>
            <div className="mx-auto mt-2 grid aspect-square w-full max-w-[15rem] place-items-center overflow-hidden rounded-3xl bg-gradient-to-br from-pink-500/30 via-fuchsia-500/20 to-indigo-500/30">
              {phase === "revealed" ? (
                <Cover src={round.track.image} alt={round.track.title} className="h-full w-full" rounded="rounded-3xl" size={640} />
              ) : (
                <div className="text-center">
                  <Music2 className={`mx-auto h-16 w-16 text-white/80 ${phase === "listening" ? "animate-pulse" : ""}`} />
                  <p className="mt-3 text-sm font-bold text-white/70">{phase === "loading" ? "Preparando el fragmento…" : `${remaining} s`}</p>
                </div>
              )}
            </div>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              <div className="h-full rounded-full bg-pink-400 transition-[width] duration-200" style={{ width: `${phase === "revealed" ? 100 : (clipElapsed / GUESS_CLIP_MS) * 100}%` }} />
            </div>
            {phase === "revealed" && (
              <div className="mt-4 min-w-0 text-center">
                <p className="text-[15px] font-bold text-white/80">{picked === round.answer ? "¡Correcto!" : picked === -1 ? "Se acabó el tiempo" : "Casi"}</p>
                <p className="truncate text-xl font-extrabold">{round.track.title}</p>
                <p className="truncate text-sm text-white/70">{artistLine(round.track)}</p>
              </div>
            )}
            <div className="mt-5 grid gap-2">
              {round.options.map((option, i) => {
                const state = phase !== "revealed" ? "border-white/15 hover:border-white/40"
                  : i === round.answer ? "border-green bg-green/20" : i === picked ? "border-red-400 bg-red-500/20" : "border-white/10 opacity-50";
                return (
                  <button key={option + i} type="button" onClick={() => choose(i)} disabled={phase !== "listening"}
                    className={`flex min-w-0 items-center gap-3 rounded-2xl border px-4 py-3 text-left text-sm font-semibold disabled:cursor-default ${state}`}>
                    <span className="min-w-0 flex-1 break-words">{option}</span>
                    {phase === "revealed" && i === round.answer && <Check className="h-5 w-5 shrink-0 text-green" />}
                  </button>
                );
              })}
            </div>
            {phase === "revealed" && (
              <button type="button" onClick={() => setIndex((value) => value + 1)} className="mx-auto mt-5 rounded-full bg-white px-8 py-3 text-sm font-bold text-black">
                {index + 1 >= rounds.length ? "Ver resultado" : "Siguiente"}
              </button>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
