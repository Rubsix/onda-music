import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/request-security";
import { cookieOpts, originFrom } from "@/lib/spotify-server";

export const dynamic = "force-dynamic";

const SESSION_COOKIES = [
  "sp_dc",
  "sp_key",
  "sp_direct_token",
  "sp_user",
  "sp_guest",
  "sp_at",
  "sp_rt",
  "sp_exp",
  "sp_state",
  "sp_cv",
  "sp_ru",
];

/**
 * Se borran con los mismos atributos con que se crearon: la app Android llama desde otro sitio y
 * el WebView descarta un Set-Cookie sin `SameSite=None; Secure`, así que la sesión seguiría viva.
 */
function clearSession(res: NextResponse): NextResponse {
  for (const name of SESSION_COOKIES) res.cookies.set(name, "", cookieOpts(0));
  return res;
}

/** GET: la web navega aquí y vuelve al inicio. */
export async function GET(req: NextRequest) {
  return clearSession(NextResponse.redirect(`${originFrom(req.headers, req.nextUrl.origin)}/`));
}

/** POST: la app Android cierra sesión sin salir de su interfaz. */
export async function POST(req: NextRequest) {
  if (!hasSameOrigin(req)) {
    return NextResponse.json({ error: "Solicitud de otro origen rechazada." }, { status: 403 });
  }
  return clearSession(NextResponse.json({ ok: true }));
}
