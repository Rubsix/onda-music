import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import { parseYoutubeCookies, serverYoutubeAuthStatus, youtubeAuthFrom, youtubeAuthHeaders } from "@/lib/youtube-cookies";

const NOW = 1_800_000_000;
const NETSCAPE = [
  "# Netscape HTTP Cookie File",
  ".youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tabc/DEF",
  "#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1900000000\t__Secure-3PSID\tsecreto",
  ".youtube.com\tTRUE\t/\tTRUE\t1900000000\t__Secure-1PAPISID\tuno",
  ".youtube.com\tTRUE\t/\tTRUE\t1700000000\tVIEJA\tcaducada",
  ".google.com\tTRUE\t/\tTRUE\t1900000000\tSID\totro-dominio",
].join("\n");

describe("sesión de YouTube del servidor", () => {
  it("lee cookies.txt: solo youtube.com, con HttpOnly y sin caducadas", () => {
    const cookies = parseYoutubeCookies(NETSCAPE, NOW);
    expect([...cookies.keys()]).toEqual(["SAPISID", "__Secure-3PSID", "__Secure-1PAPISID"]);
  });

  it("acepta también una cabecera Cookie y los saltos escritos como \\n", () => {
    expect(youtubeAuthFrom("Cookie: SAPISID=x; PREF=f6=40")?.cookie).toBe("SAPISID=x; PREF=f6=40");
    expect(parseYoutubeCookies(NETSCAPE.replace(/\n/g, "\\n"), NOW).get("SAPISID")).toBe("abc/DEF");
  });

  it("lee el JSON de extensiones como Cookie-Editor", () => {
    const json = JSON.stringify([
      { domain: ".youtube.com", name: "SAPISID", value: "abc", expirationDate: 1_900_000_000.5 },
      { domain: ".youtube.com", name: "VIEJA", value: "x", expirationDate: 1_700_000_000 },
      { domain: ".google.com", name: "SID", value: "otro" },
      { domain: "www.youtube.com", name: "PREF", value: "f6=40" },
    ]);
    expect(youtubeAuthFrom(json, NOW)?.cookie).toBe("SAPISID=abc; PREF=f6=40");
    expect(youtubeAuthFrom("[roto", NOW)).toBeNull();
  });

  it("sin SAPISID la sesión no sirve", () => {
    expect(youtubeAuthFrom("PREF=x")).toBeNull();
    expect(youtubeAuthFrom("")).toBeNull();
  });

  it("firma como youtube.com (SAPISIDHASH y 1P)", () => {
    const auth = youtubeAuthFrom(NETSCAPE, NOW)!;
    const headers = youtubeAuthHeaders(auth, "https://www.youtube.com", NOW);
    const sha = (secret: string) => createHash("sha1").update(`${NOW} ${secret} https://www.youtube.com`).digest("hex");
    expect(headers.Authorization).toBe(`SAPISIDHASH ${NOW}_${sha("abc/DEF")} SAPISID1PHASH ${NOW}_${sha("uno")}`);
    expect(headers.Cookie).toContain("__Secure-3PSID=secreto");
    expect(headers["X-Goog-AuthUser"]).toBe("0");
  });

  it("el estado dice por qué no hay sesión sin mostrar valores", () => {
    try {
      vi.stubEnv("YOUTUBE_COOKIES", "");
      expect(serverYoutubeAuthStatus()).toBe("sin YOUTUBE_COOKIES");
      vi.stubEnv("YOUTUBE_COOKIES", "PREF=secreto");
      expect(serverYoutubeAuthStatus()).toBe("YOUTUBE_COOKIES sin SAPISID (1 cookies de youtube.com leídas)");
      vi.stubEnv("YOUTUBE_COOKIES", "texto-secreto");
      expect(serverYoutubeAuthStatus()).not.toContain("secreto");
      vi.stubEnv("YOUTUBE_COOKIES", "SAPISID=x");
      expect(serverYoutubeAuthStatus()).toBe("configurada");
    } finally { vi.unstubAllEnvs(); }
  });
});
