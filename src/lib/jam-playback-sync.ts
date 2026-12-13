/** Jam sync is deliberately tolerant of network and timer jitter. */
export const JAM_VISIBLE_SYNC_INTERVAL_MS = 1_000;
export const JAM_BACKGROUND_SYNC_INTERVAL_MS = 10_000;
export const JAM_POSITION_DRIFT_THRESHOLD_MS = 1_500;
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
