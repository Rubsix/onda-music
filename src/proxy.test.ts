import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "@/proxy";

const APP_ORIGIN = "https://spotv3.vercel.app";
const NATIVE_ORIGIN = "https://onda.local";

function apiRequest(
  method: string,
  headers: Record<string, string>,
  path = "/api/spotify/me",
) {
  return new NextRequest(`${APP_ORIGIN}${path}`, { method, headers });
}

describe("proxy global de CORS para /api/*", () => {
  it("está limitado a las rutas de la API", () => {
    expect(config.matcher).toContain("/api/:path*");
  });

  it("responde el preflight de la app nativa", () => {
    const response = proxy(
      apiRequest("OPTIONS", {
        origin: NATIVE_ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, x-onda-native, x-sp-mode, x-sp-user",
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
    expect(response.headers.get("access-control-allow-origin")).not.toBe("*");
    for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH"]) {
      expect(response.headers.get("access-control-allow-methods")).toContain(method);
    }
    expect(response.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("x-sp-user");
  });

  it("rechaza el preflight de un origen ajeno", () => {
    const response = proxy(
      apiRequest("OPTIONS", {
        origin: "https://attacker.example",
        "access-control-request-method": "POST",
        "x-onda-native": "1",
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("deja pasar la solicitud real añadiendo CORS a la respuesta", () => {
    const response = proxy(
      apiRequest("POST", { origin: NATIVE_ORIGIN, "x-onda-native": "1", "content-type": "application/json" }),
    );

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("no añade CORS a las respuestas de orígenes ajenos", () => {
    const response = proxy(apiRequest("POST", { origin: "https://attacker.example" }));

    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("mantiene el mismo comportamiento para la web same-origin", () => {
    const response = proxy(apiRequest("GET", { origin: APP_ORIGIN }));

    expect(response.headers.get("access-control-allow-origin")).toBe(APP_ORIGIN);
  });
});

describe("proxy: la app Android envía cookies (credentials: include)", () => {
  it("permite credenciales en el preflight y en la respuesta real; sin eso el WebView descarta todo", () => {
    const pre = proxy(new NextRequest("https://spotv3.vercel.app/api/spotify/me", {
      method: "OPTIONS",
      headers: { origin: "https://onda.local", "access-control-request-method": "GET", "access-control-request-headers": "x-onda-native, x-sp-mode, x-sp-dc" },
    }));
    expect(pre.headers.get("access-control-allow-credentials")).toBe("true");
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://onda.local");
    expect(pre.headers.get("access-control-allow-headers")).toContain("x-sp-dc");
    const real = proxy(new NextRequest("https://spotv3.vercel.app/api/spotify/me", { headers: { origin: "https://onda.local", "x-onda-native": "1" } }));
    expect(real.headers.get("access-control-allow-credentials")).toBe("true");
  });
});
