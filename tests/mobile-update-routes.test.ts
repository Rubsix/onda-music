// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as update } from "@/app/api/mobile/update/route";
import { GET as apk } from "@/app/api/mobile/apk/route";

const SHA = "a".repeat(64);
const TOKEN = "token-privado-de-prueba-123456";
const manifest = { versionCode: 170, versionName: "1.1.170", sha256: SHA, apkUrl: "https://github.com/d/r/releases/download/android-170/ONDA-170.apk", notes: "Novedades" };
const fetchMock = vi.fn<typeof fetch>();
const feed = (query: string) => update(new NextRequest(`https://onda.example/api/mobile/update?${query}`));
const download = (query: string) => apk(new NextRequest(`https://onda.example/api/mobile/apk?${query}`));

beforeEach(() => {
  for (const name of ["VERSION_CODE", "VERSION_NAME", "SHA256", "APK_URL", "NOTES", "MANIFEST_URL"]) vi.stubEnv(`ONDA_ANDROID_UPDATE_${name}`, "");
  vi.stubEnv("ONDA_ANDROID_RELEASES_REPO", "");
  vi.stubEnv("ONDA_ANDROID_RELEASES_TOKEN", "");
  vi.stubEnv("VERCEL_GIT_PROVIDER", "github");
  vi.stubEnv("VERCEL_GIT_REPO_OWNER", "d");
  vi.stubEnv("VERCEL_GIT_REPO_SLUG", "r");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => Response.json(manifest));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("GET /api/mobile/update", () => {
  it("ofrece la versión nueva con su huella y lee el canal pedido", async () => {
    const response = await feed("currentVersionCode=169&channel=side");
    expect(await response.json()).toEqual({ configured: true, available: true, channel: "side", ...manifest });
    expect(String(fetchMock.mock.calls[0][0])).toContain("update-side.json");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([170, 171])("no ofrece nada a quien ya tiene la %i", async (current) => {
    expect(await (await feed(`currentVersionCode=${current}`)).json()).toEqual({ configured: true, available: false, channel: "stable" });
  });

  it.each(["", "currentVersionCode=-1", "currentVersionCode=abc", "currentVersionCode=9999999999"])("rechaza una versión no válida (%s)", async (query) => {
    expect((await feed(query)).status).toBe(400);
  });

  it.each([
    ["una huella incorrecta", { ...manifest, sha256: "corta" }],
    ["una descarga sin HTTPS", { ...manifest, apkUrl: "http://github.com/x.apk" }],
    ["una descarga en la red local", { ...manifest, apkUrl: "https://192.168.1.2/x.apk" }],
  ])("ignora un manifiesto con %s", async (_case, broken) => {
    fetchMock.mockImplementation(async () => Response.json(broken));
    expect(await (await feed("currentVersionCode=1")).json()).toEqual({ configured: false, available: false });
  });
});

describe("GET /api/mobile/apk", () => {
  beforeEach(() => {
    vi.stubEnv("ONDA_ANDROID_RELEASES_REPO", "d/r");
    vi.stubEnv("ONDA_ANDROID_RELEASES_TOKEN", TOKEN);
    fetchMock.mockImplementation(async (url) => String(url).includes("/assets/")
      ? new Response(null, { status: 302, headers: { location: "https://descargas.example/firmado" } })
      : Response.json({ tag_name: "android-170", assets: [{ id: 1, name: "ONDA-170.apk" }, { id: 2, name: "ONDA-Test-170.apk" }] }));
  });

  it.each([["stable", "/assets/1"], ["side", "/assets/2"]])("redirige al APK del canal %s sin mostrar el token", async (channel, asset) => {
    const response = await download(`versionCode=170&channel=${channel}`);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://descargas.example/firmado");
    expect(String(fetchMock.mock.calls[1][0])).toContain(asset);
    expect(JSON.stringify([...response.headers])).not.toContain(TOKEN);
  });

  it("responde 404 sin versión válida, sin token o si la versión no existe", async () => {
    expect((await download("versionCode=../1")).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect((await download("versionCode=999")).status).toBe(404);
    vi.stubEnv("ONDA_ANDROID_RELEASES_TOKEN", "");
    expect((await download("versionCode=170")).status).toBe(404);
  });
});
