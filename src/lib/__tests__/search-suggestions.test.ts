import { describe, expect, it } from "vitest";
import { getSearchQuerySuggestions } from "@/lib/search-suggestions";

describe("getSearchQuerySuggestions", () => {
  it("prioriza las búsquedas del historial que empiezan con el texto escrito", () => {
    expect(getSearchQuerySuggestions(["mais que nada", "maison", "maine", "otra canción"], "mai")).toEqual([
      "mais que nada",
      "maison",
      "maine",
    ]);
  });

  it("ignora la búsqueda exacta y reconoce acentos y mayúsculas", () => {
    expect(getSearchQuerySuggestions(["Beyoncé", "BEYONCÉ", "Beyoncé en vivo"], "beyoncé")).toEqual([
      "Beyoncé en vivo",
    ]);
  });

  it("ofrece coincidencias cercanas con un error de escritura", () => {
    expect(getSearchQuerySuggestions(["main theme", "maui", "metallica"], "maii")).toEqual([
      "main theme",
      "maui",
    ]);
  });

  it("no muestra sugerencias para consultas demasiado cortas o sin coincidencias", () => {
    expect(getSearchQuerySuggestions(["maine"], "m")).toEqual([]);
    expect(getSearchQuerySuggestions(["metallica"], "cumbia")).toEqual([]);
  });

  it("respeta el máximo de sugerencias solicitado", () => {
    expect(getSearchQuerySuggestions(["maine", "mais que nada", "maisak", "maison"], "mai", 2)).toEqual([
      "maine",
      "mais que nada",
    ]);
  });
});
