/**
 * Sincronización del Jam. Tres piezas:
 * - reloj: cada teléfono estima la diferencia entre su hora y la del servidor;
 * - posición: el anfitrión envía cuándo midió su posición, y el invitado la proyecta
 *   con la hora del servidor (más su ajuste manual de retraso);
 * - corrección: las diferencias pequeñas se corrigen acelerando o frenando la canción
 *   unos puntos (no se nota); solo las grandes se corrigen con un salto.
 */
export const JAM_VISIBLE_SYNC_INTERVAL_MS = 1_000;
export const JAM_BACKGROUND_SYNC_INTERVAL_MS = 10_000;
/** Por encima de esta diferencia se salta; por debajo se corrige acelerando o frenando un poco. */
export const JAM_POSITION_DRIFT_THRESHOLD_MS = 1_000;
export const JAM_POSITION_SEEK_COOLDOWN_MS = 4_000;

/**
 * A Jam guest should hard-seek only when drift is material, the decoder is
 * ready, and no corrective seek was issued moments ago. Frequent seeks reset
 * browser/native decoders and sound like playback pausing every poll.
 */
export function shouldHardSyncJamPosition(
  localPositionMs: number,
  hostPositionMs: number,
  buffering: boolean,
  lastSeekAtMs: number,
  nowMs: number,
): boolean {
  if (buffering || !Number.isFinite(localPositionMs) || !Number.isFinite(hostPositionMs)) return false;
  if (Math.abs(hostPositionMs - localPositionMs) <= JAM_POSITION_DRIFT_THRESHOLD_MS) return false;
  if (lastSeekAtMs > 0 && nowMs - lastSeekAtMs < JAM_POSITION_SEEK_COOLDOWN_MS) return false;
  return true;
}

/** Tras volver al frente en Android, el estado de la interfaz tarda un instante en refrescarse. */
export const JAM_RESUME_SETTLE_MS = 2_000;

export function isJamResumeSettling(resumedAtMs: number, nowMs: number): boolean {
  return resumedAtMs > 0 && nowMs - resumedAtMs < JAM_RESUME_SETTLE_MS;
}

/* ---------------------------------- reloj ---------------------------------- */

const CLOCK_SAMPLES = 8;
export interface JamClockSample { offsetMs: number; rttMs: number }

/**
 * Estima la diferencia entre el reloj del teléfono y el del servidor. Cada petición da
 * una muestra: el servidor respondió a mitad del viaje, más o menos. Se usa la muestra
 * con el viaje más corto de las últimas ocho, que es la menos afectada por la red.
 */
export function createJamClock() {
  const samples: JamClockSample[] = [];
  return {
    add(sentAtMs: number, receivedAtMs: number, serverTime: unknown): void {
      const server = Number(serverTime);
      const rtt = receivedAtMs - sentAtMs;
      if (!Number.isFinite(server) || server <= 0 || !(rtt >= 0) || rtt > 10_000) return;
      samples.push({ offsetMs: server - (sentAtMs + rtt / 2), rttMs: rtt });
      if (samples.length > CLOCK_SAMPLES) samples.shift();
    },
    /** True cuando ya hay al menos una muestra (antes, mejor no fiarse del reloj local). */
    ready(): boolean { return samples.length > 0; },
    offsetMs(): number {
      let best: JamClockSample | null = null;
      for (const sample of samples) if (!best || sample.rttMs < best.rttMs) best = sample;
      return best ? Math.round(best.offsetMs) : 0;
    },
    /** Hora del servidor, estimada. */
    now(localNowMs = Date.now()): number { return localNowMs + this.offsetMs(); },
    reset(): void { samples.length = 0; },
  };
}
export type JamClock = ReturnType<typeof createJamClock>;

/* -------------------------------- posición --------------------------------- */

export const JAM_LATENCY_MIN_MS = -500;
export const JAM_LATENCY_MAX_MS = 500;
export const JAM_LATENCY_STEP_MS = 50;
const JAM_LATENCY_KEY = "onda.jam.latencyMs";

