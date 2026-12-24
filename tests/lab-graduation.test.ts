import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRADUATED_LAB_CARDS, PLACED_LAB_CARDS } from "@/lib/lab/flags";

// La app oficial muestra en «Extras» lo que pasó del Laboratorio: un nombre mal escrito
// en la lista haría desaparecer una función sin ningún error.
describe("funciones del Laboratorio en la app oficial", () => {
  const view = readFileSync("src/components/views/LabView.tsx", "utf8");
  const cards = new Set([...view.matchAll(/\{ id: "([a-z-]+)", category:/g)].map((match) => match[1]));

  it("cada función que pasó existe como tarjeta (o vive en el Jam)", () => {
    for (const id of GRADUATED_LAB_CARDS) {
      if (id === "jam-duel") continue;
      expect(cards.has(id), id).toBe(true);
    }
  });

  it("las que tienen su propio sitio también pasaron", () => {
    for (const id of PLACED_LAB_CARDS) expect(GRADUATED_LAB_CARDS.has(id), id).toBe(true);
  });

  it("el visualizador y audífonos y carro siguen solo en ONDA Test", () => {
    expect(GRADUATED_LAB_CARDS.has("visualizer")).toBe(false);
    expect(GRADUATED_LAB_CARDS.has("devices")).toBe(false);
  });
});
