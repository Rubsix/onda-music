import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("temporizador de apagado", () => {
  it("ofrece un tiempo personalizado validado de 1 a 720 minutos", () => {
    const ui = read("src/components/ui.tsx");
    expect(ui).toContain("Tiempo personalizado (1–720 min)");
    expect(ui).toContain("max={720}");
    expect(ui).toContain("customMinutes > 720");
    expect(ui).toContain("p.setSleepTimer(customMinutes)");
  });

  it("la opción fin de canción se conserva en web y pausa al terminar, no inmediatamente", () => {
    const web = read("src/hooks/player.tsx");
    expect(web).toContain("if (!sleepAt || sleepAt === -1) return;");
    expect(web).toContain("if (S.current.sleepAt === -1)");
    expect(web).toContain("sleep: saved.sleepAt === -1 ? -1");
  });

  it("el modo fin de canción evita el crossfade y se procesa al terminar la pista", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("state.put(\"sleepAt\", sleepAt != 0 ? sleepAt : JSONObject.NULL)");
    expect(service).toContain("SLEEP_END_OF_TRACK && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO");
    expect(service).toContain("if (value == SLEEP_END_OF_TRACK) cancelCrossfade();");
    expect(service).toContain("if (sleepFading) return;");
    expect(service).toContain("if (player.isPlaying() && !sleepFading)");
    expect(service).toContain("generation != sleepFadeGeneration");
  });

  it("al vencer en web, completa el crossfade antes de pausar", () => {
    const web = read("src/hooks/player.tsx");
    const timer = web.slice(web.indexOf("/* Temporizador de apagado"), web.indexOf("const prefetch"));
    expect(timer).toContain("completeFadeNow();");
    expect(timer).toContain("userPauseRef.current = true;");
    expect(timer).toContain("setPaused(true);");
    expect(web).toContain("userPauseRef.current || s.sleepAt === -1");
    expect(web).toContain("S.current.sleepAt === -1");
    expect(web).toContain("!fadeArmedRef.current");
  });
});
