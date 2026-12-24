"use client";

import { useSyncExternalStore } from "react";
import type { GuessRound } from "@/lib/lab/guess";
import type { Track } from "@/lib/types";

/** Lo que sonaba antes de un juego, para devolverlo tal cual al terminar. */
export interface SavedSession {
  queue: Track[];
  queueIndex: number;
  contextId: string | null;
  positionMs: number;
  paused: boolean;
}

export interface GuessGameState {
  id: number;
  rounds: GuessRound[];
  pool: Track[];
  /** Claves que suenan sin red (descargadas o enteras en caché): las rondas salen primero de ahí. */
  ready?: string[];
  saved: SavedSession | null;
}

/** Restauración en curso: cuando vuelva a sonar `key`, ir a `positionMs` (y pausar si estaba en pausa). */
export interface PendingRestore {
  key: string;
  positionMs: number;
  paused: boolean;
  since: number;
}

/** Ruleta de géneros abierta: lo que sonaba antes, para devolverlo al retirarse. */
export interface GenreGameState {
  id: number;
  saved: SavedSession | null;
}

/** Estado en vivo del Laboratorio (compartido entre el motor y la pantalla). */
export interface LabLive {
  cadence: number;
  runBpm: number | null;
  runLoading: boolean;
  placeName: string | null;
  visualizerOpen: boolean;
  /** Modo coche a pantalla completa. */
  carModeOpen: boolean;
  /** Clip para estados abierto como hoja (desde el menú de la canción que suena). */
  clipOpen?: boolean;
  guessGame: GuessGameState | null;
  genreGame: GenreGameState | null;
  pendingRestore: PendingRestore | null;
}

let state: LabLive = { cadence: 0, runBpm: null, runLoading: false, placeName: null, visualizerOpen: false, carModeOpen: false, guessGame: null, genreGame: null, pendingRestore: null };
const listeners = new Set<() => void>();

export function getLabLive(): LabLive { return state; }
export function setLabLive(patch: Partial<LabLive>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useLabLive(): LabLive {
  return useSyncExternalStore(subscribe, getLabLive, getLabLive);
}

const RUN_KEY = "onda.lab.run";
export function runModeOn(): boolean {
  try { return localStorage.getItem(RUN_KEY) === "1"; } catch { return false; }
}
export function setRunModeOn(value: boolean): void {
  try { if (value) localStorage.setItem(RUN_KEY, "1"); else localStorage.removeItem(RUN_KEY); } catch { /* bloqueado */ }
}

/** Campanita corta (inicio/fin de un bloque de enfoque). */
export function chime(): void {
  try {
    const ctx = new AudioContext();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.9);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 1);
    });
    window.setTimeout(() => void ctx.close(), 1_600);
  } catch { /* sin audio */ }
}
