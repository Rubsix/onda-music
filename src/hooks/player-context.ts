"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ThematicSectionSummary } from "@/lib/shuffle-modes";
import type { ShuffleMode, Track } from "@/lib/types";

/** Resumen de la sesión recuperada, para el botón "continuar donde ibas". */
export interface RestoredSession {
  title: string;
  artist: string;
  image: string | null;
  index: number;
  total: number;
}

export interface PlayerApi {
  ready: boolean;
  buffering: boolean;
  manualPlaybackRequired: boolean;
  playbackError: string | null;
  /** Solo en Android: código del error nativo (AUDIO_PROVIDER_BLOCKED = YouTube rechaza esta red). */
  playbackErrorCode?: string | null;
  current: Track | null;
  paused: boolean;
  /** Posición publicada en el estado global, actualizada ~1 vez por segundo
   *  para no re-renderizar toda la app con cada tick del reloj.
   *  Para UI fluida (barras de progreso, letras) usar usePlayerClock(). */
  positionMs: number;
  /** Posición exacta al instante, sin provocar re-render (lee un ref). */
  getPositionMs(): number;
  durationMs: number;
  volume: number;
  shuffle: boolean;
  shuffleMode: ShuffleMode;
  shuffleBusy: boolean;
  thematicSections: ThematicSectionSummary[];
  repeatMode: number; // 0 off · 1 lista · 2 pista
  /** Sesión recuperada tras recargar (web): la cola y la canción donde ibas. En Android la
   *  sesión se restaura sola, así que vale null. */
  restoredSession: RestoredSession | null;
    autoplay: boolean;
  /** Duración del crossfade entre canciones, en segundos (0 = desactivado). */
  crossfadeSec: number;
  /** True mientras se está ejecutando un crossfade. */
  crossfading: boolean;
  /** Sesión del Mezclador DJ en curso (A fundiendo hacia B). */
  mixing?: boolean;
  /** Canción que entra mientras suena la transición en directo (solo Android). */
  mixIncoming?: Track | null;
  /** Velocidad actual del motor nativo, de 0.5x a 2x. */
  playbackSpeed: number;
  /** Ajuste de tono independiente, en semitonos (-12 a +12). */
  pitchSemitones: number;
  /** Motor del slot activo: "html" (<audio> nativo) o "yt" (iframe). */
  engineNow: "yt" | "html" | "native";
  notice: string | null;
  queue: Track[];
  queueIndex: number;
  contextId: string | null;
  play(tracks: Track[], index?: number, contextId?: string | null): void;
  /** Actualiza la cola recibida sin reiniciar el tema que ya está sonando. */
  syncQueue(tracks: Track[], index: number, contextId: string | null): void;
  /** Precarga la resolución YouTube mientras el usuario navega la lista. */
  prefetch(track: Track): void;
  /** Adelanta solo la búsqueda de la coincidencia (Android); en web no hace nada. */
  prefetchMatch?(track: Track): void;
  playAt(index: number): void;
  addToQueue(t: Track): void;
  addTracksToQueue(tracks: Track[]): void;
  /** Quita una pista futura de la cola sin interrumpir la actual. */
  removeFromQueue(index: number): void;
  /**
   * Quita de la cola todas las veces que aparecen esas canciones (por ejemplo,
   * al borrar descargas). Si se quita la que suena, pasa a la siguiente que
   * quede. La pantalla cambia al instante; la promesa se cumple cuando el
   * reproductor ya las soltó (así se puede borrar el archivo) con cuántas
   * entradas quitó.
   */
  removeTracksFromQueue(keys: readonly string[]): Promise<number>;
  /** Vacía lo que sigue a la canción actual. */
  clearUpcoming(): void;
  dedupeQueue(): void;
  /** Mueve una canción dentro de la cola (reordenar por arrastre). */
  moveInQueue(from: number, to: number): void;
  /** Guarda la canción actual para oírla sin conexión. */
  saveOfflineCurrent(): Promise<void>;
  /** Quita la canción actual de las guardadas sin conexión. */
  removeOfflineCurrent(): Promise<void>;
  sleepAt: number | null;
  setSleepTimer(min: number | null): void;
  toggle(): void;
  /** Sincroniza la pausa de forma idempotente (Jam); no alterna el estado. */
  setPlaybackPaused(paused: boolean): void;
  next(): void;
  previous(): void;
  seek(ms: number): void;
  setVolume(v: number): void;
  /** Temporary output gain (0..1), independent of and not saved over user volume. */
  setTransientGain(gain: number): void;
  setShuffle(on: boolean): void;
  setShuffleMode(
    mode: ShuffleMode,
    seedTracks?: Track[],
    targetContextId?: string | null,
    startPlayback?: boolean,
  ): Promise<void>;
  cycleShuffleMode(): Promise<void>;
  cycleRepeat(): void;
  setAutoplay(on: boolean): void;
  /** Configura la duración del crossfade (0-12s; 0 lo desactiva). */
  setCrossfade(seconds: number): void;
  /** Velocidad (0.5-2x) y tono independiente (-12 a +12 semitonos). */
  setPlaybackTuning(speed: number, pitchSemitones: number): void;
  /**
   * Jam: acelera o frena un poco (0.96 a 1.04) para alcanzar al anfitrión sin saltos.
   * No cambia el tono ni la velocidad guardada; 1 lo quita.
   */
  setSyncRate(rate: number): void;
  startRadio(expectedContextId?: string): Promise<void>;
  retryCurrent(): Promise<void>;
  flash(msg: string): void;  /** Retoma la sesión recuperada solo en la web; en el shell Android no hace nada. */
  resumeRestored(): void;

}

export type PlayerControlsApi = Omit<PlayerApi, "positionMs">;

export const PlayerContext = createContext<PlayerApi | null>(null);
/** Snapshot for controls and screens that do not need the coarse position ticker. */
export const PlayerControlsContext = createContext<PlayerControlsApi | null>(null);

export function usePlayer(): PlayerApi {
  const value = useContext(PlayerContext);
  if (!value) throw new Error("usePlayer fuera de <PlayerProvider>");
  return value;
}

/** Read player state without subscribing to the once-per-second position updates. */
export function usePlayerControls(): PlayerControlsApi {
  const value = useContext(PlayerControlsContext);
  if (!value) throw new Error("usePlayerControls fuera de <PlayerProvider>");
  return value;
}

/**
 * Reloj local de reproducción: devuelve la posición fluida (por defecto cada
 * 250 ms) re-renderizando SOLO al componente que lo usa. El resto de la app
 * recibe positionMs del contexto a ~1 Hz, lo que elimina los re-renders
 * globales que causaban lag.
 */
export function usePlayerClock(intervalMs = 250): number {
  const player = usePlayer();
  const { getPositionMs, paused, buffering, positionMs } = player;
  const [position, setPosition] = useState(() => getPositionMs());
  useEffect(() => {
    setPosition(getPositionMs());
    if (paused && !buffering) return; // en pausa el reloj no avanza
    const id = window.setInterval(() => {
      setPosition((prev) => {
        const next = getPositionMs();
        // Evitar renders si el motor aún no movió el reloj.
        return Math.abs(next - prev) < 16 ? prev : next;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
    // positionMs (global, ~1 Hz) resincroniza tras seeks hechos en pausa.
  }, [getPositionMs, intervalMs, paused, buffering, positionMs]);
  return position;
}
