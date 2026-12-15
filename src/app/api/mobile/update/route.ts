import { NextRequest, NextResponse } from "next/server";
import {
  getAndroidUpdateConfig,
  getAndroidUpdateManifestUrl,
  isValidAndroidVersionCode,
  parseAndroidUpdateManifest,
  parseUpdateChannel,
  type AndroidUpdateConfig,
  type UpdateChannel,
} from "@/lib/android-update-config";
import { getPrivateReleasesConfig, privateReleaseManifest } from "@/lib/private-releases";

export const dynamic = "force-dynamic";

/** Manifiesto automático (GitHub Releases), cacheado 5 minutos en el servidor. */
async function publishedManifest(channel: UpdateChannel): Promise<AndroidUpdateConfig | null> {
  const url = getAndroidUpdateManifestUrl(channel);
  if (!url) return null;
  try {
    const response = await fetch(url, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(8_000),
      headers: { accept: "application/json, application/octet-stream" },
    });
    if (!response.ok) return null;
    return parseAndroidUpdateManifest(JSON.parse(await response.text()));
  } catch {
    return null;
  }
}

/** Public ONDA Android update feed; the APK itself lives at its configured stable HTTPS URL. */
export async function GET(request: NextRequest) {
  const channel = parseUpdateChannel(request.nextUrl.searchParams.get("channel"));
  // Las variables manuales mandan en el canal estable; si no hay, la última Release.
  // Repo privado (token de solo lectura en el servidor): el APK se sirve por /api/mobile/apk.
  const privateReleases = getPrivateReleasesConfig();
  const config = (channel === "stable" ? getAndroidUpdateConfig() : null)
    ?? (privateReleases ? await privateReleaseManifest(privateReleases, channel, new URL("/api/mobile/apk", request.nextUrl.origin).toString()) : null)
    ?? await publishedManifest(channel);
  if (!config) {
    return NextResponse.json(
      { configured: false, available: false },
      { headers: { "cache-control": "no-store" } },
    );
  }

  const rawCurrentVersionCode = request.nextUrl.searchParams.get("currentVersionCode");
  const currentVersionCode = rawCurrentVersionCode && /^\d{1,10}$/.test(rawCurrentVersionCode)
    ? Number(rawCurrentVersionCode)
    : Number.NaN;
  if (!isValidAndroidVersionCode(currentVersionCode)) {
    return NextResponse.json({ error: "invalid_version" }, { status: 400, headers: { "cache-control": "no-store" } });
  }

  const available = config.versionCode > currentVersionCode;
  return NextResponse.json(
    {
      configured: true,
      available,
      channel,
      ...(available ? {
        versionCode: config.versionCode,
        versionName: config.versionName,
        sha256: config.sha256,
        apkUrl: config.apkUrl,
        notes: config.notes,
      } : {}),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
