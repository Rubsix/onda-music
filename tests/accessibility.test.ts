import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src");
const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");
const screens = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
  .map((file) => ({ file: relative(ROOT, join(ROOT, file)).replaceAll("\\", "/"), code: readFileSync(join(ROOT, file), "utf8") }));

/** Ventanas a pantalla completa que no registran Atrás ellas mismas, y por qué. */
const WITHOUT_BACK: Record<string, string> = {
  "components/BootSplash.tsx": "pantalla de arranque: se va sola",
  "components/GuidedTour.tsx": "lo cierra MusicApp, que es quien lo abre",
  "components/KeyboardShortcuts.tsx": "solo se abre con un teclado",
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
function color(name: string): string {
  const value = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
  if (!value) throw new Error(`Falta --color-${name}`);
  return value;
}

describe("accesibilidad de la interfaz", () => {
  it("toda ventana a pantalla completa se cierra con Atrás", () => {
    const layers = screens.filter(({ code }) => code.includes("fixed inset-0"));
    expect(layers.length).toBeGreaterThan(20);
    const missing = layers
      .filter(({ code }) => !/\buse(AndroidBack|Dismiss)\(/.test(code))
      .map(({ file }) => file);
    expect(missing.sort()).toEqual(Object.keys(WITHOUT_BACK).sort());
  });

  it("los textos grises se leen sobre cualquier fondo de la paleta", () => {
    for (const text of ["sub", "dim"]) {
      for (const background of ["canvas", "panel", "elev", "hover", "card", "cardh"]) {
        expect(contrast(color(text), color(background)), `${text} sobre ${background}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("ningún color del tema se llama como un tamaño de letra", () => {
    // Con --color-base, «text-base» dejaba el texto negro sobre fondo negro.
    const colors = [...css.matchAll(/--color-([\w-]+):/g)].map((m) => m[1]);
    const sizes = ["xs", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl", "6xl", "7xl", "8xl", "9xl"];
    expect(colors.filter((name) => sizes.includes(name))).toEqual([]);
  });

  it("el foco del teclado se ve en todos los controles", () => {
    const rule = css.match(/:where\(([^)]*)\):focus-visible/)?.[1] ?? "";
    for (const control of ["a", "button", "input", "select", "textarea", "summary", "[tabindex]"]) {
      expect(rule.split(/,\s*/)).toContain(control);
    }
  });
});
