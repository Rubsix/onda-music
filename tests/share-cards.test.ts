import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { vividColor } from "@/lib/share-card";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("tarjetas para compartir", () => {
  it("toma el color protagonista de la portada, no el promedio gris", () => {
    const pixels: number[] = [];
    for (let i = 0; i < 300; i++) pixels.push(30, 90, 230, 255); // azul vivo
    for (let i = 0; i < 300; i++) pixels.push(128, 128, 128, 255); // gris
    const [r, g, b] = vividColor(pixels);
    expect(b).toBeGreaterThan(r + 40);
    expect(b).toBeGreaterThan(g);
    // Lo bastante oscuro para leer texto blanco encima.
    expect(Math.max(r, g, b)).toBeLessThan(200);
  });

  it("ninguna imagen se descarga con <a download> fuera de share-image (el WebView de Android lo ignora)", () => {
    const bad = files(join(__dirname, "..", "src"))
      .filter((file) => !file.endsWith(join("lib", "share-image.ts")) && !file.endsWith(join("lib", "offline.ts")))
      .filter((file) => /\.download\s*=/.test(readFileSync(file, "utf8")));
    expect(bad).toEqual([]);
  });
});
