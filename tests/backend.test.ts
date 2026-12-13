import { describe, expect, it, vi, afterEach } from "vitest";
import { DEFAULT_BACKEND_URL, isCompatibleBackendHealth, normalizeBackendUrl, shouldMigrateSavedBackend } from "@/lib/backend-url";
import { isAllowedMobileOrigin, MOBILE_HEADERS, MOBILE_ORIGIN } from "@/lib/mobile-cors";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
describe("servidor Android", () => {
  it("usa el dominio principal de ONDA como servidor predeterminado", () => {
    expect(DEFAULT_BACKEND_URL).toBe("https://spotv3.vercel.app");
  });
  it("migra el backend predeterminado guardado al del APK nuevo y conserva una URL elegida manualmente", () => {
    const preview = "https://spotv3-git-arena-5ef6b9d3-spotv3-rubsix.vercel.app";
    expect(shouldMigrateSavedBackend(null, preview, "1")).toBe(true);
    expect(shouldMigrateSavedBackend("https://spotv3.vercel.app", preview, "1")).toBe(true);
    expect(shouldMigrateSavedBackend("https://spotv3.vercel.app", preview, DEFAULT_BACKEND_URL)).toBe(true);
    expect(shouldMigrateSavedBackend(preview, preview, preview)).toBe(false);
    expect(shouldMigrateSavedBackend("https://mi-servidor.vercel.app", preview, DEFAULT_BACKEND_URL)).toBe(false);
    expect(shouldMigrateSavedBackend("https://onda.example.org", preview, DEFAULT_BACKEND_URL)).toBe(false);
    expect(shouldMigrateSavedBackend("no-es-url", preview, DEFAULT_BACKEND_URL)).toBe(true);
  });
  it("acepta el estado actual de producción y el contrato móvil versionado", () => {
    expect(isCompatibleBackendHealth({ ok: true, db: "ok" })).toBe(true);
    expect(isCompatibleBackendHealth({ ok: true, db: "disabled" })).toBe(true);
    expect(isCompatibleBackendHealth({ ok: true, db: "ok", app: "onda", mobileApiVersion: 1 })).toBe(true);
    expect(isCompatibleBackendHealth({ ok: true, db: "ok", app: "other", mobileApiVersion: 1 })).toBe(false);
    expect(isCompatibleBackendHealth({ ok: true, db: "ok", app: "onda", mobileApiVersion: 2 })).toBe(false);
    expect(isCompatibleBackendHealth({ ok: false, db: "ok" })).toBe(false);
    expect(isCompatibleBackendHealth({ ok: true })).toBe(false);
  });
  it("normaliza un origen HTTPS público", () => {
    expect(normalizeBackendUrl(" https://mi-onda.vercel.app/ ")).toBe("https://mi-onda.vercel.app");
    expect(normalizeBackendUrl("https://3000-sandbox.e2b.app")).toBe("https://3000-sandbox.e2b.app");
  });
  it.each(["http://example.com", "https://user:pass@example.com", "https://example.com/api", "https://example.com?token=private", "https://example.com#private", "https://localhost", "https://127.0.0.1", "https://onda.local", "texto"])("rechaza %s", (url) => {
    expect(() => normalizeBackendUrl(url)).toThrow();
  });
  it("admite el marcador nativo en CORS sin wildcard ni credenciales", () => {
    expect(MOBILE_HEADERS).toContain("X-Onda-Native");
    expect(isAllowedMobileOrigin(MOBILE_ORIGIN)).toBe(true);
    expect(isAllowedMobileOrigin("https://evil.example")).toBe(false);
    expect(isAllowedMobileOrigin("https://onda.local.evil.example")).toBe(false);
    expect(isAllowedMobileOrigin("null")).toBe(false);
    expect(isAllowedMobileOrigin("https://test.example", "https://test.example,https://other.example")).toBe(true);
  });
});
