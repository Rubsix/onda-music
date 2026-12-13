import { describe, expect, it } from "vitest";
import { buildContextDJQueue, getContextDJPreset } from "@/lib/context-dj";
import type { Track } from "@/lib/types";

const track = (key: string, durationMs = 180_000): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Tema ${key}`,
  artists: [{ id: `artist-${key}`, name: `Artista ${key}` }],
  album: null,
  image: null,
  durationMs,
  explicit: false,
});

describe("DJ por contexto", () => {
  it("construye una cola local por fases, sin duplicados y con etiquetas explicativas", () => {
    const preset = getContextDJPreset("commute");
    const queue = buildContextDJQueue(
      preset,
      [[track("a"), track("shared")], [track("shared"), track("b"), track("c")], [track("d")]],
      12,
    );

    expect(queue.tracks.map((item) => item.key)).toEqual(["a", "shared", "b", "d"]);
    expect(new Set(queue.tracks.map((item) => item.key)).size).toBe(queue.tracks.length);
    expect(queue.tracks.every((item) => item.themeTag?.includes("Camino a casa"))).toBe(true);
    expect(queue.phases.map((phase) => phase.label)).toEqual(["Salida", "Trayecto", "Llegada"]);
    expect(queue.phases.every((phase) => phase.reason.length > 10)).toBe(true);
  });

  it("mantiene la selección en ONDA y limita la sesión aproximadamente a su duración", () => {
    const preset = getContextDJPreset("workout");
    const queue = buildContextDJQueue(
      preset,
      [[track("warm", 180_000)], [track("peak-1", 180_000), track("peak-2", 180_000), track("peak-3", 180_000)], [track("cool", 180_000)]],
      12,
    );

    expect(queue.tracks.length).toBeGreaterThan(0);
    expect(queue.durationMs).toBeLessThanOrEqual(12 * 60_000);
    expect(queue.tracks[0].themeTag).toContain("Calentamiento");
    expect(queue.tracks.at(-1)?.themeTag).toContain("Recuperación");
  });
});
