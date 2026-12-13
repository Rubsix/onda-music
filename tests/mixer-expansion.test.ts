import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { crossfadeGains } from "../src/lib/crossfade";

/** Guardián de la gran expansión de mezclas: barrido DJ, curva de crossfade y filtros. */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("barrido DJ del mezclador (pasa-altos pareado al pasa-bajos)", () => {
  it("el filtro nativo soporta pasa-altos con bypass intacto", () => {
    const filter = read("android/app/src/main/java/app/onda/music/MixFilterAudioProcessor.java");
    expect(filter).toContain("public void setHpBlend(float value)");
    expect(filter).toContain("static final int HP_HZ");
    expect(filter).toContain("mix <= 0.0001f && hpm <= 0.0001f");
  });

});

describe("curva seleccionable del crossfade automático", () => {
  it("el servicio obedece la curva guardada (3 = potencia constante por defecto)", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain('case "crossfadeCurve": crossfadeCurve = MixCurves.kind((int) value, 3); break;');
    expect(service).toContain("MixCurves.evalDown(crossfadeCurve, ratio)");
    expect(service).toContain("MixCurves.eval(crossfadeCurve, ratio)");
  });

  it("la barra expone Lineal / En S / Potencia en el popover", () => {
    const bar = read("src/components/PlayerBar.tsx");
    expect(bar).toContain("Curva del fundido");
    expect(bar).toContain("onda.crossfade.curve");
    expect(bar).toContain('action: "crossfadeCurve"');
  });

  it("el motor web también respeta la curva y normaliza los picos", () => {
    const player = read("src/hooks/player.tsx");
    const curves = read("src/lib/crossfade.ts");
    expect(player).toContain('const CROSSFADE_CURVE_KEY = "onda.crossfade.curve"');
    expect(player).toContain("crossfadeGains(curveKind, ratio)");
    expect(curves).toContain("Math.sin((x * Math.PI) / 2)");
    expect(curves).toContain("Math.cos((x * Math.PI) / 2)");
    expect(curves).toContain("Math.max(1, sum)");
  });

  it("mantiene la suma de ganancias en unity para las tres curvas", () => {
    for (const kind of [0, 2, 3]) {
      for (let step = 0; step <= 100; step += 1) {
        const { outgoing, incoming } = crossfadeGains(kind, step / 100);
        expect(outgoing).toBeGreaterThanOrEqual(0);
        expect(incoming).toBeGreaterThanOrEqual(0);
        expect(outgoing + incoming).toBeLessThanOrEqual(1 + 1e-12);
      }
    }
    expect(crossfadeGains(3, 0.5).outgoing).toBeCloseTo(0.5, 10);
    expect(crossfadeGains(3, 0.5).incoming).toBeCloseTo(0.5, 10);
  });

  it("el crossfade también se puede activar desde la pantalla de reproducción (móvil)", () => {
    const panel = read("src/components/NowPlayingPanel.tsx");
    expect(panel).toContain('aria-label="Crossfade entre canciones"');
    expect(panel).toContain("Panel de crossfade");
    expect(panel).toContain("p.setCrossfade(Number(e.target.value))");
    expect(panel).toContain("onda.crossfade.curve");
  });
});
