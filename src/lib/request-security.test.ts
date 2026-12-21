import { describe, expect, it, vi } from "vitest";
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

  it("usa la misma lista de orígenes de la app que CORS", () => {
    const native = (origin: string) => new Headers({ origin, "x-onda-native": "1" });
    const accepted = (origin: string) => hasSameOrigin({ headers: native(origin), nextUrl: { origin: "https://onda.example" } });
    expect(accepted("http://localhost")).toBe(false);
    vi.stubEnv("ONDA_NATIVE_ORIGINS", "capacitor://localhost");
    expect(accepted("capacitor://localhost")).toBe(true);
    vi.unstubAllEnvs();
  });

  it("rechaza Origin ausente o mal formado en operaciones mutables", () => {
    expect(hasSameOrigin(request())).toBe(false);
    expect(hasSameOrigin(request("not an origin"))).toBe(false);
  });

  it("compara el origen completo, incluyendo el puerto", () => {
    expect(hasSameOrigin(request("https://onda.example:444"))).toBe(false);
  });
});
