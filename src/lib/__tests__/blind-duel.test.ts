import { describe, expect, it } from "vitest";
import { BLIND_DUEL_CLIP_MS, getBlindDuelClipWindow } from "@/lib/blind-duel";

describe("fragmentos del duelo a ciegas", () => {
  it("elige un recorte reproducible de 12 segundos dentro de la canción", () => {
    const first = getBlindDuelClipWindow("track-123", 2, "A", 210_000);
    const repeated = getBlindDuelClipWindow("track-123", 2, "A", 210_000);

    expect(first).toEqual(repeated);
    expect(first.endMs - first.startMs).toBe(BLIND_DUEL_CLIP_MS);
    expect(first.startMs).toBeGreaterThanOrEqual(0);
    expect(first.endMs).toBeLessThanOrEqual(210_000);
  });

  it("cambia el punto de escucha entre candidatas y rondas", () => {
    const a = getBlindDuelClipWindow("track-123", 2, "A", 210_000);
    const b = getBlindDuelClipWindow("track-123", 2, "B", 210_000);
    const nextRound = getBlindDuelClipWindow("track-123", 3, "A", 210_000);

    expect(b.startMs).not.toBe(a.startMs);
    expect(nextRound.startMs).not.toBe(a.startMs);
  });

  it("limita la duración cuando la canción dura menos de 12 segundos", () => {
    expect(getBlindDuelClipWindow("short-track", 0, "A", 5_000)).toEqual({ startMs: 0, endMs: 5_000 });
  });

  it("usa un fragmento de 12 segundos si no se conoce la duración", () => {
    const clip = getBlindDuelClipWindow("unknown-track", 0, "B", 0);
    expect(clip.endMs - clip.startMs).toBe(BLIND_DUEL_CLIP_MS);
    expect(clip.endMs).toBeLessThanOrEqual(180_000);
  });
});
