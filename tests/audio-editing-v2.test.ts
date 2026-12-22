import { beforeEach, describe, expect, it } from "vitest";
import { EQ_PRESETS, eqResponseDb, getCustomEQs, presetOf, saveCustomEQ, deleteCustomEQ } from "@/lib/equalizer";
import { isNeutralTone, normalizeTone, NEUTRAL_TONE, TONE_PRESETS } from "@/lib/tone-shaping";
import { CREATIVE_FX_TYPES } from "@/lib/creative-fx";
import { REVERB_TYPES } from "@/lib/reverb";
import { SPATIAL_8D_PATHS } from "@/lib/spatial-audio";

describe("curva del ecualizador", () => {
  it("plano es una línea en 0 dB y los graves suben a la izquierda", () => {
    for (const freq of [30, 200, 1000, 5000, 15000]) expect(eqResponseDb(EQ_PRESETS.Plano, freq)).toBeCloseTo(0, 6);
    const bass = EQ_PRESETS.Graves;
    expect(eqResponseDb(bass, 40)).toBeGreaterThan(5);
    expect(eqResponseDb(bass, 12000)).toBeLessThan(0);
    expect(eqResponseDb(EQ_PRESETS.Plano, 1000, 3)).toBeCloseTo(3, 6);
  });
});

describe("mis ajustes del ecualizador", () => {
  beforeEach(() => { for (const item of getCustomEQs()) deleteCustomEQ(item.name); });
  it("guarda, reconoce y borra un ajuste propio", () => {
    expect(saveCustomEQ("Carro", [3, 1, 0, 2, 4])).toBe(true);
    expect(presetOf([3, 1, 0, 2, 4])).toBe("Carro");
    expect(saveCustomEQ("Rock", [1, 1, 1, 1, 1])).toBe(false);
    expect(saveCustomEQ("  ", [1, 1, 1, 1, 1])).toBe(false);
    deleteCustomEQ("Carro");
    expect(presetOf([3, 1, 0, 2, 4])).toBeNull();
  });
  it("guarda como mucho seis y reemplaza el más antiguo", () => {
    for (let i = 0; i < 8; i++) saveCustomEQ(`Mío ${i}`, [i, 0, 0, 0, 0]);
    expect(getCustomEQs().map((item) => item.name)).toEqual(["Mío 2", "Mío 3", "Mío 4", "Mío 5", "Mío 6", "Mío 7"]);
  });
  it("los estilos de ONDA no se repiten", () => {
    const shapes = Object.values(EQ_PRESETS).map((gains) => gains.join(","));
    expect(new Set(shapes).size).toBe(shapes.length);
  });
});

describe("carácter del sonido: brillo y quitar voz", () => {
  it("limita los valores y cuenta como cambio", () => {
    expect(normalizeTone({ trebleDb: 20, vocalCut: 3 })).toMatchObject({ trebleDb: 6, vocalCut: 1 });
    expect(isNeutralTone({ ...NEUTRAL_TONE, vocalCut: 0.5 })).toBe(false);
    expect(TONE_PRESETS.find((item) => item.id === "karaoke")?.tone.vocalCut).toBeGreaterThan(0.5);
  });
});

describe("efectos nuevos", () => {
  it("cada tipo llega al motor con un número distinto", () => {
    const fx = CREATIVE_FX_TYPES.map((item) => item.nativeType);
    expect(new Set(fx).size).toBe(fx.length);
    expect(CREATIVE_FX_TYPES.map((item) => item.id)).toEqual(expect.arrayContaining(["lofi", "echo", "chorus", "tremolo"]));
    expect(REVERB_TYPES.map((item) => item.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(SPATIAL_8D_PATHS.map((item) => item.native)).toEqual([0, 1]);
  });
});
