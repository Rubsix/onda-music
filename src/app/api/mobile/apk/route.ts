import { NextRequest, NextResponse } from "next/server";
import { parseUpdateChannel } from "@/lib/android-update-config";
import { getPrivateReleasesConfig, privateReleaseApkUrl } from "@/lib/private-releases";

export const dynamic = "force-dynamic";

/**
 * Descarga del APK cuando las Releases están en un repo privado: pide a GitHub
 * un enlace temporal firmado y redirige al teléfono. El token no sale del servidor;
 * el teléfono verifica el SHA-256 y la firma del APK antes de instalar.
 */
export async function GET(request: NextRequest) {
  const config = getPrivateReleasesConfig();
  const channel = parseUpdateChannel(request.nextUrl.searchParams.get("channel"));
  const raw = request.nextUrl.searchParams.get("versionCode") ?? "";
  const versionCode = /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
  if (!config || versionCode < 1) {
    return NextResponse.json({ error: "not_available" }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  const url = await privateReleaseApkUrl(config, channel, versionCode);
  if (!url) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  return NextResponse.redirect(url, { status: 302, headers: { "cache-control": "no-store" } });
}
