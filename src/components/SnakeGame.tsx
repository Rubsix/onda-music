"use client";

/**
 * Culebrita de la playlist (minijuego): la culebra se come las portadas de las
 * canciones de la playlist. Al comerte una portada empieza a sonar esa canción
 * (y si termina, sigue la playlist); cada portada se suma al cuerpo y al final
 * se puede reproducir todo lo que te comiste.
 * Controles: deslizar, flechas/WASD o la cruceta en pantalla.
 */

import { createPortal } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Pause, Play, RotateCcw, X } from "lucide-react";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import {
  createSnake,
  keyDir,
  readBestScore,
  saveBestScore,
  step,
  stepInterval,
  swipeDir,
  turn,
  type SnakeDir,
  type SnakeState,
} from "@/lib/snake";
import { artistLine, type Track } from "@/lib/types";
import { Cover } from "@/components/ui";

const COLS = 15;
const ROWS = 15;
const HEAD = "#1ed760";
const BODY = "#1db954";

type Phase = "ready" | "playing" | "paused" | "over";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export default function SnakeGame({
  playlistId,
  playlistName,
  tracks,
  onClose,
  onStartMusic,
  onEat,
  onPlayEaten,
}: {
  playlistId: string;
  playlistName: string;
  tracks: Track[];
  onClose: () => void;
  /** Arranca la playlist si no está sonando (la música acompaña la partida). */
  onStartMusic: () => void;
  /** La canción recién comida pasa a sonar de fondo. */
  onEat: (track: Track) => void;
  /** Reproduce, en orden, las canciones que te comiste. */
  onPlayEaten: (tracks: Track[]) => void;
}) {
  // Solo canciones con portada: son la comida.
  const pool = useMemo(() => {
    const withCover = tracks.filter((track) => track.image);
    return withCover.length ? withCover : tracks;
  }, [tracks]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<SnakeState>(createSnake(COLS, ROWS, pool.length));
  const phaseRef = useRef<Phase>("ready");
  const images = useRef(new Map<string, HTMLImageElement>());
  const [phase, setPhaseState] = useState<Phase>("ready");
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(() => readBestScore(playlistId));
  const [newBest, setNewBest] = useState(false);
  const [won, setWon] = useState(false);
  const [lastEaten, setLastEaten] = useState<Track | null>(null);
  const [size, setSize] = useState(300);

  // Ref: el bucle de animación no se reinicia si cambia la función del padre.
  const onEatRef = useRef(onEat);
  onEatRef.current = onEat;

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  useAndroidBack(true, () => { onClose(); return true; }, 30);

  const image = useCallback((src: string | null): HTMLImageElement | null => {
    if (!src) return null;
    let img = images.current.get(src);
    if (!img) {
      img = new Image();
      img.decoding = "async";
      img.src = src;
      images.current.set(src, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }, []);

  // Precarga las primeras portadas para que la comida aparezca al instante.
  useEffect(() => { pool.slice(0, 40).forEach((track) => image(track.image)); }, [pool, image]);

  // Tablero cuadrado que cabe en pantalla (deja sitio a la cruceta).
  useEffect(() => {
    const fit = () => setSize(Math.max(220, Math.min(window.innerWidth - 32, window.innerHeight - 330, 560)));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const draw = useCallback((now: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size * dpr)) {
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cell = size / COLS;
    const s = stateRef.current;

    ctx.fillStyle = "#121212";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#1a1a1a";
    for (let y = 0; y < ROWS; y++) for (let x = (y % 2); x < COLS; x += 2) ctx.fillRect(x * cell, y * cell, cell, cell);

    // Comida: la portada, con un latido suave.
    const pulse = 1 + Math.sin(now / 180) * 0.06;
    const foodTrack = pool[s.foodTrack];
    const fs = cell * 0.92 * pulse;
    const fx = s.food.x * cell + (cell - fs) / 2;
    const fy = s.food.y * cell + (cell - fs) / 2;
    const foodImg = image(foodTrack?.image ?? null);
    ctx.save();
    roundRect(ctx, fx, fy, fs, fs, cell * 0.18);
    ctx.clip();
    if (foodImg) ctx.drawImage(foodImg, fx, fy, fs, fs);
    else { ctx.fillStyle = "#8e66ac"; ctx.fillRect(fx, fy, fs, fs); }
    ctx.restore();

    // Cuerpo: de la cola a la cabeza, con las portadas comidas.
    for (let i = s.body.length - 1; i >= 0; i--) {
      const c = s.body[i];
      const inset = i === 0 ? cell * 0.04 : cell * 0.1;
      const x = c.x * cell + inset;
      const y = c.y * cell + inset;
      const w = cell - inset * 2;
      if (i === 0) {
        ctx.fillStyle = HEAD;
        roundRect(ctx, x, y, w, w, cell * 0.3);
        ctx.fill();
        // Ojos mirando hacia donde va.
        const look = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[s.dir];
        ctx.fillStyle = "#000";
        const cx = x + w / 2 + look[0] * w * 0.18;
        const cy = y + w / 2 + look[1] * w * 0.18;
        const spread = w * 0.2;
        const ex = look[1] !== 0 ? spread : 0;
        const ey = look[0] !== 0 ? spread : 0;
        ctx.beginPath(); ctx.arc(cx - ex, cy - ey, w * 0.09, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + ex, cy + ey, w * 0.09, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      const track = s.eaten[i - 1] !== undefined ? pool[s.eaten[i - 1]] : null;
      const img = image(track?.image ?? null);
      ctx.save();
      roundRect(ctx, x, y, w, w, cell * 0.2);
      if (img) {
        ctx.clip();
        ctx.drawImage(img, x, y, w, w);
        ctx.strokeStyle = BODY;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = BODY;
        ctx.fill();
      }
      ctx.restore();
    }
  }, [image, pool, size]);

  const finish = useCallback((final: SnakeState, victory: boolean) => {
    setWon(victory);
    setNewBest(saveBestScore(playlistId, final.score));
    setBest(readBestScore(playlistId));
    setPhase("over");
    if (typeof navigator !== "undefined") navigator.vibrate?.(victory ? [30, 40, 30] : 120);
  }, [playlistId, setPhase]);

  // Bucle: dibuja cada frame y avanza la culebra a su ritmo.
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    let acc = 0;
    const loop = (now: number) => {
      const dt = Math.min(250, now - last);
      last = now;
      if (phaseRef.current === "playing") {
        acc += dt;
        const interval = stepInterval(stateRef.current.score);
        while (acc >= interval && phaseRef.current === "playing") {
          acc -= interval;
          const result = step(stateRef.current, pool.length);
          stateRef.current = result.state;
          if (result.ate !== null) {
            const eatenTrack = pool[result.ate] ?? null;
            setScore(result.state.score);
            setLastEaten(eatenTrack);
            if (eatenTrack) onEatRef.current(eatenTrack);
            image(pool[result.state.foodTrack]?.image ?? null);
            navigator.vibrate?.(15);
          }
          if (result.state.over) finish(result.state, result.won);
        }
      } else acc = 0;
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [draw, finish, image, pool]);

  const start = useCallback(() => {
    if (phaseRef.current === "over" || phaseRef.current === "ready") {
      stateRef.current = createSnake(COLS, ROWS, pool.length);
      setScore(0);
      setLastEaten(null);
      setNewBest(false);
      setWon(false);
      if (phaseRef.current === "ready") onStartMusic();
    }
    setPhase("playing");
  }, [onStartMusic, pool.length, setPhase]);

  const steer = useCallback((dir: SnakeDir) => {
    if (phaseRef.current === "ready" || phaseRef.current === "paused") start();
    if (phaseRef.current !== "playing") return;
    stateRef.current = turn(stateRef.current, dir);
  }, [start]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === "playing") setPhase("paused");
    else if (phaseRef.current === "paused") setPhase("playing");
  }, [setPhase]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { onClose(); return; }
      if (event.key === " " || event.key === "p" || event.key === "P") {
        event.preventDefault();
        if (phaseRef.current === "ready" || phaseRef.current === "over") start();
        else togglePause();
        return;
      }
      const dir = keyDir(event.key);
      if (dir) { event.preventDefault(); steer(dir); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, start, steer, togglePause]);

  // Pausa automática si la app pasa a segundo plano.
  useEffect(() => {
    const onHide = () => { if (document.hidden && phaseRef.current === "playing") setPhase("paused"); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [setPhase]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => { touch.current = { x: event.clientX, y: event.clientY }; };
  const onPointerMove = (event: React.PointerEvent) => {
    if (!touch.current) return;
    const dir = swipeDir(event.clientX - touch.current.x, event.clientY - touch.current.y);
    if (dir) { steer(dir); touch.current = { x: event.clientX, y: event.clientY }; }
  };
  const onPointerUp = () => {
    if (touch.current && (phaseRef.current === "ready" || phaseRef.current === "over")) start();
    touch.current = null;
  };

  const eatenTracks = useMemo(() => {
    if (phase !== "over") return [] as Track[];
    // Orden en que te las comiste (la primera quedó al final del cuerpo).
    const seen = new Set<string>();
    return [...stateRef.current.eaten].reverse().map((index) => pool[index]).filter((track): track is Track => {
      if (!track || seen.has(track.key)) return false;
      seen.add(track.key);
      return true;
    });
  }, [phase, pool]);

  const pad = (dir: SnakeDir, Icon: typeof ChevronUp, label: string) => (
    <button
      type="button"
      aria-label={label}
      onPointerDown={(event) => { event.preventDefault(); steer(dir); }}
      className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white active:scale-95 active:bg-white/20"
    >
      <Icon className="h-7 w-7" />
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[120] flex flex-col bg-canvas text-text" role="dialog" aria-label={`Culebrita de ${playlistName}`}>
      <header className="flex items-center gap-3 px-4 pb-2 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Salir del juego" className="rounded-full p-2 hover:bg-white/10">
          <X className="h-6 w-6" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-sub">Culebrita</p>
          <p className="truncate font-bold">{playlistName}</p>
        </div>
        <div className="text-right tabular-nums">
          <p className="text-2xl font-black leading-none">{score}</p>
          <p className="text-[11px] text-sub">Récord {Math.max(best, score)}</p>
        </div>
        {(phase === "playing" || phase === "paused") && (
          <button type="button" onClick={togglePause} aria-label={phase === "paused" ? "Seguir" : "Pausar"} className="rounded-full p-2 hover:bg-white/10">
            {phase === "paused" ? <Play className="h-6 w-6" /> : <Pause className="h-6 w-6" />}
          </button>
        )}
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4">
        <div className="relative" style={{ width: size, height: size }}>
          <canvas
            ref={canvasRef}
            style={{ width: size, height: size, touchAction: "none" }}
            className="rounded-xl"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { touch.current = null; }}
          />
          {phase !== "playing" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-black/70 p-6 text-center backdrop-blur-[2px]">
              {phase === "ready" && (
                <>
                  <p className="text-2xl font-black">Cómete la playlist</p>
                  <p className="max-w-[16rem] text-sm text-sub">Guía la culebra hacia las portadas. La canción que te comes empieza a sonar y se queda en tu cuerpo. No choques con los bordes ni contigo.</p>
                  <button type="button" onClick={start} className="mt-2 rounded-full bg-green px-8 py-3 font-bold text-black active:scale-95">Jugar</button>
                </>
              )}
              {phase === "paused" && (
                <>
                  <p className="text-2xl font-black">En pausa</p>
                  <button type="button" onClick={togglePause} className="mt-2 rounded-full bg-green px-8 py-3 font-bold text-black active:scale-95">Seguir</button>
                </>
              )}
              {phase === "over" && (
                <>
                  <p className="text-2xl font-black">{won ? "¡Te comiste todo el tablero!" : "Fin de la partida"}</p>
                  <p className="text-sm text-sub">
                    {score} {score === 1 ? "canción" : "canciones"}{newBest ? " · ¡nuevo récord!" : ""}
                  </p>
                  <div className="mt-2 flex flex-col gap-2">
                    <button type="button" onClick={start} className="flex items-center justify-center gap-2 rounded-full bg-green px-8 py-3 font-bold text-black active:scale-95">
                      <RotateCcw className="h-4 w-4" /> Jugar otra vez
                    </button>
                    {eatenTracks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => { onPlayEaten(eatenTracks); onClose(); }}
                        className="rounded-full border border-white/30 px-6 py-2.5 text-sm font-bold active:scale-95"
                      >
                        Reproducir lo que te comiste ({eatenTracks.length})
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex h-14 w-full max-w-[560px] items-center gap-3">
          {lastEaten ? (
            <>
              <Cover src={lastEaten.image} alt="" className="h-12 w-12 shrink-0 rounded" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{lastEaten.title}</p>
                <p className="truncate text-xs text-sub">{artistLine(lastEaten)}</p>
              </div>
            </>
          ) : (
            <p className="text-sm text-sub">Desliza sobre el tablero o usa las flechas.</p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 pb-[max(16px,env(safe-area-inset-bottom))] md:hidden">
          <span />{pad("up", ChevronUp, "Arriba")}<span />
          {pad("left", ChevronLeft, "Izquierda")}<span />{pad("right", ChevronRight, "Derecha")}
          <span />{pad("down", ChevronDown, "Abajo")}<span />
        </div>
      </div>
    </div>,
    document.body,
  );
}
