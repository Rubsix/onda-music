import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("efectos creativos nativos", () => {
  it("conecta cada procesador a su deck y conserva sus ajustes entre arranques", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("creativeFxDeckA, context.transitionFx, context.crossfadeGain");
    expect(service).toContain("creativeFxDeckB, context.transitionFx, context.crossfadeGain");
    expect(service).toContain("setCreativeFx(prefs.getInt(\"creativeFxType\"");
    expect(service).toContain("putInt(\"creativeFxType\", creativeFxType)");
    const plugin = read("android/app/src/main/java/app/onda/music/OndaPlugin.java");
    expect(plugin).toContain("public void setCreativeFx(PluginCall call)");
    expect(read("src/lib/native.ts")).toContain("setCreativeFx(options: { type: number; amount: number })");
  });

  it("tiene DSP diferenciado para Submarine, Radio y Vinilo en PCM 16-bit y float", () => {
    const processor = read("android/app/src/main/java/app/onda/music/CreativeFxAudioProcessor.java");
    for (const mode of ["SUBMARINE", "RADIO", "VINYL"]) expect(processor).toContain(`public static final int ${mode}`);
    expect(processor).toContain("C.ENCODING_PCM_FLOAT");
    expect(processor).toContain("radioHighAlpha");
    expect(processor).toContain("vinylAlpha");
    expect(processor).toContain("Math.pow(560.0 / 16000.0, amount)");
  });

  it("expone selección e intensidad y sincroniza el estado nativo", () => {
    const ui = read("src/components/Equalizer.tsx");
    expect(ui).toContain("CreativeFxCard");
    expect(ui).toContain('aria-label="Tipo de efecto creativo"');
    expect(ui).toContain('aria-label="Intensidad del efecto creativo"');
    const store = read("src/lib/creative-fx.ts");
    expect(store).toContain('LS_KEY = "onda.creative-fx.v1"');
    expect(store).toContain("Onda.setCreativeFx({");
    expect(read("src/hooks/native-player.tsx")).toContain("syncNativeCreativeFx()");
  });

  it("aplica el efecto elegido desde perfiles rápidos sin dejar efectos residuales al resetear", () => {
    const panel = read("src/components/NowPlayingPanel.tsx");
    expect(panel).toContain("creativeFx.setType(preset.creativeFx)");
    expect(panel).toContain("creativeFx.setAmount(preset.creativeFxAmount)");
    const presets = read("src/lib/audio-effect-presets.ts");
    expect(presets).toContain('id: "submarine"');
    expect(presets).toContain('id: "radio"');
    expect(presets).toContain('id: "vinyl"');
  });
});
