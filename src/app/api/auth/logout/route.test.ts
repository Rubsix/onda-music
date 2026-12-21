import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

function request(method: string, headers: Record<string, string> = {}) {
  return new NextRequest("https://onda.example/api/auth/logout", { method, headers });
}

afterEach(() => vi.unstubAllEnvs());

describe("/api/auth/logout", () => {
  it("la app Android borra la sesión con atributos que el WebView acepta entre sitios", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await POST(request("POST", { origin: "https://onda.local", "x-onda-native": "1" }));

    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    for (const name of ["sp_dc", "sp_at", "sp_rt", "sp_user", "sp_guest"]) {
      const cookie = cookies.find((value) => value.startsWith(`${name}=`));
      expect(cookie, name).toMatch(/^[^=]+=;/);
      expect(cookie, name).toMatch(/Max-Age=0/i);
      expect(cookie, name).toMatch(/Path=\/(;|$)/i);
      expect(cookie, name).toMatch(/SameSite=none/i);
      expect(cookie, name).toMatch(/Secure/i);
    }
  });

  it("la web también puede cerrar sesión con POST", async () => {
    expect((await POST(request("POST", { origin: "https://onda.example" }))).status).toBe(200);
  });

  it.each([
    ["otro sitio", { origin: "https://evil.example" }],
    ["el origen de la app sin su marca", { origin: "https://onda.local" }],
    ["una petición sin origen", {}],
  ])("rechaza %s sin tocar la sesión", async (_name, headers) => {
    const response = await POST(request("POST", headers as Record<string, string>));
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it("GET borra la sesión y vuelve al inicio", async () => {
    const response = await GET(request("GET"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/");
    expect(response.headers.getSetCookie().some((value) => /^sp_dc=;.*Max-Age=0/i.test(value))).toBe(true);
  });
});
