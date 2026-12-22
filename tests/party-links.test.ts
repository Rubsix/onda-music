import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPartyAppIntentUri } from "@/lib/jam-app-open";
import { partyCodeFromAndroidUrl } from "@/lib/public-web";

describe("enlaces de la Wrapped Party", () => {
  it("reconoce el enlace web y el del salto desde el navegador", () => {
    expect(partyCodeFromAndroidUrl("https://spotv3.vercel.app/party/AB12CD")).toBe("AB12CD");
    expect(partyCodeFromAndroidUrl("https://spotv3.vercel.app/party/ab12cd/")).toBe("AB12CD");
    expect(partyCodeFromAndroidUrl("onda://party?code=ab12cd")).toBe("AB12CD");
  });

  it("rechaza otros dominios y códigos mal formados", () => {
    expect(partyCodeFromAndroidUrl("https://evil.example/party/AB12CD")).toBe("");
    expect(partyCodeFromAndroidUrl("https://spotv3.vercel.app/party/AB12")).toBe("");
    expect(partyCodeFromAndroidUrl("https://spotv3.vercel.app/buzon/AB12CD")).toBe("");
  });

  it("el salto a la app no fija el paquete, para que la abra ONDA u ONDA Test", () => {
    const uri = buildPartyAppIntentUri("ab12cd", "https://spotv3.vercel.app/party/AB12CD");
    expect(uri.startsWith("intent://party?code=AB12CD#Intent;scheme=onda;")).toBe(true);
    expect(uri).not.toContain("package=");
    expect(decodeURIComponent(uri)).toContain("https://spotv3.vercel.app/party/AB12CD?noapp=1");
    expect(buildPartyAppIntentUri("bad", "https://spotv3.vercel.app/party/x")).toBe("");
  });

  it("el APK declara los enlaces /party/ y onda://party, y la app abre el quiz", () => {
    const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    expect(manifest).toContain('android:pathPrefix="/party/"');
    expect(manifest).toContain('android:scheme="onda" android:host="party"');
    expect(readFileSync("mobile/main.tsx", "utf8")).toContain("onda:open-party");
    expect(readFileSync("src/components/MusicApp.tsx", "utf8")).toMatch(/<WrappedPartyPlay code=\{openPartyCode\}/);
  });

  it("assetlinks incluye ONDA Test", () => {
    const links = JSON.parse(readFileSync("public/.well-known/assetlinks.json", "utf8")) as { target: { package_name: string } }[];
    expect(links.map((entry) => entry.target.package_name)).toEqual(expect.arrayContaining(["app.onda.music", "app.onda.music.test"]));
  });
});
