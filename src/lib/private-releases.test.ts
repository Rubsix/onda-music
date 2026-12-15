import { describe, expect, it, vi } from "vitest";
import { getPrivateReleasesConfig, privateReleaseApkUrl, privateReleaseManifest } from "@/lib/private-releases";

const TOKEN = "github_pat_test_0123456789abcdef";
const config = { repo: "dueno/onda-music", token: TOKEN };
const sha = "a".repeat(64);

function fakeGitHub() {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/releases/latest") || url.endsWith("/releases/tags/android-131")) {
      return new Response(JSON.stringify({
        tag_name: "android-131",
        assets: [
          { id: 1, name: "update-stable.json" },
          { id: 2, name: "ONDA-131.apk" },
          { id: 3, name: "ONDA-Test-131.apk" },
        ],
      }), { status: 200 });
    }
    const asset = /\/releases\/assets\/(\d+)$/.exec(url);
    if (asset) return new Response(null, { status: 302, headers: { location: `https://objects.example.com/asset-${asset[1]}?sig=temporal` } });
    if (url === "https://objects.example.com/asset-1?sig=temporal") {
      return new Response(JSON.stringify({
        versionCode: 131, versionName: "1.1.131", sha256: sha,
        apkUrl: "https://github.com/dueno/onda-music/releases/download/android-131/ONDA-131.apk",
        notes: "Novedades\n\n- Algo nuevo",
      }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  });
  return { fetcher: fetcher as unknown as typeof fetch, calls };
}

describe("actualizaciones desde un repositorio privado", () => {
  it("solo se activa con repo «dueño/repo» y token", () => {
    expect(getPrivateReleasesConfig({})).toBeNull();
    expect(getPrivateReleasesConfig({ ONDA_ANDROID_RELEASES_REPO: "no-es-repo", ONDA_ANDROID_RELEASES_TOKEN: TOKEN })).toBeNull();
    expect(getPrivateReleasesConfig({ ONDA_ANDROID_RELEASES_REPO: "dueno/onda-music", ONDA_ANDROID_RELEASES_TOKEN: TOKEN })).toEqual(config);
  });

  it("lee el manifiesto con el token y hace que el APK pase por el redirector de ONDA", async () => {
    const { fetcher, calls } = fakeGitHub();
    const manifest = await privateReleaseManifest(config, "stable", "https://onda.example/api/mobile/apk", fetcher);
    expect(manifest?.versionCode).toBe(131);
    expect(manifest?.notes).toContain("Algo nuevo");
    expect(manifest?.apkUrl).toBe("https://onda.example/api/mobile/apk?channel=stable&versionCode=131");
    // El token solo viaja a la API de GitHub, nunca al enlace firmado de descarga.
    const signedCall = calls.find((call) => call.url.startsWith("https://objects.example.com/"));
    expect(JSON.stringify(signedCall?.init ?? {})).not.toContain(TOKEN);
    expect(calls.filter((call) => JSON.stringify(call.init ?? {}).includes(TOKEN)).every((call) => call.url.startsWith("https://api.github.com/"))).toBe(true);
  });

  it("entrega el enlace temporal del APK correcto según el canal", async () => {
    const { fetcher } = fakeGitHub();
    expect(await privateReleaseApkUrl(config, "stable", 131, fetcher)).toBe("https://objects.example.com/asset-2?sig=temporal");
    expect(await privateReleaseApkUrl(config, "side", 131, fetcher)).toBe("https://objects.example.com/asset-3?sig=temporal");
    expect(await privateReleaseApkUrl(config, "stable", 999, fetcher)).toBeNull();
  });
});
