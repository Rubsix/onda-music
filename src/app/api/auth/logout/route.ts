import { NextRequest, NextResponse } from "next/server";
import { originFrom } from "@/lib/spotify-server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const res = NextResponse.redirect(`${originFrom(req.headers, req.nextUrl.origin)}/`);
  for (const name of [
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
  ]) {
    res.cookies.delete(name);
  }
  return res;
}
