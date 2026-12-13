import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regresión visual móvil: un `grid` con columnas solo responsive
 * (`md:grid-cols-2`, etc.) deja en móvil una columna implícita `auto`
 * que se infla con contenido nowrap (truncate) y saca las tarjetas de
 * la pantalla. Todo grid responsive debe declarar su base `grid-cols-*`
 * (p. ej. `grid grid-cols-1 gap-3 md:grid-cols-2`).
 */

function listTsx(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listTsx(path));
    else if (name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

describe("Grids responsivos con columna base en móvil", () => {
  it("ningún className usa grid + *:grid-cols sin grid-cols base", () => {
    const offenders: string[] = [];
    for (const file of [...listTsx(join(process.cwd(), "src/components")), ...listTsx(join(process.cwd(), "src/app"))]) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/className="([^"]*)"/g)) {
        const classes = match[1].split(/\s+/);
        if (!classes.includes("grid")) continue;
        const hasBase = classes.some((cls) => /^grid-cols-\S+$/.test(cls));
        const hasResponsive = classes.some((cls) => /^(sm|md|lg|xl|2xl):grid-cols-\S+$/.test(cls));
        if (hasResponsive && !hasBase) offenders.push(`${file}: ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("la vista previa del historial en Inicio no repite canciones", () => {
    const source = readFileSync(join(process.cwd(), "src/components/HomeExperiences.tsx"), "utf8");
    expect(source).toContain("seen.has(entry.track.key)");
    expect(source).not.toContain("const latest = history.slice(0, 5);");
  });
});
