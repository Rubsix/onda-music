import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  DOWNLOAD_BACKGROUND_COOLDOWN_MS,
  downloadBackgroundAskFor,
} from "@/lib/download-background";

/**
 * «No permite descargar música en segundo plano»: el fix combina
 * 1) trabajos expedidos (arrancan ya, aguantan mejor el bajo consumo),
 * 2) exención de ahorro de batería (la decisión que el teléfono respeta).
 * Estos guardianes evitan que el wiring se pierda en silencio.
 */
describe("Descargas en segundo plano", () => {
  it("la petición de exención se ofrece una vez y luego cada 7 días", () => {
    const now = 1_800_000_000_000;
    expect(downloadBackgroundAskFor(now, null)).toBe(true);
    expect(downloadBackgroundAskFor(now, now)).toBe(false);
    expect(downloadBackgroundAskFor(now + DOWNLOAD_BACKGROUND_COOLDOWN_MS - 1, now)).toBe(false);
    expect(downloadBackgroundAskFor(now + DOWNLOAD_BACKGROUND_COOLDOWN_MS, now)).toBe(true);
  });

  it("el trabajo de descarga es expedido con caída segura a trabajo normal", () => {
    const plugin = readFileSync("android/app/src/main/java/app/onda/music/OndaPlugin.java", "utf8");
    expect(plugin).toContain("import androidx.work.OutOfQuotaPolicy;");
    expect(plugin).toContain(".setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)");
  });

  it("la app declara y gestiona la exención de ahorro de batería", () => {
    const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    expect(manifest).toContain('android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS"');
    const plugin = readFileSync("android/app/src/main/java/app/onda/music/OndaPlugin.java", "utf8");
    expect(plugin).toContain("getBatteryOptimizationIgnored");
    expect(plugin).toContain("requestIgnoreBatteryOptimizations");
    expect(plugin).toContain("Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS");
    expect(plugin).toContain("ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS"); // fallback fabricantes
    expect(plugin).toContain("isIgnoringBatteryOptimizations");
  });

  it("el puente JS expone los métodos nativos al shell", () => {
    const native = readFileSync("src/lib/native.ts", "utf8");
    expect(native).toContain("getBatteryOptimizationIgnored(): Promise<{ ignored: boolean }>");
    expect(native).toContain("requestIgnoreBatteryOptimizations(): Promise<{ ignored: boolean }>");
  });

  it("el Jam se protege igual: WiFi junto a la sesión y exención al unirse o crear", () => {
    const service = readFileSync("android/app/src/main/java/app/onda/music/OndaPlaybackService.java", "utf8");
    expect(service).toContain("WIFI_MODE_FULL_LOW_LATENCY");
    expect(service).toContain("createWifiLock");
    expect(service).toContain("jamWifiLock.release");
    const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    expect(manifest).toContain('android:name="android.permission.CHANGE_WIFI_STATE"');
    const jam = readFileSync("src/components/Jam.tsx", "utf8");
    expect(jam).toContain("void ensureUnrestrictedBackground()");
    const background = readFileSync("src/lib/download-background.ts", "utf8");
    expect(background).toContain("ensureUnrestrictedBackground = ensureDownloadBackground");
  });

  it("encolar descargas ofrece la exención y la vista de Descargas la anuncia", () => {
    const downloads = readFileSync("src/lib/downloads.ts", "utf8");
    expect(downloads).toContain('from "@/lib/download-background"');
    expect(downloads).toContain("void ensureDownloadBackground()");
    const view = readFileSync("src/components/views/OfflineView.tsx", "utf8");
    expect(view).toContain("getDownloadBackgroundIgnored");
    expect(view).toContain("Onda.requestIgnoreBatteryOptimizations");
  });
});
