import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del control de tono/velocidad del usuario: vivía en
 * NowPlayingPanel y un port desde Master lo borró una vez. Si una fusión
 * futura vuelve a eliminar la UI o el puente nativo, este test falla.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("control de velocidad y tono (setPlaybackTuning)", () => {
  it("la UI del panel Now Playing vuelve a exponer velocidad y tono", () => {
    const panel = read("src/components/NowPlayingPanel.tsx");
    expect(panel).toContain("showPlaybackTuning");
    expect(panel).toContain("p.setPlaybackTuning(");
    expect(panel).toContain("aria-label=\"Modificación de audio\"");
    expect(panel).toContain("aria-label=\"Tono en semitonos\"");
  });

  it("PlayerApi declara pitch/velocidad y el setter", () => {
    const api = read("src/hooks/player-context.ts");
    expect(api).toContain("pitchSemitones");
    expect(api).toContain("playbackSpeed");
    expect(api).toContain("setPlaybackTuning");
  });

  it("el reproductor nativo aplica el ajuste real vía puente Onda", () => {
    const native = read("src/hooks/native-player.tsx");
    expect(native).toContain("setPlaybackTuning");
    expect(native).toContain("pitchSemitones");
  });

  it("la web conserva stubs para no romper la API compartida", () => {
    const web = read("src/hooks/player.tsx");
    expect(web).toContain("setPlaybackTuning");
  });

  it("el servicio nativo sigue aceptando el ajuste (ExoPlayer)", () => {
    const svc = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(svc).toContain("PlaybackParameters");
  });

  it("el tono usa Rubber Band y Sonic solo remuestrea", () => {
    const svc = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(svc).toContain("new TunedAudioProcessorChain(chain, context.pitchShift)");
    const chain = read("android/app/src/main/java/app/onda/music/TunedAudioProcessorChain.java");
    expect(chain).toContain("delegate.applyPlaybackParameters(new PlaybackParameters(speed, speed))");
    expect(svc).not.toContain("currentPlaybackParameters()");
    const gradle = read("android/app/build.gradle");
    expect(gradle).toContain('path = file("src/main/cpp/CMakeLists.txt")');
    const cmake = read("android/app/src/main/cpp/CMakeLists.txt");
    expect(cmake).toContain("rubberband/single/RubberBandSingle.cpp");
    const jni = read("android/app/src/main/cpp/ondapitch.cpp");
    expect(jni).toContain("OptionFormantPreserved");
  });
});
