import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

describe("sesión persistente Android ↔ API ONDA", () => {
  it("permite cookies HttpOnly cross-site solo en el WebView de la app", () => {
    const activity = read("android/app/src/main/java/app/onda/music/MainActivity.java");
    expect(activity).toContain("CookieManager.getInstance()");
    expect(activity).toContain("cookieManager.setAcceptThirdPartyCookies(getBridge().getWebView(), true)");
  });

  it("envía las credenciales del backend desde el fetch original del WebView", () => {
    const backend = read("src/lib/backend.ts");
    expect(backend).toContain("window.CapacitorWebFetch");
    expect(backend).toContain('credentials: native ? "include"');
    expect(backend).toContain('headers.set("X-Onda-Native", "1")');
  });

  it("limpia cookies de Spotify sin borrar las cookies persistentes de ONDA", () => {
    const login = read("android/app/src/main/java/app/onda/music/SpotifyLoginActivity.java");
    expect(login).toContain("Domain=.spotify.com");
    expect(login).toContain("Max-Age=0");
    expect(login).not.toContain("removeAllCookies");
  });
});
