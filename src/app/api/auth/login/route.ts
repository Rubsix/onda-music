import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin, isTrustedNativeRequest } from "@/lib/request-security";
import {
  fetchWebPlayerToken,
  spotuiGetMe,
  spotuiSearchUsers,
} from "@/lib/spotui-engine";
import {
  LONG,
  SCOPES,
  cookieOpts,
  getClientId,
  getRedirectUri,
  originFrom,
} from "@/lib/spotify-server";

export const dynamic = "force-dynamic";

/** GET: Flujo oficial de Spotify (OAuth PKCE) — idéntico a Spotube y la app oficial. */
export async function GET(req: NextRequest) {
  const origin = originFrom(req.headers, req.nextUrl.origin);
  const clientId = await getClientId();

  // Si no hay Client ID configurado, caemos al flujo de invitado (login sin cuenta)
  if (!clientId) {
    const res = NextResponse.redirect(`${origin}/`);
    res.cookies.set("sp_guest", "1", cookieOpts(LONG * 12));
    return res;
  }

  const redirectUri = await getRedirectUri(req.headers, req.nextUrl.origin);
  const state = randomBytes(16).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPES,
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
    show_dialog: "false",
  });

  const res = NextResponse.redirect(
    `https://accounts.spotify.com/authorize?${params.toString()}`,
  );
  res.cookies.set("sp_state", state, cookieOpts(600));
  res.cookies.set("sp_cv", verifier, cookieOpts(600));
  res.cookies.set("sp_ru", redirectUri, cookieOpts(600));
  return res;
}

/** POST: otros métodos de login (perfil público, sp_dc manual, invitado). */
export async function POST(req: NextRequest) {
  if (!hasSameOrigin(req)) {
    return NextResponse.json({ error: "Solicitud de otro origen rechazada." }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    identifier?: string;
    password?: string;
    selectUserId?: string;
    selectName?: string;
    selectAvatar?: string | null;
    guest?: boolean;
    spDc?: string;
  };

  // 1. Usuario seleccionó su perfil de Spotify confirmado (búsqueda pública)
  if (typeof body.selectUserId === "string" && body.selectUserId.trim()) {
    const userId = body.selectUserId.trim();
    const userName = body.selectName?.trim() || userId;
    const userAvatar = body.selectAvatar ?? null;
    const res = NextResponse.json({
      ok: true,
      session: {
        mode: "profile" as const,
        userId,
        userName,
        userAvatar,
      },
    });
    res.cookies.set("sp_user", userId, cookieOpts(LONG * 12));
    res.cookies.delete("sp_guest");
    return res;
  }

  // 2. Inicio de sesión directo (correo, usuario o nombre de Spotify) — solo perfil público
  if (typeof body.identifier === "string" && body.identifier.trim()) {
    const raw = body.identifier.trim();

    try {
      const anon = await fetchWebPlayerToken();
      const candidates = await spotuiSearchUsers(anon.accessToken, raw);

      const cleanInput = raw.replace(/^@/, "").toLowerCase();
      const isDirectUrl = /open\.spotify\.com\/.*user\/|spotify:user:/i.test(raw);
      const exactIdMatch = candidates.find((c) => c.id.toLowerCase() === cleanInput);

      // Si pegó el link de su perfil, su ID exacto o solo hay 1 coincidencia → entra directo
      if ((isDirectUrl || exactIdMatch || candidates.length === 1) && candidates[0]) {
        const picked = exactIdMatch ?? candidates[0];
        const res = NextResponse.json({
          ok: true,
          session: {
            mode: "profile" as const,
            userId: picked.id,
            userName: picked.displayName,
            userAvatar: picked.avatar,
          },
        });
        res.cookies.set("sp_user", picked.id, cookieOpts(LONG * 12));
        res.cookies.delete("sp_guest");
        return res;
      }

      // Si hay varios perfiles con ese nombre/correo, los devolvemos para elegir en 1 clic
      if (candidates.length > 1) {
        return NextResponse.json({
          ok: true,
          chooseProfile: true,
          candidates,
        });
      }

      // Si no hay perfil público con ese identificador, entra directo con su nombre
      const fallbackName = raw.includes("@") ? raw.split("@")[0] : raw;
      const res = NextResponse.json({
        ok: true,
        session: {
          mode: "guest" as const,
          userName: fallbackName,
        },
      });
      res.cookies.set("sp_guest", "1", cookieOpts(LONG * 12));
      return res;
    } catch {
      const fallbackName = raw.includes("@") ? raw.split("@")[0] : raw;
      const res = NextResponse.json({
        ok: true,
        session: {
          mode: "guest" as const,
          userName: fallbackName,
        },
      });
      res.cookies.set("sp_guest", "1", cookieOpts(LONG * 12));
      return res;
    }
  }

  // 3. Modo sin cuenta / invitado instantáneo
  if (body.guest) {
    const res = NextResponse.json({
      ok: true,
      session: {
        mode: "guest" as const,
        userName: "Invitado",
      },
    });
    res.cookies.set("sp_guest", "1", cookieOpts(LONG * 12));
    return res;
  }

  // 4. Conexión completa con la clave de sesión de Spotify (sp_dc) — método de Spotui
  if (typeof body.spDc === "string" && body.spDc.trim()) {
    // Acepta: "AQB...", "sp_dc=AQB...", la cookie completa "a=1; sp_dc=AQB; ..." o JSON de una extensión
    let raw = body.spDc.trim();
    if (raw.startsWith("[") || raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const dcItem = arr.find((c) => c?.name === "sp_dc" && typeof c?.value === "string");
        if (dcItem) raw = String(dcItem.value).trim();
      } catch {
        /* se intenta el parseo normal */
      }
    }
    const dcMatch = raw.match(/(?:^|[;,\s"{])sp_dc\s*=\s*"?([^;"\s,}]+)/i);
    const extracted = dcMatch?.[1]?.trim() ?? (raw.includes(";") ? "" : raw.trim());
    const cleanDc = extracted.replace(/^"|"$/g, "");

    if (!cleanDc || cleanDc.length < 20) {
      return NextResponse.json(
        { error: "La clave de sesión parece incompleta. Copia todo el valor de sp_dc (empieza por AQB...)." },
        { status: 400 },
      );
    }

    try {
      const tok = await fetchWebPlayerToken(cleanDc);
      const user = await spotuiGetMe({ token: tok.accessToken, mode: "sp_dc", spDc: cleanDc });
      const res = NextResponse.json({
        ok: true,
        session: {
          mode: "sp_dc" as const,
          ...(isTrustedNativeRequest(req) ? { spDc: cleanDc } : {}),
          userId: user.id,
          userName: user.display_name ?? "Mi Spotify",
          userAvatar: user.images?.[0]?.url ?? null,
        },
      });
      res.cookies.set("sp_dc", cleanDc, cookieOpts(LONG * 12));
      res.cookies.delete("sp_user");
      res.cookies.delete("sp_guest");
      return res;
    } catch {
      return NextResponse.json(
        {
          error:
            "Esa clave de sesión no es válida o ya expiró. Inicia sesión de nuevo en Spotify y cópiala otra vez.",
        },
        { status: 401 },
      );
    }
  }

  return NextResponse.json({ error: "Introduce tu correo o usuario de Spotify." }, { status: 400 });
}
