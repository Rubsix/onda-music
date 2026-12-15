import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

/* En PC (mouse) ONDA se comporta como Spotify de escritorio; los gestos de dedo
   (deslizar, mantener pulsado, tocar la barra) son solo del teléfono. */
describe("gestos del teléfono no se activan con el mouse en PC", () => {
  it("deslizar la barra/portada para cambiar de canción ignora el mouse", () => {
    expect(read("src/hooks/useSwipeGestures.ts")).toContain('if (e.pointerType === "mouse") return;');
  });

  it("tocar la barra abre la canción solo en el teléfono", () => {
    expect(read("src/components/PlayerBar.tsx")).toContain('matchMedia?.("(min-width: 768px) and (pointer: fine)").matches) return;');
  });

  it("mantener pulsada una canción es solo táctil (en PC se usa el clic derecho)", () => {
    expect(read("src/components/ui.tsx")).toContain('if (!onLongPress || e.pointerType === "mouse") return;');
  });
});
