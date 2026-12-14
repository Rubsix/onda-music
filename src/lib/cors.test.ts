import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALLOWED_METHODS,
  allowOriginFor,
  allowedNativeOrigins,
  allowedRequestHeaders,
  applyCorsHeaders,
  corsHeaders,
  handleOptions,
  isAllowedNativeOrigin,
  isNativeRequest,
  isPreflight,
  NATIVE_HEADER,
  normalizeOrigin,
  preflightResponse,
  withCors,
} from "@/lib/cors";

const APP_ORIGIN = "https://spotv3.vercel.app";
const NATIVE_ORIGIN = "https://onda.local";
const FOREIGN_ORIGIN = "https://attacker.example";

interface RequestOptions {
  method?: string;
  origin?: string | null;
  headers?: Record<string, string>;
  appOrigin?: string;
}

function request({
  method = "GET",
  origin = APP_ORIGIN,
  headers = {},
  appOrigin = APP_ORIGIN,
}: RequestOptions = {}) {
  const h = new Headers(headers);
  if (origin !== null) h.set("origin", origin);
  return { method, headers: h, nextUrl: { origin: appOrigin } };
}

function preflight(origin = NATIVE_ORIGIN) {
  return request({
    method: "OPTIONS",
    origin,
    headers: {
      "access-control-request-method": "POST",
      "access-control-request-headers":
        "content-type, x-onda-native, x-sp-mode, x-sp-user, x-sp-name, x-sp-avatar",
    },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("lista de orígenes nativos", () => {
  it("contiene https://onda.local y se puede ampliar solo de forma explícita", () => {
    expect(allowedNativeOrigins()).toContain(NATIVE_ORIGIN);
    expect(isAllowedNativeOrigin(NATIVE_ORIGIN)).toBe(true);
    expect(isAllowedNativeOrigin(FOREIGN_ORIGIN)).toBe(false);
    expect(isAllowedNativeOrigin("https://onda.local.evil.example")).toBe(false);
    expect(isAllowedNativeOrigin("http://onda.local")).toBe(false);
    expect(isAllowedNativeOrigin(null)).toBe(false);
  });

  it("acepta orígenes extra únicamente si están en ONDA_NATIVE_ORIGINS", () => {
    const extra = "https://onda-staging.local";
    expect(isAllowedNativeOrigin(extra)).toBe(false);
    vi.stubEnv("ONDA_NATIVE_ORIGINS", `${extra}, https://otro-nativo.local`);
    expect(isAllowedNativeOrigin(extra)).toBe(true);
    expect(isAllowedNativeOrigin("https://otro-nativo.local")).toBe(true);
    expect(isAllowedNativeOrigin(FOREIGN_ORIGIN)).toBe(false);
  });

  it("normaliza orígenes y descarta valores inseguros", () => {
    expect(normalizeOrigin("https://ONDA.local/")).toBe(NATIVE_ORIGIN);
    expect(normalizeOrigin(" https://onda.local ")).toBe(NATIVE_ORIGIN);
    expect(normalizeOrigin("https://user:pass@onda.local")).toBeNull();
    expect(normalizeOrigin("null")).toBeNull();
    expect(normalizeOrigin("not an origin")).toBeNull();
    expect(normalizeOrigin(`${NATIVE_ORIGIN} ${FOREIGN_ORIGIN}`)).toBeNull();
    expect(normalizeOrigin(undefined)).toBeNull();
  });
});

describe("marca de solicitud nativa", () => {
  it("solo es nativa con X-Onda-Native: 1 y un origen permitido", () => {
    expect(
      isNativeRequest(request({ origin: NATIVE_ORIGIN, headers: { [NATIVE_HEADER]: "1" } })),
    ).toBe(true);
    // Falta la marca
    expect(isNativeRequest(request({ origin: NATIVE_ORIGIN }))).toBe(false);
    // Marca con otro valor
    expect(
      isNativeRequest(request({ origin: NATIVE_ORIGIN, headers: { [NATIVE_HEADER]: "true" } })),
    ).toBe(false);
    // Marca desde un origen ajeno
    expect(
      isNativeRequest(request({ origin: FOREIGN_ORIGIN, headers: { [NATIVE_HEADER]: "1" } })),
    ).toBe(false);
    // Sin origen
    expect(isNativeRequest(request({ origin: null, headers: { [NATIVE_HEADER]: "1" } }))).toBe(false);
  });

  it("reconoce un origen extra de la lista cuando lleva la marca", () => {
    vi.stubEnv("ONDA_NATIVE_ORIGINS", "https://onda-beta.local");
    expect(
      isNativeRequest(
        request({ origin: "https://onda-beta.local", headers: { [NATIVE_HEADER]: "1" } }),
      ),
    ).toBe(true);
  });
});

describe("preflight OPTIONS", () => {
  it("responde correctamente al preflight de https://onda.local", () => {
    const response = preflightResponse(preflight());

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
    expect(response.headers.get("access-control-allow-origin")).not.toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    for (const method of ALLOWED_METHODS) {
      expect(response.headers.get("access-control-allow-methods")).toContain(method);
    }
    const allowedHeaders = response.headers.get("access-control-allow-headers")?.toLowerCase() ?? "";
    expect(allowedHeaders).toContain("x-onda-native");
    expect(allowedHeaders).toContain("content-type");
    for (const header of ["x-sp-mode", "x-sp-user", "x-sp-name", "x-sp-avatar"]) {
      expect(allowedHeaders).toContain(header);
    }
    expect(response.headers.get("vary")).toContain("Origin");
  });

  it("admite todos los métodos de la API y hace eco de encabezados X-Sp-*", () => {
    for (const method of ALLOWED_METHODS) {
      const response = preflightResponse(
        request({
          method: "OPTIONS",
          origin: NATIVE_ORIGIN,
          headers: { "access-control-request-method": method },
        }),
      );
      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-methods")).toContain(method);
    }

    const response = preflightResponse(
      request({
        method: "OPTIONS",
        origin: NATIVE_ORIGIN,
        headers: {
          "access-control-request-method": "PATCH",
          "access-control-request-headers": "x-sp-custom-session, x-onda-native",
        },
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toContain("x-sp-custom-session");
  });

  it("no usa comodines en ningún encabezado CORS", () => {
    const headers = corsHeaders(preflight());
    for (const value of Object.values(headers)) expect(value).not.toBe("*");
    expect(headers["Access-Control-Allow-Origin"]).toBe(NATIVE_ORIGIN);
    expect(allowedRequestHeaders(preflight())).not.toContain("*");
  });

  it("rechaza el preflight de un origen ajeno (aunque lleve la marca)", () => {
    const response = preflightResponse(
      request({
        method: "OPTIONS",
        origin: FOREIGN_ORIGIN,
        headers: {
          "access-control-request-method": "POST",
          [NATIVE_HEADER]: "1",
        },
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("access-control-allow-methods")).toBeNull();
  });

  it("rechaza métodos que la API no usa", () => {
    const response = preflightResponse(
      request({
        method: "OPTIONS",
        origin: NATIVE_ORIGIN,
        headers: { "access-control-request-method": "TRACE" },
      }),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("detecta preflights y los route handlers exponen OPTIONS", () => {
    expect(isPreflight(preflight())).toBe(true);
    expect(isPreflight(request({ method: "POST", origin: NATIVE_ORIGIN }))).toBe(false);
    expect(handleOptions(preflight()).status).toBe(204);
  });
});

describe("encabezados CORS en respuestas reales", () => {
  it("los añade a una respuesta real de la app nativa", () => {
    const response = applyCorsHeaders(
      request({ method: "POST", origin: NATIVE_ORIGIN, headers: { [NATIVE_HEADER]: "1" } }),
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("vary")).toContain("Origin");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
  });

  it("también los añade a respuestas de error para evitar «Failed to fetch»", () => {
    const response = applyCorsHeaders(
      request({ origin: NATIVE_ORIGIN, headers: { [NATIVE_HEADER]: "1" } }),
      new Response("{}", { status: 403 }),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
  });

  it("no añade nada a respuestas desde orígenes ajenos", () => {
    const response = applyCorsHeaders(
      request({ origin: FOREIGN_ORIGIN, headers: { [NATIVE_HEADER]: "1" } }),
      new Response("{}", { status: 200 }),
    );
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(corsHeaders(request({ origin: FOREIGN_ORIGIN }))).toEqual({});
    expect(allowOriginFor(request({ origin: FOREIGN_ORIGIN }))).toBeNull();
  });

  it("sirve al web same-origin sin abrir CORS a terceros", () => {
    expect(allowOriginFor(request({ origin: APP_ORIGIN }))).toBe(APP_ORIGIN);
    expect(corsHeaders(request({ origin: APP_ORIGIN }))["Access-Control-Allow-Origin"]).toBe(APP_ORIGIN);
    expect(corsHeaders(request({ origin: `${APP_ORIGIN}:444` }))["Access-Control-Allow-Origin"]).toBeUndefined();
  });

  it("conserva los encabezados propios de la respuesta y no duplica Vary", () => {
    const response = applyCorsHeaders(
      request({ origin: NATIVE_ORIGIN }),
      new Response("ok", { status: 200, headers: { "cache-control": "no-store", vary: "Accept-Encoding" } }),
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const vary = response.headers.get("vary")?.split(",").map((v) => v.trim()) ?? [];
    expect(new Set(vary).size).toBe(vary.length);
    expect(vary).toContain("Origin");
    expect(vary).toContain("Accept-Encoding");
  });

  it("withCors envuelve un handler sin cambiar su respuesta", async () => {
    const handler = withCors(async () => new Response("ok", { status: 201 }));
    const response = await handler(request({ origin: NATIVE_ORIGIN }));
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("access-control-allow-origin")).toBe(NATIVE_ORIGIN);
  });
});
