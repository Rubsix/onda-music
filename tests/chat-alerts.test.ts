import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { chatFriendFromAndroidUrl } from "@/lib/social-types";

const read = (path: string) => readFileSync(path, "utf8");

describe("avisos de mensajes del chat", () => {
  it("el aviso abre la conversación del amigo", () => {
    expect(chatFriendFromAndroidUrl("onda://chat/abc_DEF-123")).toBe("abc_DEF-123");
    expect(chatFriendFromAndroidUrl("onda://chat/")).toBe("");
    expect(chatFriendFromAndroidUrl("onda://chat/a b")).toBe("");
    expect(chatFriendFromAndroidUrl("https://evil.example/chat/abc")).toBe("");
  });
  it("Android revisa el buzón sin avisar con ONDA a la vista ni guardar la sesión de Spotify", () => {
    const worker = read("android/app/src/main/java/app/onda/music/ChatCheckWorker.java");
    expect(worker).toContain("if (!MainActivity.isVisible()) check(");
    expect(worker).toContain("PeriodicWorkRequest.Builder(ChatCheckWorker.class, 15, TimeUnit.MINUTES)");
    expect(worker).not.toMatch(/sp_dc/);
    expect(read("android/app/src/main/AndroidManifest.xml")).toContain('android:scheme="onda" android:host="chat"');
    expect(read("src/lib/native.ts")).toContain("setChatAlerts(");
    expect(read("android/app/src/main/java/app/onda/music/OndaPlugin.java")).toContain("@PluginMethod public void setChatAlerts(");
  });
});
