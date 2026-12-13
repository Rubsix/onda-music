import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del safe-area del shell: en el APK la altura del layout depende de
 * la clase `onda-shell` (mobile/styles.css resta los safe-area-insets del
 * 100dvh). El port de Master la perdió una vez y la barra inferior quedó
 * detrás de la barra de gestos de Android ("los botones se ven muy abajo").
 * Si una futura fusión reescribe MusicApp.tsx sin esa clase, este test falla.
 */

const app = readFileSync(join(__dirname, "..", "src", "components", "MusicApp.tsx"), "utf8");
const css = readFileSync(join(__dirname, "..", "mobile", "styles.css"), "utf8");

describe("safe-area del shell móvil", () => {
  it("todos los contenedores raíz de pantalla completa llevan onda-shell", () => {
    const roots = app.match(/className="[^"]*\bflex\b[^"]*\bh-dvh\b[^"]*\boverflow-hidden\b[^"]*"/g) ?? [];
    expect(roots.length).toBeGreaterThanOrEqual(3);
    for (const root of roots) {
      expect(root).toContain("onda-shell");
    }
  });

  it("styles.css gobierna la altura del shell con los insets", () => {
    expect(css).toContain("html[data-native] .onda-shell");
    expect(css).toContain("safe-area-inset-bottom");
    expect(css).toContain("safe-area-inset-top");
  });
});
