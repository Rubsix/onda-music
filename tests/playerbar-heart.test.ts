import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián de regresión: el corazón de la barra inferior debe verse también en pantallas
 * de celular (<420 px). El port lo ocultó con "hidden min-[420px]:inline-flex".
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("corazón en la barra inferior", () => {
  it("el HeartBtn de PlayerBar no se oculta por breakpoint", () => {
    const bar = read("src/components/PlayerBar.tsx");
    expect(bar).toContain("<HeartBtn liked={likedOf(current)}");
    // La restricción que lo escondía en móvil no puede volver:
    const previamenteOculto = /hidden min-\[420px\]:inline-flex[\s\S]{0,120}<HeartBtn/;
    expect(previamenteOculto.test(bar)).toBe(false);
  });

  it("el panel grande sigue con su corazón", () => {
    expect(read("src/components/NowPlayingPanel.tsx")).toContain("<HeartBtn liked={likedOf(current)}");
  });
});
