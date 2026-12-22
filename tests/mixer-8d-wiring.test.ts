import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del cableado 8D + Mezclador: protege el puente nativo, la vista y
 * la sincronización al arranque. Si alguien quita estos cables, el CI lo grita.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("puente nativo del efecto 8D y del Mezclador", () => {
  it("la interfaz TS expone setSpatial8D y startMix", () => {
    const lib = read("src/lib/native.ts");
    expect(lib).toContain("setSpatial8D(options: { enabled: boolean; depth: number; cycleSeconds: number; roominess?: number; realism?: boolean; mode?: number })");
    expect(lib).toContain("startMix(options: {");
    expect(lib).toContain("spatial8dEnabled?: boolean");
    expect(lib).toContain("mixing?: boolean");
  });

  it("el plugin Android registra ambos métodos", () => {
    const plugin = read("android/app/src/main/java/app/onda/music/OndaPlugin.java");
    expect(plugin).toContain('public void setSpatial8D(PluginCall call)');
    expect(plugin).toContain('public void startMix(PluginCall call)');
  });

  it("el servicio enchufa el procesador en el sink de cada baraja", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("new AudioProcessor[]{ context.pitchShift, toneDeckA, spatialDeckA, reverbDeckA, creativeFxDeckA, context.transitionFx, context.crossfadeGain }");
    expect(service).toContain("new AudioProcessor[]{ context.pitchShift, toneDeckB, spatialDeckB, reverbDeckB, creativeFxDeckB, context.transitionFx, context.crossfadeGain }");
    expect(service).toContain("setAudioProcessorChain(new TunedAudioProcessorChain(chain, context.pitchShift))");
    expect(service).toContain("spatialDeckA.update(spatial8dEnabled");
    expect(service).toContain("spatialDeckB.update(spatial8dEnabled");
    expect(service).toContain("private void mixTick()");
    expect(service).toContain("if (mixArmed || mixing) return;");
  });

  it("combina el paneo 8D y su habitación realista con el Reverb principal", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("spatial8dRealism = realismValue;");
    expect(service).toContain("spatialDeckA.update(spatial8dEnabled, spatial8dDepth, spatial8dCycle, spatial8dRoom, spatial8dRealism)");
    expect(service).toContain("spatialDeckB.update(spatial8dEnabled, spatial8dDepth, spatial8dCycle, spatial8dRoom, spatial8dRealism)");
    expect(service).not.toContain("reverbType == ReverbAudioProcessor.OFF && spatial8dRealism");
    expect(service).not.toContain("if (reverbType != ReverbAudioProcessor.OFF && spatial8dRealism)");
    const ui = read("src/components/Equalizer.tsx");
    expect(ui).toContain("reverb.setType(preset.id)");
    expect(ui).toContain("spatial.setRealism(!spatial.realism)");
    expect(ui).toContain("Puedes combinar esta cola con el paneo y la habitación realista de 8D");
    expect(ui).not.toContain("ambiencePaused");
    const plugin = read("android/app/src/main/java/app/onda/music/OndaPlugin.java");
    expect(plugin).toContain('call.getBoolean("realism", false)');
    const processor = read("android/app/src/main/java/app/onda/music/Spatial8dAudioProcessor.java");
    expect(processor).toContain("CF_DELAY_MS");
    expect(processor).toContain("RV_COMB_FEEDBACK");
    expect(processor).toContain("private float allpass(");
  });

  it("el estado 8D se reenvía al nativo al arrancar", () => {
    const hook = read("src/hooks/native-player.tsx");
    expect(hook).toContain("syncNativeSpatial8D()");
  });
});

describe("vista del Mezclador DJ", () => {
  it("existe y arma la llamada nativa con todos los parámetros", () => {
    const view = read("src/components/views/MixerView.tsx");
    expect(view).toContain("<TransitionEditor");
    const editor = read("src/components/TransitionEditor.tsx");
    expect(editor).toContain("Onda.startMix({");
    expect(editor).toContain("outPointMs:");
    expect(editor).toContain("durationMs:");
    expect(editor).toContain("speedB,");
    expect(editor).toContain("Escuchar transición");
  });

  it("está registrada en el enrutador y el menú", () => {
    const types = read("src/lib/types.ts");
    expect(types).toContain('{ type: "djmix" }');
    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain('view.type === "djmix"');
    const sidebar = read("src/components/Sidebar.tsx");
    expect(sidebar).toContain('onNavigate({ type: "djmix" })');
    const library = read("src/components/views/LibraryView.tsx");
    expect(library).toContain('navigate({ type: "djmix" })');
  });

  it("las curvas visuales replican a MixCurves.java", () => {
    const lib = read("src/lib/mixer.ts");
    expect(lib).toContain("if (kind === 1) return x * x;");
    expect(lib).toContain("return x * x * (3 - 2 * x);");
    expect(lib).toContain("if (kind === 3) return Math.sin(x * Math.PI / 2);");
    expect(lib).toContain("mixCurveDownValue");
    expect(lib).toContain("Math.cos(x * Math.PI / 2)");
  });
});

describe("UI del efecto 8D", () => {
  it("vive en el panel de audio con sus dos sliders", () => {
    const eq = read("src/components/Equalizer.tsx");
    expect(eq).toContain("Spatial8DCard");
    expect(eq).toContain('aria-label="Habitación realista"');
    expect(eq).toContain('ariaLabel="Intensidad del efecto 8D"');
    expect(eq).toContain('ariaLabel="Segundos por vuelta del efecto 8D"');
  });
  it("el ambiente queda disponible con Habitación realista aunque el giro esté apagado", () => {
    const eq = read("src/components/Equalizer.tsx");
    expect(eq).toContain("disabled={!spatial.enabled && !spatial.realism}");
  });

  it("el store persiste y reenvía al nativo", () => {
    const lib = read("src/lib/spatial-audio.ts");
    expect(lib).toContain('LS_KEY = "onda.8d"');
    expect(lib).toContain("Onda.setSpatial8D({");
  });
});

describe("mejoras del mezclador (1.0.44)", () => {
  it("defaults A = sonando / B = siguiente de la cola, con botón para restablecer", () => {
    const view = read("src/components/views/MixerView.tsx");
    expect(view).toContain("player.queue[player.queueIndex + 1]");
    expect(view).toContain("Usar actual y siguiente");
    expect(view).toContain("manualB.current = false");
  });

  it("vive en la barra de herramientas de audio (tonos + ecualizador)", () => {
    const np = read("src/components/NowPlayingPanel.tsx");
    expect(np).toContain('aria-label="Mezclador DJ"');
    expect(np).toContain('navigate({ type: "djmix" })');
    const bar = read("src/components/PlayerBar.tsx");
    expect(bar).toContain('aria-label="Mezclador DJ"');
  });

});


describe("retoques de 1.0.45", () => {
  it("el 8D gana ITD, lejanía y ambiente de habitación", () => {
    const processor = read("android/app/src/main/java/app/onda/music/Spatial8dAudioProcessor.java");
    expect(processor).toContain("ITD_MAX_MS = 0.45");
    expect(processor).toContain("roominess");
    expect(processor).toContain("COMB1_FEEDBACK");
    const lib = read("src/lib/spatial-audio.ts");
    expect(lib).toContain("setSpatial8DRoominess");
    const eq = read("src/components/Equalizer.tsx");
    expect(eq).toContain('ariaLabel="Ambiente de habitación del efecto 8D"');
  });
});
