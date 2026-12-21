import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { autoOutPoint, barsDurationMs, camelotCompatible, tempoRatio, transitionLanes } from "../src/lib/transitions";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("transiciones de Mix (estilo Spotify)", () => {
  it("las capas empiezan en A y terminan en B", () => {
    for (const volume of ["smooth", "crossfade", "overlap", "cut", "gap"] as const) {
      const start = transitionLanes({ volume, eq: "bassSwap", fx: "none" }, 0);
      const end = transitionLanes({ volume, eq: "bassSwap", fx: "none" }, 1);
      expect(start.gainA).toBeCloseTo(1, 5); expect(start.gainB).toBeCloseTo(0, 5);
      expect(end.gainA).toBeCloseTo(0, 5); expect(end.gainB).toBeCloseTo(1, 5);
      expect(start.lowB).toBe(0); expect(end.lowA).toBe(0);
    }
  });
  it("tempo en compases, ajuste de tempo y Camelot", () => {
    expect(barsDurationMs(8, 120)).toBe(16000);
    expect(tempoRatio(128, 124)).toBeCloseTo(128 / 124, 6);
    expect(tempoRatio(176, 100)).toBe(1);
    expect(tempoRatio(170, 86)).toBeCloseTo(85 / 86, 6);
    expect(camelotCompatible("10B", "11B")).toBe(true);
    expect(camelotCompatible("10B", "10A")).toBe(true);
    expect(camelotCompatible("10B", "3A")).toBe(false);
    expect(autoOutPoint({ downbeatMs: 500 }, 200_000, 16_000, 120) % 2000).toBe(500);
  });
  it("el servicio aplica las capas nativas y la playlist con Mix", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("mixProgram.at(p, mixLanes)");
    expect(service).toContain("maybeArmPlaylistTransition()");
    expect(service).toContain("program.speedWithSongs(bpmA, bpmB, songA, songB)");
    expect(read("android/app/src/main/java/app/onda/music/TransitionProgram.java")).toContain("TransitionProgram.tempoRatio(bpmA, bpmB)");
    const plugin = read("android/app/src/main/java/app/onda/music/OndaPlugin.java");
    expect(plugin).toContain("@PluginMethod public void analyzeTrack");
    expect(plugin).toContain("@PluginMethod public void setMixConfig");
  });
});
