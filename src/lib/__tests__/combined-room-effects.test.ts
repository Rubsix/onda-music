import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});

describe("combinación de Reverb y Audio 8D", () => {
  it.each(["reverb-first", "8d-first"] as const)("conserva ambos efectos al activarlos en orden %s y tras reiniciar", async (order) => {
    const reverb = await import("@/lib/reverb");
    const spatial = await import("@/lib/spatial-audio");

    if (order === "reverb-first") {
      reverb.setReverbType("hall");
      spatial.setSpatial8DEnabled(true);
      spatial.setSpatial8DRoominess(0.6);
      spatial.setSpatial8DRealism(true);
    } else {
      spatial.setSpatial8DEnabled(true);
      spatial.setSpatial8DRoominess(0.6);
      spatial.setSpatial8DRealism(true);
      reverb.setReverbType("hall");
    }

    expect(reverb.getReverbState().type).toBe("hall");
    expect(spatial.getSpatial8DState()).toMatchObject({ enabled: true, roominess: 0.6, realism: true });
    expect(JSON.parse(localStorage.getItem("onda.reverb.v1") || "null")).toMatchObject({ type: "hall" });
    expect(JSON.parse(localStorage.getItem("onda.8d") || "null")).toMatchObject({
      enabled: true,
      roominess: 0.6,
      realism: true,
    });

    vi.resetModules();
    const restoredReverb = await import("@/lib/reverb");
    const restoredSpatial = await import("@/lib/spatial-audio");
    expect(restoredReverb.getReverbState().type).toBe("hall");
    expect(restoredSpatial.getSpatial8DState()).toMatchObject({ enabled: true, roominess: 0.6, realism: true });
  });
});
