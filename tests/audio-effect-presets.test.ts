import { describe, expect, it } from "vitest";
import { AUDIO_EFFECT_PRESETS } from "@/lib/audio-effect-presets";
import { CREATIVE_FX_TYPES } from "@/lib/creative-fx";
import { EQ_PRESETS } from "@/lib/equalizer";
import { REVERB_TYPES } from "@/lib/reverb";

describe("audio modification presets", () => {
  it("combines supported equalizer, reverb, creative effects, spatial, and tuning settings", () => {
    expect(AUDIO_EFFECT_PRESETS.map((preset) => preset.id)).toEqual([
      "natural", "bass", "voice", "concert", "spatial", "slowed-reverb", "submarine", "radio", "vinyl",
      "karaoke", "lofi", "nightcore", "dream", "stadium", "cave", "pendulum",
    ]);
    for (const preset of AUDIO_EFFECT_PRESETS) {
      expect(EQ_PRESETS[preset.equalizer]).toBeDefined();
      expect(REVERB_TYPES.some((reverb) => reverb.id === preset.reverb)).toBe(true);
      expect(CREATIVE_FX_TYPES.some((effect) => effect.id === preset.creativeFx)).toBe(true);
      expect(preset.reverbAmount).toBeGreaterThanOrEqual(0);
      expect(preset.reverbAmount).toBeLessThanOrEqual(1);
      expect(preset.creativeFxAmount).toBeGreaterThanOrEqual(0);
      expect(preset.creativeFxAmount).toBeLessThanOrEqual(1);
      expect(preset.speed).toBeGreaterThanOrEqual(0.5);
      expect(preset.speed).toBeLessThanOrEqual(2);
      expect(preset.pitch).toBeGreaterThanOrEqual(-12);
      expect(preset.pitch).toBeLessThanOrEqual(12);
    }
  });

  it("provides a genuine flat reset, a combined Reverb + 8D profile, and slowed Reverb", () => {
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "natural")).toMatchObject({
      equalizer: "Plano",
      reverb: "off",
      creativeFx: "off",
      spatial8d: false,
      speed: 1,
      pitch: 0,
    });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "spatial")).toMatchObject({
      reverb: "room",
      spatial8d: true,
      roominess: 0.4,
    });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "slowed-reverb")).toMatchObject({
      reverb: "hall",
      creativeFx: "off",
      spatial8d: false,
      speed: 0.85,
      pitch: -2,
    });
  });

  it("adds Submarine, Radio, and Vinyl as full quick profiles", () => {
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "submarine")).toMatchObject({
      label: "Submarine",
      creativeFx: "submarine",
      creativeFxAmount: 0.85,
    });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "radio"))?.toMatchObject({ creativeFx: "radio" });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "vinyl"))?.toMatchObject({ creativeFx: "vinyl" });
  });

  it("los perfiles nuevos usan los efectos nuevos", () => {
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "karaoke")?.tone).toMatchObject({ vocalCut: 0.85 });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "lofi")).toMatchObject({ creativeFx: "lofi" });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "cave")).toMatchObject({ reverb: "cave" });
    expect(AUDIO_EFFECT_PRESETS.find((preset) => preset.id === "pendulum")).toMatchObject({ spatial8d: true, spatialPath: "pendulum" });
  });
});
