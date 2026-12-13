import { describe, expect, it } from "vitest";
import {
  buildJamAppIntentUri,
  isAndroidBrowser,
  jamAppOpenAlreadyFellBack,
  JAM_ANDROID_PACKAGE,
  JAM_APP_OPEN_FALLBACK_PARAM,
} from "@/lib/jam-app-open";
import { jamCodeFromAndroidUrl } from "@/lib/jam-links";

const CHROME_ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

describe("Jam app deep link from the browser", () => {
  it("detects real Android browsers but never the Capacitor shell", () => {
    expect(isAndroidBrowser(CHROME_ANDROID_UA, false)).toBe(true);
    expect(isAndroidBrowser(CHROME_ANDROID_UA, true)).toBe(false);
    expect(isAndroidBrowser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", false)).toBe(false);
    expect(isAndroidBrowser("Mozilla/5.0 (X11; Linux x86_64)", false)).toBe(false);
  });

  it("builds an intent URI that opens ONDA with the Jam code and a web fallback", () => {
    const uri = buildJamAppIntentUri("ab-c123", "https://spotv3.vercel.app/");
    expect(uri.startsWith("intent://jam?code=ABC123#Intent;")).toBe(true);
    expect(uri).toContain("scheme=onda");
    expect(uri).toContain(`package=${JAM_ANDROID_PACKAGE}`);
    expect(uri.endsWith(";end")).toBe(true);
    // The URI delivered to the installed app is the legacy onda://jam scheme.
    const decoded = uri.replace(/^intent:\/\/jam\?code=([A-Z0-9]+)#.*$/, "onda://jam?code=$1");
    expect(jamCodeFromAndroidUrl(decoded)).toBe("ABC123");
  });

  it("encodes a fallback that returns to the web invite marked as not installed", () => {
    const uri = buildJamAppIntentUri("K7M2PQ", "https://spotv3.vercel.app/");
    const fallback = uri.match(/S\.browser_fallback_url=([^;]+);end$/)?.[1] ?? "";
    expect(fallback).not.toBe("");
    const url = new URL(decodeURIComponent(fallback));
    expect(url.origin).toBe("https://spotv3.vercel.app");
    expect(url.searchParams.get("jam")).toBe("K7M2PQ");
    expect(jamAppOpenAlreadyFellBack(url.search)).toBe(true);
  });

  it("normalizes mixed-case and separator characters in the intent code", () => {
    const uri = buildJamAppIntentUri("k7-m2pq!!", "https://spotv3.vercel.app/");
    expect(uri.startsWith("intent://jam?code=K7M2PQ#Intent;")).toBe(true);
  });

  it("refuses invalid codes and non-public fallback URLs", () => {
    expect(buildJamAppIntentUri("ab1", "https://spotv3.vercel.app/")).toBe("");
    expect(buildJamAppIntentUri("", "https://spotv3.vercel.app/")).toBe("");
    expect(buildJamAppIntentUri("ABCD", "javascript:alert(1)")).toBe("");
    expect(buildJamAppIntentUri("ABCD", "not a url")).toBe("");
  });

  it("reads the fallback marker only when it is exactly set", () => {
    expect(jamAppOpenAlreadyFellBack(`?jam=K7M2PQ&${JAM_APP_OPEN_FALLBACK_PARAM}=1`)).toBe(true);
    expect(jamAppOpenAlreadyFellBack("?jam=K7M2PQ")).toBe(false);
    expect(jamAppOpenAlreadyFellBack(`?${JAM_APP_OPEN_FALLBACK_PARAM}=0`)).toBe(false);
    expect(jamAppOpenAlreadyFellBack("%")).toBe(false);
  });
});
