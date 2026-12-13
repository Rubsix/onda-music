export interface AndroidUpdateConfig {
  versionCode: number;
  versionName: string;
  sha256: string;
  apkUrl: string;
  notes: string;
}

function publicHttpsUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    // This URL is server configuration, but reject local/private destinations too.
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return null;
    if (!host || host.includes(":") || /^[0-9.]+$/.test(host)) return null;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function getAndroidUpdateConfig(
  env: Record<string, string | undefined> = process.env,
): AndroidUpdateConfig | null {
  const rawCode = env.ONDA_ANDROID_UPDATE_VERSION_CODE?.trim() ?? "";
  const versionCode = /^\d{1,9}$/.test(rawCode) ? Number(rawCode) : 0;
  const versionName = env.ONDA_ANDROID_UPDATE_VERSION_NAME?.trim() ?? "";
  const sha256 = env.ONDA_ANDROID_UPDATE_SHA256?.trim().toLowerCase() ?? "";
  const apkUrl = publicHttpsUrl(env.ONDA_ANDROID_UPDATE_APK_URL?.trim() ?? "");

  if (
    !Number.isSafeInteger(versionCode) || versionCode < 1 ||
    !/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/.test(versionName) ||
    !/^[a-f0-9]{64}$/.test(sha256) || !apkUrl
  ) return null;

  const notes = (env.ONDA_ANDROID_UPDATE_NOTES ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, 1200);
  return { versionCode, versionName, sha256, apkUrl, notes };
}

export type UpdateChannel = "stable" | "side";

export function parseUpdateChannel(raw: string | null | undefined): UpdateChannel {
  return raw === "side" ? "side" : "stable";
}

/** Valida un manifiesto publicado (update-<canal>.json de GitHub Releases). */
export function parseAndroidUpdateManifest(value: unknown): AndroidUpdateConfig | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  return getAndroidUpdateConfig({
    ONDA_ANDROID_UPDATE_VERSION_CODE: typeof data.versionCode === "number" ? String(data.versionCode) : String(data.versionCode ?? ""),
    ONDA_ANDROID_UPDATE_VERSION_NAME: typeof data.versionName === "string" ? data.versionName : "",
    ONDA_ANDROID_UPDATE_SHA256: typeof data.sha256 === "string" ? data.sha256 : "",
    ONDA_ANDROID_UPDATE_APK_URL: typeof data.apkUrl === "string" ? data.apkUrl : "",
    ONDA_ANDROID_UPDATE_NOTES: typeof data.notes === "string" ? data.notes : "",
  });
}

/**
 * De dónde leer el manifiesto automático. ONDA_ANDROID_UPDATE_MANIFEST_URL
 * (admite {channel}); si no, en Vercel se deduce el repo de GitHub y se usa su
 * última Release, que el workflow de Android publica en cada build de main.
 */
export function getAndroidUpdateManifestUrl(
  channel: UpdateChannel,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const explicit = env.ONDA_ANDROID_UPDATE_MANIFEST_URL?.trim();
  if (explicit) return publicHttpsUrl(explicit.replace("{channel}", channel));
  const owner = env.VERCEL_GIT_REPO_OWNER?.trim();
  const slug = env.VERCEL_GIT_REPO_SLUG?.trim();
  if (env.VERCEL_GIT_PROVIDER !== "github" || !owner || !slug) return null;
  if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(slug)) return null;
  return `https://github.com/${owner}/${slug}/releases/latest/download/update-${channel}.json`;
}

export function isValidAndroidVersionCode(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647;
}
