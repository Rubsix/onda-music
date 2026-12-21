import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * La utilidad `tap` agranda la zona táctil con un ::after absoluto. Sin `relative`
 * (o `absolute`/`fixed`) en el mismo botón, esa zona cubre el contenedor posicionado
 * más cercano: en la hoja de velocidad, «Más rápida» tapaba la hoja entera y cualquier
 * toque subía la velocidad.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

describe("zona táctil de `tap`", () => {
  it("todo botón con `tap` está posicionado", () => {
    const bad: string[] = [];
    for (const file of files(join(__dirname, "..", "src"))) {
      const code = readFileSync(file, "utf8");
      for (const match of code.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
        const cls = match[1] ?? match[2] ?? "";
        if (/(^|\s)tap(\s|$)/.test(cls) && !/(^|\s)(relative|absolute|fixed|sticky)(\s|$)/.test(cls)) bad.push(`${file}: ${cls}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
