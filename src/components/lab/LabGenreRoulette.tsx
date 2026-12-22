"use client";

import { useEffect, useRef, useState } from "react";
import { Flag, Pause, Play, RotateCw, SkipForward, X } from "lucide-react";
import { usePlayer } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { GENRES, SPIN_MS, TURN_SKIPS, canRetire, pickGenre, pickTurnTracks, turnFinished, wheelTarget } from "@/lib/lab/genre-roulette";
import { moodTracks } from "@/lib/lab/mood-tracks";
import { setLabLive, useLabLive, type GenreGameState } from "@/lib/lab/store";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";
import { restoreSession } from "@/components/lab/LabGuessGame";

export const GENRE_CONTEXT = "lab:genre";
const BEST_KEY = "onda.lab.genreBest";

export function readBestGenreTurns(): number {
  try { return Math.max(0, Number(localStorage.getItem(BEST_KEY)) || 0); } catch { return 0; }
}

export default function LabGenreRoulette() {
  const { genreGame } = useLabLive();
  if (!genreGame) return null;
  return <GenreRoulette key={genreGame.id} game={genreGame} />;
}

type Phase = "intro" | "spinning" | "loading" | "turn" | "between";

interface Turn {
  number: number;
  genre: number;
  tracks: Track[];
  context: string;
}

function Wheel({ rotation, spinning }: { rotation: number; spinning: boolean }) {
  const count = GENRES.length;
  const slice = 360 / count;
  const radius = 150;
  const point = (deg: number, r = radius) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${radius + r * Math.cos(rad)} ${radius + r * Math.sin(rad)}`;
  };
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[320px]">
      {/* Puntero */}
      <div className="absolute left-1/2 top-[-6px] z-10 h-0 w-0 -translate-x-1/2 border-x-[13px] border-t-[24px] border-x-transparent border-t-white drop-shadow-[0_2px_4px_rgba(0,0,0,.6)]" aria-hidden />
      <svg viewBox="0 0 300 300" className="h-full w-full drop-shadow-[0_10px_30px_rgba(0,0,0,.5)]" aria-hidden
        style={{ transform: `rotate(${rotation}deg)`, transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.7, 0.1, 1)` : "none" }}>
        {GENRES.map((genre, index) => {
          const start = index * slice;
          const end = start + slice;
          const mid = start + slice / 2;
          return (
            <g key={genre.id}>
              <path d={`M ${radius} ${radius} L ${point(start)} A ${radius} ${radius} 0 0 1 ${point(end)} Z`} fill={genre.color} stroke="#0b0b12" strokeWidth="2" />
              {/* Texto a lo largo del radio, de dentro hacia fuera. */}
              <text x={radius} y={radius} transform={`rotate(${mid - 90} ${radius} ${radius}) translate(${radius * 0.6} 0)`}
                textAnchor="middle" dominantBaseline="middle" fill="white" fontSize={genre.label.length > 9 ? 10 : 12} fontWeight="800"
                style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,.35)", strokeWidth: 2 }}>
                {genre.label === "Regional mexicano" ? "Regional" : genre.label}
              </text>
            </g>
          );
        })}
        <circle cx={radius} cy={radius} r="26" fill="#0b0b12" stroke="white" strokeWidth="3" />
      </svg>
    </div>
  );
}

