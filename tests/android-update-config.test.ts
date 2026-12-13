import { describe, expect, it } from "vitest";
import { getAndroidUpdateConfig, isValidAndroidVersionCode } from "@/lib/android-update-config";

const valid = {
  ONDA_ANDROID_UPDATE_VERSION_CODE: "22",
  ONDA_ANDROID_UPDATE_VERSION_NAME: "1.0.21",
  ONDA_ANDROID_UPDATE_SHA256: "a".repeat(64),
  ONDA_ANDROID_UPDATE_APK_URL: "https://downloads.example.com/onda/onda-1.0.21.apk",
  ONDA_ANDROID_UPDATE_NOTES: "Calidad de descarga y actualizaciones dentro de ONDA.",
};

describe("feed Android de ONDA", () => {
  it("lee una publicación configurada y normaliza el SHA-256", () => {
    expect(getAndroidUpdateConfig({ ...valid, ONDA_ANDROID_UPDATE_SHA256: "A".repeat(64) })).toEqual({
      versionCode: 22,
      versionName: "1.0.21",
      sha256: "a".repeat(64),
      apkUrl: valid.ONDA_ANDROID_UPDATE_APK_URL,
      notes: valid.ONDA_ANDROID_UPDATE_NOTES,
    });
  });

  it("no publica feeds incompletos ni destinos HTTP/locales", () => {
    expect(getAndroidUpdateConfig({})).toBeNull();
    expect(getAndroidUpdateConfig({ ...valid, ONDA_ANDROID_UPDATE_APK_URL: "http://downloads.example.com/a.apk" })).toBeNull();
    expect(getAndroidUpdateConfig({ ...valid, ONDA_ANDROID_UPDATE_APK_URL: "https://127.0.0.1/a.apk" })).toBeNull();
  });

  it("valida códigos Android numéricos", () => {
    expect(isValidAndroidVersionCode(22)).toBe(true);
    expect(isValidAndroidVersionCode(-1)).toBe(false);
    expect(isValidAndroidVersionCode(2 ** 40)).toBe(false);
  });
});
