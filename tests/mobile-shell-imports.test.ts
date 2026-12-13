import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Guardián del shell móvil: la app Android se compila con Vite y NO tiene el
 * runtime de Next.js. Cualquier import directo de next/* en los archivos del
 * shell (components/hooks/lib/mobile) rompe la app con pantalla en blanco
 * aunque el build termine bien. Usar los shims:
 *   next/dynamic  → @/lib/lazy-view
 *   next/script   → @/components/ExternalScript
 */

const FORBIDDEN = /from\s+["']next\/(dynamic|script|navigation|router|headers|image|compat)["']/;
const SHELL_DIRS = ["src/components", "src/hooks", "src/lib", "mobile"];

// Archivos que solo se renderizan en la web (rutas src/app), nunca en el shell.
const WEB_ONLY = new Set<string>([
]);

// Librerías servidor (solo las importan las rutas API): pueden usar next/*.
const SERVER_ONLY = new Set([
  "src/lib/spotify-server.ts",
  "src/lib/spotui-engine.ts",
  "src/lib/youtube-server.ts",
]);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = `${dir}/${entry}`;
    if (statSync(path).isDirectory()) {
      if (entry === "__tests__" || entry === "node_modules") continue;
      yield* walk(path);
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".test.ts") && !entry.endsWith(".test.tsx")) {
      yield path;
    }
  }
}

describe("shell móvil: imports prohibidos de next/*", () => {
  it("ningún archivo del APK importa next/dynamic, next/script ni otros módulos de Next", () => {
    const offenders: string[] = [];
    for (const dir of SHELL_DIRS) {
      for (const file of walk(dir)) {
        if (WEB_ONLY.has(file) || SERVER_ONLY.has(file)) continue;
        if (FORBIDDEN.test(readFileSync(file, "utf8"))) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
