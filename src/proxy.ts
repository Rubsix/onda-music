import { NextRequest, NextResponse } from "next/server";
import { applyCorsHeaders, preflightResponse } from "@/lib/cors";

/**
 * CORS centralizado para toda la API (Next.js 16: `proxy.ts` es el antiguo
 * `middleware.ts`).
 *
 * Hacerlo aquí —y no solo en cada ruta— garantiza que el preflight y los
 * encabezados CORS lleguen también a respuestas de error (403 por origen,
 * 429 por rate limit, 404, 405, 500) y a los redirect de OAuth. Sin esos
 * encabezados el WebView muestra «Failed to fetch» en vez del error real.
 *
 * Nunca se emite `Access-Control-Allow-Origin: *`: `cors.ts` solo hace eco de
 * orígenes allowlisted o del mismo origen de la web.
 */
export function proxy(request: NextRequest) {
  if (request.method === "OPTIONS") return preflightResponse(request);

  const response = NextResponse.next();
  return applyCorsHeaders(request, response);
}

export const config = {
  matcher: ["/api/:path*"],
};
