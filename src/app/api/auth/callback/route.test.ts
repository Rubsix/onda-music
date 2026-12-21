// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { jar } = vi.hoisted(() => ({ jar: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
}));

import { GET } from "./route";

const fetchMock = vi.fn<typeof fetch>();
const visit = (query: string) => GET(new NextRequest(`https://onda.example/api/auth/callback?${query}`, { headers: { host: "onda.example" } }));
const cookie = (response: Response, name: string) => response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));

describe("GET /api/auth/callback", () => {
  beforeEach(() => {
    vi.stubEnv("APP_URL", "");
    vi.stubEnv("SPOTIFY_CLIENT_ID", "cliente");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockResolvedValue(Response.json({ access_token: "acceso-secreto", refresh_token: "renovar-secreto", expires_in: 3600 }));
    jar.clear();
    jar.set("sp_state", "estado").set("sp_cv", "verificador").set("sp_ru", "https://onda.example/api/auth/callback");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("cambia el código por la sesión y limpia los datos temporales", async () => {
    const response = await visit("code=codigo&state=estado");
    const sent = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
    expect(Object.fromEntries(sent)).toMatchObject({ code: "codigo", code_verifier: "verificador", client_id: "cliente" });
    expect(response.headers.get("location")).toBe("https://onda.example/");
    for (const name of ["sp_at", "sp_rt"]) expect(cookie(response, name)).toContain("HttpOnly");
    for (const name of ["sp_state", "sp_cv", "sp_ru"]) expect(cookie(response, name)).toMatch(/^\w+=;/);
  });

  it.each([
    ["el estado no coincide", "code=codigo&state=otro", () => undefined],
    ["falta el estado", "code=codigo", () => undefined],
    ["falta el código", "state=estado", () => undefined],
    ["no hay verificador guardado", "code=codigo&state=estado", () => jar.delete("sp_cv")],
    ["no hay estado guardado", "code=codigo&state=estado", () => jar.delete("sp_state")],
  ])("no pide la sesión si %s", async (_case, query, prepare) => {
    prepare();
    const response = await visit(query);
    expect(response.headers.get("location")).toBe("https://onda.example/?error=state");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cookie(response, "sp_at")).toBeUndefined();
  });

  it("si Spotify falla vuelve al inicio sin sesión ni datos privados en la dirección", async () => {
    for (const answer of [async () => Response.json({ error_description: "renovar-secreto" }, { status: 400 }), async () => { throw new Error("sin red"); }]) {
      fetchMock.mockImplementation(answer);
      const response = await visit("code=codigo&state=estado");
      expect(response.headers.get("location")).toBe("https://onda.example/?error=token");
      expect(cookie(response, "sp_at")).toBeUndefined();
    }
  });

  it("si la persona cancela en Spotify, devuelve el motivo escapado", async () => {
    expect((await visit("error=access_denied%26x%3D1")).headers.get("location")).toBe("https://onda.example/?error=access_denied%26x%3D1");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
