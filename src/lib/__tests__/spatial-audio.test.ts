import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeMock = vi.hoisted(() => ({ setSpatial8D: vi.fn(async () => undefined) }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: nativeMock }));

async function loadSpatialAudio() {
  vi.resetModules();
  return import("@/lib/spatial-audio");
}

beforeEach(() => {
  localStorage.clear();
  nativeMock.setSpatial8D.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("immersive 8D settings", () => {
  it("defaults to a clearly audible orbit rather than a slow, shallow pan", async () => {
    const spatial = await loadSpatialAudio();
    expect(spatial.getSpatial8DState()).toMatchObject({
      enabled: false,
      depth: 0.8,
      cycleSeconds: 8,
      roominess: 0.4,
      style: "orbit",
    });
    expect(spatial.SPATIAL_MIN_CYCLE).toBe(2);
  });

  it("keeps realistic-room 8D enabled when changing the orbit profile", async () => {
    const spatial = await loadSpatialAudio();
    spatial.setSpatial8DRealism(true);
    spatial.applySpatial8DStyle("orbit");
    expect(spatial.getSpatial8DState()).toMatchObject({
      enabled: true,
      depth: 0.8,
      cycleSeconds: 8,
      roominess: 0.4,
      realism: true,
      style: "orbit",
    });
  });

  it("migrates old gentle defaults, whether or not the prior build saved a style", async () => {
    localStorage.setItem("onda.8d", JSON.stringify({
      enabled: true,
      depth: 0.38,
      cycleSeconds: 18,
      roominess: 0.12,
      realism: true,
      style: "gentle",
    }));
    const spatial = await loadSpatialAudio();
    expect(spatial.getSpatial8DState()).toMatchObject({
      enabled: true,
      depth: 0.58,
      cycleSeconds: 12,
      roominess: 0.28,
      realism: true,
      style: "gentle",
    });

    localStorage.setItem("onda.8d", JSON.stringify({
      enabled: true,
      depth: 0.38,
      cycleSeconds: 18,
      roominess: 0.12,
      realism: false,
    }));
    const migratedDefaults = await loadSpatialAudio();
    expect(migratedDefaults.getSpatial8DState()).toMatchObject({
      enabled: true,
      depth: 0.8,
      cycleSeconds: 8,
      roominess: 0.4,
      realism: false,
      style: "orbit",
    });
  });
});