export function clampJamLatency(value: unknown): number {
  const ms = Math.round(Number(value) / JAM_LATENCY_STEP_MS) * JAM_LATENCY_STEP_MS;
  if (!Number.isFinite(ms)) return 0;
  return Math.max(JAM_LATENCY_MIN_MS, Math.min(JAM_LATENCY_MAX_MS, ms));
}
/** Ajuste manual del invitado: positivo adelanta su música (auriculares Bluetooth, por ejemplo). */
export function loadJamLatency(storage: Pick<Storage, "getItem"> | null): number {
  try { return clampJamLatency(storage?.getItem(JAM_LATENCY_KEY) ?? 0); } catch { return 0; }
}
export function saveJamLatency(storage: Pick<Storage, "setItem"> | null, value: number): void {
  try { storage?.setItem(JAM_LATENCY_KEY, String(clampJamLatency(value))); } catch { /* noop */ }
}

/** Dónde debe sonar ahora la canción del anfitrión, en el reloj del servidor. */
export function jamTargetPositionMs(
  state: { positionMs?: number; positionAt?: number; beatAt?: number; paused?: boolean },
  serverNowMs: number,
  latencyMs = 0,
  durationMs = 0,
): number {
  const base = Math.max(0, Number(state.positionMs) || 0);
  if (state.paused) return base;
  const at = Number(state.positionAt) || Number(state.beatAt) || serverNowMs;
  const target = base + Math.max(0, serverNowMs - at) + latencyMs;
  const clamped = Math.max(0, target);
  return durationMs > 0 ? Math.min(clamped, Math.max(0, durationMs - 250)) : clamped;
}

/* ------------------------------- corrección -------------------------------- */

/** Diferencia que se considera «a la par». */
export const JAM_SYNCED_MS = 250;
/** Por debajo de esto no se toca nada: es ruido de la medida. */
export const JAM_NUDGE_DEADBAND_MS = 60;
/** Máximo que se acelera o frena la canción para alcanzar al anfitrión (4 %). */
export const JAM_NUDGE_MAX = 0.04;
/** Con 120 ms de diferencia ya se usa el máximo; con menos, en proporción. */
const JAM_NUDGE_FULL_MS = 3_000 * JAM_NUDGE_MAX;

export type JamCorrection = { kind: "none"; rate: 1 } | { kind: "nudge"; rate: number } | { kind: "seek"; rate: 1 };

/**
 * Qué hacer con la diferencia entre la posición del invitado y la del anfitrión.
 * Las diferencias grandes saltan (con la pausa de siempre entre saltos); las pequeñas
 * aceleran o frenan la canción en proporción, sin cambiar el tono.
 */
export function planJamCorrection(
  localPositionMs: number,
  targetPositionMs: number,
  buffering: boolean,
  paused: boolean,
  lastSeekAtMs: number,
  nowMs: number,
): JamCorrection {
  if (buffering || paused || !Number.isFinite(localPositionMs) || !Number.isFinite(targetPositionMs)) return { kind: "none", rate: 1 };
  const drift = targetPositionMs - localPositionMs;
  if (Math.abs(drift) > JAM_POSITION_DRIFT_THRESHOLD_MS) {
    if (shouldHardSyncJamPosition(localPositionMs, targetPositionMs, buffering, lastSeekAtMs, nowMs)) return { kind: "seek", rate: 1 };
    // Recién saltó: mientras tanto, acercarse al máximo sin otro salto.
    return { kind: "nudge", rate: 1 + Math.sign(drift) * JAM_NUDGE_MAX };
  }
  if (Math.abs(drift) <= JAM_NUDGE_DEADBAND_MS) return { kind: "none", rate: 1 };
  const delta = Math.max(-JAM_NUDGE_MAX, Math.min(JAM_NUDGE_MAX, (drift / JAM_NUDGE_FULL_MS) * JAM_NUDGE_MAX));
  return { kind: "nudge", rate: Math.round((1 + delta) * 1000) / 1000 };
}
