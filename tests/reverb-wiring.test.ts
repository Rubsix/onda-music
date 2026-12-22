import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("Reverb nativo", () => {
  it("expone los cinco tipos además del bypass", () => {
    const settings = read("src/lib/reverb.ts");
    for (const label of ["Sala", "Hall", "Plate", "Iglesia", "Estudio"]) expect(settings).toContain(label);
  });

  it("el ajuste llega a los dos decks de Media3 y se conserva entre arranques", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("new AudioProcessor[]{ context.pitchShift, toneDeckA, spatialDeckA, reverbDeckA, creativeFxDeckA, context.transitionFx, context.crossfadeGain }");
    expect(service).toContain("new AudioProcessor[]{ context.pitchShift, toneDeckB, spatialDeckB, reverbDeckB, creativeFxDeckB, context.transitionFx, context.crossfadeGain }");
    expect(service).toContain("putInt(\"reverbType\", reverbType)");
  });

  it("usa un búfer circular sin división por muestra y suaviza el crossfade", () => {
    const dsp = read("android/app/src/main/java/app/onda/music/ReverbAudioProcessor.java");
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(dsp).toContain("private final int[] combWriteLeft = new int[LINES], combWriteRight = new int[LINES]");
    expect(dsp).toContain("LINES = 8, DIFFUSERS = 4");
    expect(dsp).toContain("WET_HIGHPASS_HZ");
    expect(dsp).toContain("private final int[][] delayLeft");
    expect(dsp).toContain("C.ENCODING_PCM_FLOAT");
    expect(dsp).toContain("MAX_WET = {0, .72f, .90f, .85f, .95f, .62f, .92f, .95f}");
    expect(dsp).toContain("Math.sqrt(selectedAmount)");
    expect(service).toContain("applyFadeGains(gainOut, gainIn, volume)");
    expect(service).toContain("context.crossfadeGain");
    expect(dsp).toContain("DIFFUSER_GAIN = .5f");
    expect(dsp).toContain("reverberantL *= .17f");
    expect(dsp).not.toContain("Math.floorMod");
    expect(dsp).toContain("combWriteRight[line] = posR + 1 == combRight[line].length ? 0 : posR + 1");
    expect(service).toContain("crossfading || mixing || mixArmed ? 20");
    expect(service).toContain("player.getPlayWhenReady() || recoveringSilentPlayback ? 100 : 1000");
    expect(service).toContain("MixCurves.peakNormalization(gainOut, gainIn)");
    expect(service).toContain("mixFadeStartPositionMs");
    expect(service).toContain("setBufferDurationsMsForStreaming(30_000, 120_000, 250, 3000)");
    expect(service).toContain("setBackBuffer(30_000, true)");
  });

  it("la tarjeta de ajustes controla preset e intensidad", () => {
    const ui = read("src/components/Equalizer.tsx");
    expect(ui).toContain("function ReverbCard()");
    expect(ui).toContain("aria-label=\"Tipo de reverb\"");
    expect(ui).toContain("ariaLabel=\"Intensidad del reverb\"");
  });
});
