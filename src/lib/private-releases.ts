import { parseAndroidUpdateManifest, type AndroidUpdateConfig, type UpdateChannel } from "@/lib/android-update-config";

/**
 * Actualizaciones desde un repositorio PRIVADO de GitHub.
 *
 * Las Releases de un repo privado no se descargan sin sesión, así que el
 * teléfono no puede leerlas directamente. El servidor usa un token de solo
 * lectura (variables de Vercel ONDA_ANDROID_RELEASES_REPO = «dueño/repo» y
 * ONDA_ANDROID_RELEASES_TOKEN) para leer el manifiesto y, al descargar, pide
 * a GitHub un enlace temporal firmado del APK y redirige al teléfono a él.
 * El token nunca sale del servidor; el APK se verifica (SHA-256 y firma) en el teléfono.
 */

export interface PrivateReleasesConfig {
  repo: string;
  token: string;
}

interface ReleaseAsset { id: number; name: string }
interface Release { tag_name: string; assets: ReleaseAsset[] }

const API = "https://api.github.com";

export function getPrivateReleasesConfig(env: Record<string, string | undefined> = process.env): PrivateReleasesConfig | null {
  const repo = env.ONDA_ANDROID_RELEASES_REPO?.trim() ?? "";
  const token = env.ONDA_ANDROID_RELEASES_TOKEN?.trim() ?? "";
  if (!/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo) || token.length < 20) return null;
  return { repo, token };
}

function headers(config: PrivateReleasesConfig, accept = "application/vnd.github+json"): HeadersInit {
  return {
    accept,
    authorization: `Bearer ${config.token}`,
    "x-github-api-version": "2022-11-28",
    "user-agent": "ONDA-update-feed",
  };
}

async function getRelease(config: PrivateReleasesConfig, path: string, fetcher: typeof fetch): Promise<Release | null> {
  const response = await fetcher(`${API}/repos/${config.repo}/releases/${path}`, {
    headers: headers(config),
    signal: AbortSignal.timeout(8_000),
    next: { revalidate: 300 },
  } as RequestInit);
  if (!response.ok) return null;
  const data = await response.json() as Partial<Release>;
  if (typeof data.tag_name !== "string" || !Array.isArray(data.assets)) return null;
  return { tag_name: data.tag_name, assets: data.assets.filter((asset) => Number.isSafeInteger(asset?.id) && typeof asset?.name === "string") };
}

/** Enlace temporal (firmado por GitHub, sin credenciales) para descargar un archivo de la Release. */
async function signedAssetUrl(config: PrivateReleasesConfig, assetId: number, fetcher: typeof fetch): Promise<string | null> {
  const response = await fetcher(`${API}/repos/${config.repo}/releases/assets/${assetId}`, {
    headers: headers(config, "application/octet-stream"),
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || !location) return null;
  try {
    const url = new URL(location);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Manifiesto de la última Release, con el APK apuntando al redirector de ONDA. */
export async function privateReleaseManifest(
  config: PrivateReleasesConfig,
  channel: UpdateChannel,
  apkRedirectBase: string,
  fetcher: typeof fetch = fetch,
): Promise<AndroidUpdateConfig | null> {
  try {
    const release = await getRelease(config, "latest", fetcher);
    const asset = release?.assets.find((item) => item.name === `update-${channel}.json`);
    if (!asset) return null;
    const url = await signedAssetUrl(config, asset.id, fetcher);
    if (!url) return null;
    const response = await fetcher(url, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
    if (!response.ok) return null;
    const manifest = parseAndroidUpdateManifest(JSON.parse(await response.text()));
    if (!manifest) return null;
    const apkUrl = new URL(apkRedirectBase);
    apkUrl.searchParams.set("channel", channel);
    apkUrl.searchParams.set("versionCode", String(manifest.versionCode));
    return { ...manifest, apkUrl: apkUrl.toString() };
  } catch {
    return null;
  }
}

/** Enlace temporal del APK de una versión concreta (Release «android-<versionCode>»). */
export async function privateReleaseApkUrl(
  config: PrivateReleasesConfig,
  channel: UpdateChannel,
  versionCode: number,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) return null;
  try {
    const release = await getRelease(config, `tags/android-${versionCode}`, fetcher);
    const name = channel === "side" ? `ONDA-Test-${versionCode}.apk` : `ONDA-${versionCode}.apk`;
    const asset = release?.assets.find((item) => item.name === name);
    return asset ? await signedAssetUrl(config, asset.id, fetcher) : null;
  } catch {
    return null;
  }
}
