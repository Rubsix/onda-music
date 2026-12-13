import { cookies } from "next/headers";
import type { NextResponse } from "next/server";

export const SCOPES = [
  "user-read-private",
  "user-read-email",
  "user-read-recently-played",
  "user-top-read",
  "user-read-playback-position",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
  "user-library-read",
  "user-library-modify",
  "user-follow-read",
  "user-follow-modify",
].join(" ");

export const LONG = 60 * 60 * 24 * 30;

export function cookieOpts(maxAge: number) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    sameSite: (isProd ? "none" : "lax") as "none" | "lax",
    path: "/",
    secure: isProd,
    maxAge,
  };
}

/** Client ID: el que pegues en la web (permite cambiar al instante) o la variable SPOTIFY_CLIENT_ID de Vercel. */
export async function getClientId(): Promise<string | null> {
  const store = await cookies();
  const fromCookie = store.get("sp_client")?.value?.trim();
  if (fromCookie) return fromCookie;
  const env = process.env.SPOTIFY_CLIENT_ID?.trim();
  return env || null;
}

/** Origen público real (funciona detrás del proxy de Vercel). */
export function originFrom(headers: Headers, fallback?: string): string {
  const fixed = process.env.APP_URL?.trim();
  if (fixed) return fixed.replace(/\/+$/, "");
  const host = (headers.get("x-forwarded-host") ?? headers.get("host") ?? "")
    .split(",")[0]
    .trim();
  if (!host) return fallback ?? "http://127.0.0.1:3000";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  // Spotify exige HTTPS en cualquier dominio que no sea loopback
  const proto = local
    ? (headers.get("x-forwarded-proto") ?? "http").split(",")[0].trim()
    : "https";
  // Spotify ya no acepta "localhost" como redirect: usamos 127.0.0.1
  const safeHost = host.replace(/^localhost/, "127.0.0.1");
  return `${proto}://${safeHost}`;
}

/** Obtiene la Redirect URI configurada o genera la estándar /api/auth/callback. */
export async function getRedirectUri(
  headers: Headers,
  fallbackOrigin?: string,
): Promise<string> {
  const envUri = process.env.SPOTIFY_REDIRECT_URI?.trim();
  if (envUri) return envUri;
  const store = await cookies();
  const custom = store.get("sp_custom_ru")?.value?.trim();
  if (custom) return custom;
  return `${originFrom(headers, fallbackOrigin)}/api/auth/callback`;
}

export interface Renewed {
  at: string;
  rt?: string;
  exp: number;
}

/** Access token válido; lo renueva con el refresh token si caducó. */
export async function resolveAccessToken(): Promise<{
  token: string;
  renewed?: Renewed;
} | null> {
  const clientId = await getClientId();
  if (!clientId) return null;
  const store = await cookies();
  const at = store.get("sp_at")?.value;
  const rt = store.get("sp_rt")?.value;
  const exp = Number(store.get("sp_exp")?.value ?? 0);

  if (at && Date.now() < exp - 60_000) return { token: at };
  if (!rt) return null;

  try {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: rt,
      }),
      cache: "no-store",
    });
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!res.ok || !data.access_token) return null;
    return {
      token: data.access_token,
      renewed: {
        at: data.access_token,
        rt: data.refresh_token,
        exp: Date.now() + (data.expires_in ?? 3600) * 1000,
      },
    };
  } catch {
    return null;
  }
}

export function applyRenewed(res: NextResponse, renewed?: Renewed): NextResponse {
  if (!renewed) return res;
  res.cookies.set("sp_at", renewed.at, cookieOpts(3600));
  res.cookies.set("sp_exp", String(renewed.exp), cookieOpts(LONG));
  if (renewed.rt) res.cookies.set("sp_rt", renewed.rt, cookieOpts(LONG));
  return res;
}
