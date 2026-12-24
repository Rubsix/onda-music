// @vitest-environment node
import { describe, expect, it } from "vitest";
import { activeLyricLine, cleanLinesForTranslation, parseGoogleTranslation } from "@/lib/lab/translate";

describe("letras traducidas", () => {
  it("une los segmentos y los reparte por línea", () => {
    const data = [[["Hola, mundo\n", "Hello, world\n"], ["Te quiero", "I love you"]], null, "en"];
    expect(parseGoogleTranslation(data, 2)).toEqual({ lines: ["Hola, mundo", "Te quiero"], source: "en" });
    // Si el traductor junta líneas, cada traducción sigue en la línea de su original.
    const merged = [[["Te quiero, nena ", "I love you\nbaby\n"], ["Adiós", "Goodbye"]], null, "en"];
    expect(parseGoogleTranslation(merged, 3)?.lines).toEqual(["Te quiero, nena", "", "Adiós"]);
    expect(parseGoogleTranslation({}, 1)).toBeNull();
  });
  it("limita lo que se manda a traducir", () => {
    expect(cleanLinesForTranslation(["uno\ndos", 3])).toEqual(["uno dos", ""]);
    expect(cleanLinesForTranslation([])).toBeNull();
    expect(cleanLinesForTranslation(Array(151).fill("x"))).toBeNull();
    expect(cleanLinesForTranslation(Array(40).fill("x".repeat(200)))).toBeNull();
  });
  it("sabe qué línea suena", () => {
    const lines = [{ startMs: 1_000 }, { startMs: 5_000 }, { startMs: 9_000 }];
    expect(activeLyricLine(lines, 500)).toBe(-1);
    expect(activeLyricLine(lines, 6_000)).toBe(1);
    expect(activeLyricLine(lines, 20_000)).toBe(2);
  });
});

describe("ruta /api/lab/translate", () => {
  it("rechaza otros orígenes y letras vacías", async () => {
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/lab/translate/route");
    const make = (origin: string, body: unknown) => POST(new NextRequest("https://spotv3.vercel.app/api/lab/translate", {
      method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify(body),
    }));
    expect((await make("https://evil.example", { lines: ["hello"] })).status).toBe(403);
    expect((await make("https://spotv3.vercel.app", { lines: [] })).status).toBe(400);
  });
});
