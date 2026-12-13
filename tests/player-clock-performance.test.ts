import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Anti-lag: el reloj de reproducción NO debe re-renderizar toda la app.
 * - El estado global positionMs se publica ~1 vez por segundo (throttle).
 * - La UI fluida (barra, letras, duelo a ciegas) usa usePlayerClock(),
 *   que solo re-renderiza al componente que lo llama.
 * - Las lecturas puntuales (Jam, atajos, DJ) usan getPositionMs().
 */

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("Reloj del reproductor sin re-renders globales", () => {
  it("el contexto expone getPositionMs y el hook usePlayerClock", () => {
    const context = read("src/hooks/player-context.ts");
    expect(context).toContain("getPositionMs(): number;");
    expect(context).toContain("export function usePlayerClock(");
  });

  it("web: el tick de 250 ms publica el estado global con throttle de ~1 s", () => {
    const player = read("src/hooks/player.tsx");
    expect(player).toContain("if (Math.abs(posMs - lastPublishedPosRef.current) >= 900)");
    expect(player).toContain("const getPositionMs = useCallback(() => positionSecRef.current * 1000, []);");
    // Los eventos puntuales (seek, cambio de pista) publican al instante.
    expect(player).toContain("const publishPositionMs = useCallback((ms: number) => {");
  });

  it("Android: los snapshots de 500 ms solo publican estado con novedades reales o ~1 s de reloj", () => {
    const native = read("src/hooks/native-player.tsx");
    expect(native).toContain("const changedBeyondClock = (Object.keys(patch) as (keyof NativePlayerState)[])");
    expect(native).toContain('.some((key) => key !== "positionMs" && !Object.is(snapshot[key], previous[key]));');
    expect(native).toContain("if (changedBeyondClock || Math.abs(snapshot.positionMs - lastPosPublishRef.current) >= 900)");
    // Posición exacta extrapolada para la UI fluida y el Jam.
    expect(native).toContain("frozen ? ms : ms + (Date.now() - at)");
  });

  it("la UI fluida usa el reloj local, no el estado global", () => {
    for (const file of [
      "src/components/PlayerBar.tsx",
      "src/components/NowPlayingPanel.tsx",
      "src/components/views/QueueView.tsx",
    ]) {
      expect(read(file), file).toContain("usePlayerClock()");
    }
    const home = read("src/components/HomeExperiences.tsx");
    const duel = read("src/components/BlindDuel.tsx");
    expect(home).toContain("usePlayerClock(1000)"); // tinte decorativo
    expect(duel).toContain("usePlayerClock()"); // recorte del duelo a ciegas
  });

  it("Jam y atajos leen la posición exacta al instante (getPositionMs)", () => {
    const jam = read("src/components/Jam.tsx");
    expect(jam).toContain("positionMs: Math.round(p.getPositionMs())");
    expect(jam).toContain("shouldHardSyncJamPosition(p.getPositionMs()");
    expect(jam).toContain("positionMs: Math.round(player.getPositionMs())");
    const shortcuts = read("src/components/KeyboardShortcuts.tsx");
    expect(shortcuts).toContain("p.getPositionMs() + 5_000");
  });
});
