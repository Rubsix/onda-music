import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import {
  LONG,
  cookieOpts,
  getClientId,
  getRedirectUri,
  originFrom,
} from "@/lib/spotify-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const origin = originFrom(req.headers, req.nextUrl.origin);
  const url = req.nextUrl;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  if (error) {
    return NextResponse.redirect(`${origin}/?error=${encodeURIComponent(error)}`);
  }

  const store = await cookies();
  const savedState = store.get("sp_state")?.value;
  const verifier = store.get("sp_cv")?.value;
  const redirectUri =
    store.get("sp_ru")?.value ?? (await getRedirectUri(req.headers, req.nextUrl.origin));
  const clientId = await getClientId();
  if (!code || !state || state !== savedState || !verifier || !clientId) {
    return NextResponse.redirect(`${origin}/?error=state`);
  }

  let data: { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string };
  try {
    const r = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
      cache: "no-store",
    });
    data = await r.json();
    if (!r.ok || !data.access_token) {
      return NextResponse.redirect(`${origin}/?error=token`);
    }
  } catch {
    return NextResponse.redirect(`${origin}/?error=token`);
  }

  const res = NextResponse.redirect(`${origin}/`);
  const expiresIn = data.expires_in ?? 3600;
  res.cookies.set("sp_at", data.access_token, cookieOpts(expiresIn));
  res.cookies.set("sp_exp", String(Date.now() + expiresIn * 1000), cookieOpts(LONG));
  if (data.refresh_token) res.cookies.set("sp_rt", data.refresh_token, cookieOpts(LONG));
  res.cookies.delete("sp_state");
  res.cookies.delete("sp_cv");
  res.cookies.delete("sp_ru");
  return res;
}
