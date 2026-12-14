import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del aleatorio: la JS permuta la cola VISIBLE y el motor (ExoPlayer) solo
 * obedece ese orden. Si alguien vuelve a encender el aleatorio nativo encima de la
 * cola ya barajada, el reproductor salta a posiciones arbitrarias y la cola parece
 * reordenarse en cada canción — el bug del doble embarajado.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("aleatorio de un solo dueño (la cola JS)", () => {
  it("setShuffleMode jamás activa el shuffle de ExoPlayer", () => {
    const hook = read("src/hooks/native-player.tsx");
    expect(hook).not.toContain('action: "shuffle", value: mode === "shuffle" ? 1 : 0');
    expect(hook).not.toContain('value: previousMode === "shuffle" ? 1 : 0');
    expect(hook).toContain('void run(() => Onda.control({ action: "shuffle", value: 0 }));');
  });

  it("la cola JS sí se permuta al elegir aleatorio", () => {
    const hook = read("src/hooks/native-player.tsx");
    expect(hook).toContain('if (mode === "shuffle") { queue = trueShuffle(base, keep); index = 0; }');
    expect(hook).toContain('const keep = chosen ? startIndex : start ? undefined : index;');
  });

  it("un shuffle prendido desde la notificación se convierte una vez a aleatorio JS", () => {
    const hook = read("src/hooks/native-player.tsx");
    expect(hook).toContain("adoptedNativeShuffle.current = true;");
    expect(hook).toContain("adoptedNativeShuffle.current = false;");
    expect(hook).toContain('void setShuffleMode("shuffle");');
  });
});