function GenreRoulette({ game }: { game: GenreGameState }) {
  const player = usePlayer();
  const live = useRef(player);
  useEffect(() => { live.current = player; });
  const [phase, setPhase] = useState<Phase>("intro");
  const [rotation, setRotation] = useState(0);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [heard, setHeard] = useState<string[]>([]);
  const [skips, setSkips] = useState(TURN_SKIPS);
  const played = useRef(new Set<string>());
  const lastGenre = useRef<number | undefined>(undefined);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);
  const turnsDone = history.length;
  const locked = phase === "spinning" || phase === "loading" || phase === "turn";

  const leave = () => {
    setLabLive({ genreGame: null });
    if (turnsDone > 0) {
      const best = Math.max(readBestGenreTurns(), turnsDone);
      try { localStorage.setItem(BEST_KEY, String(best)); } catch { /* sin espacio */ }
      live.current.flash(`Te retiraste tras ${turnsDone} ${turnsDone === 1 ? "turno" : "turnos"}.`);
    }
    restoreSession(live.current, game.saved);
  };

  // Atrás: antes del primer giro cierra; durante un turno no se puede salir.
  useAndroidBack(true, () => {
    if (phase === "intro") leave();
    else if (locked) live.current.flash("No puedes salir hasta que termine el turno.");
    else live.current.flash(canRetire(turnsDone) ? "Elige: girar otra vez o retirarte." : "Gira otra vez para seguir.");
    return true;
  }, 330);

  const spin = () => {
    if (locked) return;
    const index = pickGenre(GENRES.length, Math.random, lastGenre.current);
    lastGenre.current = index;
    const before = phase;
    setPhase("spinning");
    setRotation((current) => wheelTarget(current, index, GENRES.length));
    timers.current.push(window.setTimeout(() => {
      setPhase("loading");
      const genre = GENRES[index];
      void moodTracks(genre.queries, 40).then((found) => {
        const tracks = pickTurnTracks(found, played.current);
        if (tracks.length < 5) {
          live.current.flash(`No encontré canciones de ${genre.label}. Gira otra vez.`);
          setPhase(before === "intro" ? "intro" : "between");
          return;
        }
        const number = turnsDone + 1;
        const context = `${GENRE_CONTEXT}:${number}:${genre.id}`;
        tracks.forEach((track) => played.current.add(track.key));
        setTurn({ number, genre: index, tracks, context });
        setHeard([]);
        setSkips(TURN_SKIPS);
        setPhase("turn");
        // La repetición de una canción dejaría el turno sin fin.
        if (live.current.repeatMode === 2) live.current.cycleRepeat();
        live.current.setTransientGain(1);
        live.current.play(tracks, 0, context);
      });
    }, SPIN_MS + 600));
  };

  const finishTurn = () => {
    if (!turn) return;
    setHistory((list) => [...list, turn.genre]);
    setPhase("between");
    live.current.setPlaybackPaused(true);
  };

  // Lleva la cuenta de las canciones del turno que ya sonaron.
  const inTurn = phase === "turn" && turn !== null && player.contextId === turn.context;
  const currentKey = inTurn ? player.current?.key : undefined;
  useEffect(() => {
    if (!currentKey || !turn?.tracks.some((track) => track.key === currentKey)) return;
    setHeard((list) => (list.includes(currentKey) ? list : [...list, currentKey]));
  }, [currentKey, turn]);

  // Fin del turno: la última canción llegó al final (o la lista volvió a empezar por la repetición).
  useEffect(() => {
    if (phase !== "turn" || !turn) return;
    const size = turn.tracks.length;
    if (turnFinished({ contextId: player.contextId, turnContext: turn.context, heard: heard.length, turnSize: size, paused: player.paused, buffering: player.buffering, positionMs: player.positionMs, durationMs: player.durationMs })) {
      finishTurn();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, turn, heard.length, player.contextId, player.paused, player.buffering, player.positionMs, player.durationMs]);

  // Repetir la lista: si vuelve a la primera tras oírlas todas, el turno ya terminó.
  useEffect(() => {
    if (phase === "turn" && turn && heard.length >= turn.tracks.length && currentKey === turn.tracks[0].key && player.queueIndex === 0 && heard[heard.length - 1] !== currentKey) finishTurn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, player.queueIndex]);

  // Una canción que no suena se pasa sola (sin gastar saltos); si era la última, termina el turno.
  const error = inTurn ? player.playbackError : null;
  useEffect(() => {
    if (!error || !turn) return;
    const timer = window.setTimeout(() => {
      if (heard.length >= turn.tracks.length) finishTurn();
      else live.current.next();
    }, 2_500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  // Si otra cosa reemplaza la música (por ejemplo, un enlace de Jam), el turno se da por terminado.
  const away = phase === "turn" && turn !== null && player.contextId !== turn.context;
  useEffect(() => {
    if (!away) return;
    const timer = window.setTimeout(() => { live.current.flash("El turno se cortó."); finishTurn(); }, 6_000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away]);

  const skip = () => {
    if (!turn || skips <= 0) return;
    setSkips((value) => value - 1);
    if (heard.length >= turn.tracks.length) finishTurn();
    else player.next();
  };

  const genre = turn ? GENRES[turn.genre] : null;
  const current = inTurn ? player.current : null;
  const count = turn ? Math.min(turn.tracks.length, Math.max(1, heard.length)) : 0;

  return (
    <div className="fixed inset-0 z-[300] flex flex-col overflow-y-auto bg-[#0b0b12] text-white" role="dialog" aria-modal="true" aria-label="Ruleta de géneros">
      <div className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),16px)]">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-sub">Laboratorio</p>
          <h2 className="text-xl font-extrabold">Ruleta de géneros</h2>
        </div>
        {phase === "intro" ? (
          <button type="button" aria-label="Cerrar" onClick={leave} className="grid h-10 w-10 place-items-center rounded-full bg-white/10 hover:bg-white/20"><X className="h-5 w-5" /></button>
        ) : (
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold tabular-nums">{phase === "between" ? `${turnsDone} ${turnsDone === 1 ? "turno" : "turnos"}` : `Turno ${turnsDone + 1}`}</span>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-5 py-6">
        {(phase === "intro" || phase === "spinning" || phase === "loading" || phase === "between") && (
          <>
            <Wheel rotation={rotation} spinning={phase === "spinning"} />
            <div className="min-h-[124px] space-y-3 text-center">
              {phase === "intro" && (
                <>
                  <p className="text-sm text-sub">Gira y te toca un género al azar: suenan 10 canciones de él. Una vez que giras, no puedes salir hasta que termine el turno. Desde el segundo giro puedes retirarte.</p>
                  <button type="button" onClick={spin} className="inline-flex items-center gap-2 rounded-full bg-green px-8 py-3 text-base font-extrabold text-black active:scale-95"><RotateCw className="h-5 w-5" /> Girar</button>
                </>
              )}
              {phase === "spinning" && <p className="text-lg font-extrabold">Girando…</p>}
              {phase === "loading" && lastGenre.current !== undefined && (
                <>
                  <p className="text-2xl font-extrabold" style={{ color: GENRES[lastGenre.current].color }}>¡{GENRES[lastGenre.current].label}!</p>
                  <p className="text-sm text-sub">Buscando 10 canciones…</p>
                </>
              )}
              {phase === "between" && (
                <>
                  <p className="text-lg font-extrabold">Turno {turnsDone} terminado</p>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {history.map((index, position) => (
                      <span key={position} className="rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ background: `${GENRES[index].color}33`, color: GENRES[index].color }}>{GENRES[index].label}</span>
                    ))}
                  </div>
                  <div className="flex flex-wrap justify-center gap-3 pt-1">
                    <button type="button" onClick={spin} className="inline-flex items-center gap-2 rounded-full bg-green px-6 py-3 font-extrabold text-black active:scale-95"><RotateCw className="h-5 w-5" /> Girar otra vez</button>
                    {canRetire(turnsDone) && (
                      <button type="button" onClick={leave} className="inline-flex items-center gap-2 rounded-full bg-white/10 px-6 py-3 font-bold hover:bg-white/20"><Flag className="h-5 w-5" /> Retirarme</button>
                    )}
                  </div>
                  {readBestGenreTurns() > 0 && <p className="text-xs text-sub">Tu récord: {Math.max(readBestGenreTurns(), turnsDone)} turnos</p>}
                </>
              )}
            </div>
          </>
        )}

        {phase === "turn" && turn && genre && (
          <div className="space-y-6 text-center">
            <span className="inline-block rounded-full px-4 py-1.5 text-sm font-extrabold" style={{ background: genre.color }}>{genre.label}</span>
            <div className="mx-auto aspect-square w-full max-w-[260px] overflow-hidden rounded-2xl bg-white/5 shadow-2xl">
              {current && <Cover src={current.image} alt="" className="h-full w-full" rounded="rounded-2xl" size={640} />}
            </div>
            <div className="min-w-0">
              <p className="truncate text-xl font-extrabold">{current?.title ?? "Cargando…"}</p>
              <p className="truncate text-sm text-sub">{current?.artists.map((artist) => artist.name).join(", ")}</p>
            </div>
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-widest text-sub">Canción {count} de {turn.tracks.length}</p>
              <div className="flex justify-center gap-1.5" aria-hidden>
                {turn.tracks.map((track, index) => (
                  <span key={track.key} className="h-1.5 w-5 rounded-full" style={{ background: index < heard.length ? genre.color : "rgba(255,255,255,.15)" }} />
                ))}
              </div>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button type="button" aria-label={player.paused ? "Reproducir" : "Pausar"} onClick={() => player.toggle()}
                className="grid h-16 w-16 place-items-center rounded-full bg-white text-black active:scale-95">
                {player.paused ? <Play className="h-7 w-7 fill-current" /> : <Pause className="h-7 w-7 fill-current" />}
              </button>
              <button type="button" onClick={skip} disabled={skips <= 0}
                className="inline-flex items-center gap-2 rounded-full bg-white/10 px-5 py-3 text-sm font-bold hover:bg-white/20 disabled:opacity-40">
                <SkipForward className="h-4 w-4" /> Saltar ({skips})
              </button>
            </div>
            <p className="text-xs text-sub">No puedes salir hasta que termine el turno.</p>
          </div>
        )}
      </div>
    </div>
  );
}

