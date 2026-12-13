import { describe, it, expect } from "vitest";
import { parseLrc } from "@/lib/lyrics-types";
describe("letras sincronizadas", () => {
  it("entiende fracciones de segundo y ordena líneas", () => {
    expect(parseLrc("[00:12.10]Segunda\n[00:01.2]Primera\n[ar:Artista]\n")).toEqual([{ startMs: 1200, words: "Primera" }, { startMs: 12100, words: "Segunda" }]);
  });
  it("expande varios timestamps y aplica offset global", () => {
    expect(parseLrc("[offset:-500]\n[00:01.000][00:05.500]Estribillo")).toEqual([{ startMs: 500, words: "Estribillo" }, { startMs: 5000, words: "Estribillo" }]);
  });
  it("ignora timestamps imposibles, etiquetas y líneas vacías", () => {
    expect(parseLrc("[00:90.0]Inválida\n[ti:Título]\n[00:10.00]\ntexto sin tiempos")).toEqual([]);
  });
  it("permite letras largas y evita posiciones negativas", () => {
    expect(parseLrc("[offset:-1000]\n[120:00.05]Larga\n[00:00]Inicio")).toEqual([{ startMs: 0, words: "Inicio" }, { startMs: 7199050, words: "Larga" }]);
  });
});
