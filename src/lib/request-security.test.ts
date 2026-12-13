import { describe, expect, it } from "vitest";
import { hasSameOrigin } from "@/lib/request-security";

function request(origin?: string, appOrigin = "https://onda.example") {
  const headers = new Headers();
  if (origin !== undefined) headers.set("origin", origin);
  return { headers, nextUrl: { origin: appOrigin } };
}

describe("validación de origen", () => {
  it("acepta solicitudes del mismo origen", () => {
    expect(hasSameOrigin(request("https://onda.example"))).toBe(true);
  });

  it("rechaza solicitudes de otro origen", () => {
    expect(hasSameOrigin(request("https://attacker.example"))).toBe(false);
  });

  it("acepta el shell Android solo con la marca nativa y su origen empaquetado", () => {
    const headers = new Headers({ origin: "https://onda.local", "x-onda-native": "1" });
    expect(hasSameOrigin({ headers, nextUrl: { origin: "https://onda.example" } })).toBe(true);
  });

  it("rechaza un origen del shell sin la marca nativa", () => {
    const headers = new Headers({ origin: "https://onda.local" });
    expect(hasSameOrigin({ headers, nextUrl: { origin: "https://onda.example" } })).toBe(false);
  });

  it("rechaza Origin ausente o mal formado en operaciones mutables", () => {
    expect(hasSameOrigin(request())).toBe(false);
    expect(hasSameOrigin(request("not an origin"))).toBe(false);
  });

  it("compara el origen completo, incluyendo el puerto", () => {
    expect(hasSameOrigin(request("https://onda.example:444"))).toBe(false);
  });
});
