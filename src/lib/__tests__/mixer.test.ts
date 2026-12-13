import { describe, expect, it } from "vitest";
import {
  MIX_PRESETS,
  alignSpeed,
  clampBpm,
  clampTransition,
  mixCurveValue,
  presetById,
  pseudoWaveform,
  secondsAt,
  rememberTrackBpm,
  trackBpm,
  waveDragModeAt,
} from "@/lib/mixer";

describe("pseudoWaveform", () => {
  it("es determinística por canción y distinta entre canciones", () => {
    const a1 = pseudoWaveform("track:abc");
    const a2 = pseudoWaveform("track:abc");
    const b = pseudoWaveform("track:xyz");
    expect(a1).toEqual(a2);
    expect(a1).not.toEqual(b);
    expect(a1.length).toBe(140);
  });

  it("los valores quedan en rango visible (0.18..1)", () => {
    for (const v of pseudoWaveform("spotify:track:0VjIjW4GlUZAMYd2vXMi3b")) {
      expect(v).toBeGreaterThanOrEqual(0.18);
      expect(v).toBeLessThanOrEqual(1.0001);
    }
  });
});

describe("mixCurveValue (réplica de MixCurves.java)", () => {
  it("extremos fijados en 0 y 1 para las tres curvas", () => {
    for (const kind of [0, 1, 2] as const) {
      expect(mixCurveValue(kind, 0)).toBe(0);
      expect(mixCurveValue(kind, 1)).toBe(1);
    }
  });
  it("lineal = identidad; suave = p²; S = smoothstep simétrica", () => {
    expect(mixCurveValue(0, 0.6)).toBeCloseTo(0.6);
    expect(mixCurveValue(1, 0.6)).toBeCloseTo(0.36);
    expect(mixCurveValue(2, 0.5)).toBeCloseTo(0.5);
    expect(mixCurveValue(2, 0.3)).toBeCloseTo(1 - mixCurveValue(2, 0.7), 10);
  });
});

describe("duración de transición y BPM", () => {
  it("clampTransition sanea entradas (0.8–45 s)", () => {
    expect(clampTransition(0.3)).toBeCloseTo(0.8);
    expect(clampTransition(999)).toBe(45);
    expect(clampTransition(Number.NaN)).toBe(8);
  });
  it("clampBpm sanea entradas", () => {
    expect(clampBpm(30)).toBe(40);
    expect(clampBpm(999)).toBe(220);
    expect(clampBpm(Number.NaN)).toBe(120);
  });
});

describe("alignSpeed", () => {
  it("986→96 BPM pide 1:1; 100→110 frena B", () => {
    expect(alignSpeed(96, 96)).toBe(1);
    expect(alignSpeed(100, 110)).toBeCloseTo(100 / 110);
  });
  it("se limita a ±15 % para no deformar la voz", () => {
    expect(alignSpeed(100, 200)).toBe(0.85);
    expect(alignSpeed(200, 100)).toBe(1.15);
  });
});

describe("presets DJ", () => {
  it("los cuatro existen con campos válidos y defaults sensatos", () => {
    const ids = MIX_PRESETS.map((p) => p.id);
    expect(ids).toEqual(["auto", "fade", "rise", "blend", "club", "cortina"]);
    for (const preset of MIX_PRESETS) {
      expect(preset.durationSec).toBeGreaterThanOrEqual(3);
      expect(preset.durationSec).toBeLessThanOrEqual(45);
      expect(preset.eqSwap).toBeGreaterThanOrEqual(0);
      expect(preset.eqSwap).toBeLessThanOrEqual(100);
      expect(preset.curveOut).toBeGreaterThanOrEqual(0);
      expect(preset.curveOut).toBeLessThanOrEqual(3);
    }
    expect(MIX_PRESETS[0]!.id).toBe("auto");
    // El preset diario mezcla con potencia constante (sin "hueco" de volumen).
    expect(MIX_PRESETS[0]!.curveOut).toBe(3);
    expect(MIX_PRESETS[0]!.curveIn).toBe(3);
    // Los presets DJ usan el barrido pasa-altos (modo filtro 1).
    expect(MIX_PRESETS.find((p) => p.id === "club")?.filterMode).toBe(1);
    expect(MIX_PRESETS.find((p) => p.id === "cortina")?.filterMode).toBe(1);
    for (const preset of MIX_PRESETS) {
      expect(preset.filterMode === undefined || preset.filterMode === 0 || preset.filterMode === 1).toBe(true);
    }
    expect(presetById("inexistente").id).toBe("auto");
    expect(presetById("rise").durationSec).toBe(20);
  });
});

describe("memoria de BPM por canción", () => {
  it("recuerda y devuelve el ajuste por clave de canción", () => {
    const track = { key: "test:mix:bpm:1" };
    expect(trackBpm(track)).toBeNull();
    rememberTrackBpm(track, 128);
    expect(trackBpm(track)).toBe(128);
    rememberTrackBpm(track, 500); // se sanea
    expect(trackBpm(track)).toBe(220);
    expect(trackBpm({ key: "otra:cancion" })).toBeNull();
  });
});


describe("editor directo sobre la onda", () => {
  it("secondsAt mapea píxeles a segundos dentro del tramo", () => {
    expect(secondsAt(0, 600, 34, 10)).toBeCloseTo(10);
    expect(secondsAt(300, 600, 34, 10)).toBeCloseTo(27);
    expect(secondsAt(-50, 600, 34, 10)).toBeCloseTo(10); // se sujeta al borde
    expect(secondsAt(999, 600, 34, 10)).toBeCloseTo(44);
  });
  it("waveDragModeAt coge el borde cercano o el cuerpo", () => {
    expect(waveDragModeAt(90, 100, 360)).toBe("start");
    expect(waveDragModeAt(352, 100, 360)).toBe("end");
    expect(waveDragModeAt(200, 100, 360)).toBe("move");
  });
});
