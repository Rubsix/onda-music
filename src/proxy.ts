import { NextRequest, NextResponse } from "next/server";
import { isAllowedMobileOrigin, MOBILE_HEADERS } from "@/lib/mobile-cors";

/** CORS acotado al shell Android; no usar '*' ni exponer cookies/credenciales. */
export function proxy(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = Boolean(origin && isAllowedMobileOrigin(origin, process.env.MOBILE_ORIGINS));
  if (req.method === "OPTIONS" && !allowed) return new NextResponse(null, { status: 403 });
  const response = req.method === "OPTIONS"
    ? new NextResponse(null, { status: 204 })
    : NextResponse.next();
  if (allowed && origin) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
    response.headers.set("Access-Control-Allow-Headers", MOBILE_HEADERS);
    response.headers.set("Access-Control-Max-Age", "600");
    response.headers.append("Vary", "Origin");
  }
  return response;
}
export const config = { matcher: "/api/:path*" };
