export const BLIND_DUEL_CLIP_MS = 12_000;

export function getBlindDuelClipWindow(
  trackKey: string,
  round: number,
  label: "A" | "B",
  durationMs: number,
): { startMs: number; endMs: number } {
  const duration = durationMs > 0 ? durationMs : 180_000;
  const clipLength = Math.min(BLIND_DUEL_CLIP_MS, duration);
  const maxStart = Math.max(0, duration - clipLength);
  let hash = 2_166_136_261;
  const seed = `${trackKey}:${round}:${label}`;
  for (let index = 0; index < seed.length; index++) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16_777_619);
  }
  const fraction = (hash >>> 0) / 4_294_967_296;
  const startMs = maxStart > 0 ? Math.floor(fraction * (maxStart + 1)) : 0;
  return { startMs, endMs: startMs + clipLength };
}
