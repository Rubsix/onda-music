// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isAndroid: vi.fn(),
  setSession: vi.fn(async () => undefined),
  preferencesSet: vi.fn(async () => undefined),
}));

vi.mock("@/lib/native", () => ({
  isAndroid: mocks.isAndroid,
  Onda: { setSession: mocks.setSession },
}));
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: null })),
    set: mocks.preferencesSet,
  },
}));

import { apiFetch, checkBackend, initializeBackend } from "@/lib/backend";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("apiFetch en el shell Android", () => {
  it("usa el fetch original del WebView para conservar Origin y enviar el marcador nativo", async () => {
    mocks.isAndroid.mockReturnValue(true);
    const patchedNativeFetch = vi.fn(async () => new Response("patched"));
    const originalWebViewFetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", patchedNativeFetch);
    vi.stubGlobal("CapacitorWebFetch", originalWebViewFetch);
    await initializeBackend();

    const response = await apiFetch("/api/auth/login", { method: "POST", credentials: "omit" });

    expect(response.status).toBe(200);
    expect(patchedNativeFetch).not.toHaveBeenCalled();
    expect(originalWebViewFetch).toHaveBeenCalledOnce();
    const [url, init] = originalWebViewFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://spotv3.vercel.app/api/auth/login");
    expect(new Headers(init.headers).get("x-onda-native")).toBe("1");
    expect(init.credentials).toBe("include");
  });

  it("marca también el chequeo de salud y envía credenciales al backend", async () => {
    mocks.isAndroid.mockReturnValue(true);
    const originalWebViewFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, db: "ok" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("patched")));
    vi.stubGlobal("CapacitorWebFetch", originalWebViewFetch);

    await checkBackend("https://spotv3.vercel.app");

    const [, init] = originalWebViewFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("x-onda-native")).toBe("1");
    expect(init.credentials).toBe("include");
  });

  it("no añade la marca nativa ni cambia credentials en la web", async () => {
    mocks.isAndroid.mockReturnValue(false);
    const webFetch = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", webFetch);

    await apiFetch("/api/spotify/search");

    const [url, init] = webFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/spotify/search");
    expect(new Headers(init.headers).has("x-onda-native")).toBe(false);
    expect(init.credentials).toBe("same-origin");
  });
});
