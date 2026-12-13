import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getAndroidUpdateManifestUrl, parseAndroidUpdateManifest, parseUpdateChannel } from "../src/lib/android-update-config";
import { pickNextVibe } from "../src/components/DjLivi";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("autoactualizaciones de Android", () => {
  it("deduce el feed de la última Release de GitHub en Vercel", () => {
    expect(getAndroidUpdateManifestUrl("stable", { VERCEL_GIT_PROVIDER: "github", VERCEL_GIT_REPO_OWNER: "dueno", VERCEL_GIT_REPO_SLUG: "onda" }))
      .toBe("https://github.com/dueno/onda/releases/latest/download/update-stable.json");
    expect(getAndroidUpdateManifestUrl("side", { ONDA_ANDROID_UPDATE_MANIFEST_URL: "https://cdn.example.com/{channel}.json" }))
      .toBe("https://cdn.example.com/side.json");
    expect(getAndroidUpdateManifestUrl("stable", { ONDA_ANDROID_UPDATE_MANIFEST_URL: "http://cdn.example.com/x.json" })).toBeNull();
    expect(getAndroidUpdateManifestUrl("stable", {})).toBeNull();
    expect(parseUpdateChannel("side")).toBe("side");
    expect(parseUpdateChannel("cualquiera")).toBe("stable");
  });

  it("valida el manifiesto publicado", () => {
    const ok = { versionCode: 230, versionName: "1.1.230-test", sha256: "b".repeat(64), apkUrl: "https://github.com/d/o/releases/download/android-230/ONDA-Test-230.apk", notes: "x" };
    expect(parseAndroidUpdateManifest(ok)?.versionCode).toBe(230);
    expect(parseAndroidUpdateManifest({ ...ok, sha256: "zz" })).toBeNull();
    expect(parseAndroidUpdateManifest(null)).toBeNull();
  });

  it("instala con sesión de PackageInstaller y sin confirmación cuando Android lo permite", () => {
    const manager = read("android/app/src/main/java/app/onda/music/AndroidUpdateManager.java");
    expect(manager).toContain("USER_ACTION_NOT_REQUIRED");
    expect(manager).toContain("getInstallingPackageName()");
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION");
    expect(manifest).toContain('android:name=".UpdateInstallReceiver"');
    const workflow = read(".github/workflows/android.yml");
    expect(workflow).toContain("update-{channel}.json");
    expect(workflow).toContain("gh release create");
  });
});

describe("DJ Livi: cambiar de vibra y mezcla DJ", () => {
  it("elige una vibra acorde a la hora sin repetir las últimas", () => {
    const night = pickNextVibe([], 23, () => 0);
    expect(["night", "sad", "heartbreak", "sunset", "party"]).toContain(night.id);
    for (let i = 0; i < 20; i++) {
      const next = pickNextVibe(["night", "sad", "heartbreak"], 23, () => i / 20);
      expect(["night", "sad", "heartbreak"]).not.toContain(next.id);
    }
  });

  it("las sesiones de Livi usan las transiciones a tempo", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain('playlistId.startsWith("djlivi:")');
  });
});
