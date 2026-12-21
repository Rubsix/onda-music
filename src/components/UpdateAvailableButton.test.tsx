import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Botón de actualización en la barra superior: aparece solo si hay una versión nueva,
 * sigue ahí tras «Más tarde» y vuelve a abrir el aviso para revisarla e instalarla.
 */

let feed: Record<string, unknown> = {};
vi.mock("@capacitor/app", () => ({
  App: {
    getInfo: vi.fn(async () => ({ build: "180", id: "app.onda.music.test" })),
    addListener: vi.fn(async () => ({ remove: async () => {} })),
  },
}));
vi.mock("@capacitor/network", () => ({ Network: { getStatus: vi.fn(async () => ({ connected: true, connectionType: "cellular" })) } }));
vi.mock("@/hooks/useAndroidBack", () => ({ useAndroidBack: vi.fn() }));
vi.mock("@/lib/backend", () => ({
  getBackendUrl: () => "https://backend.example",
  apiFetch: vi.fn(async () => ({ ok: true, json: async () => feed })),
}));
vi.mock("@/lib/native", () => ({
  isAndroid: () => true,
  Onda: { addListener: vi.fn(async () => ({ remove: async () => {} })), downloadUpdate: vi.fn(), installUpdate: vi.fn(), updateCapabilities: vi.fn() },
}));

import MobileUpdatePrompt from "./MobileUpdatePrompt";
import UpdateAvailableButton from "./UpdateAvailableButton";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const manifest = (versionCode: number) => ({
  configured: true, available: true, versionCode, versionName: `1.1.${versionCode}`,
  sha256: "a".repeat(64), apkUrl: "https://example.com/onda.apk", notes: "Novedades",
});
/** Espera a que termine la consulta del feed (arranca en un temporizador; en CI va lenta). */
const until = async (done: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
const topButton = () => container.querySelector('button[aria-label^="Actualización disponible"]') as HTMLButtonElement | null;
const dialog = () => container.querySelector('[aria-labelledby="android-update-title"]');

describe("botón de actualización de la barra superior", () => {
  it("no aparece si no hay versión nueva", async () => {
    feed = manifest(180);
    const { apiFetch } = await import("@/lib/backend");
    const calls = vi.mocked(apiFetch).mock.calls.length;
    act(() => root.render(<><UpdateAvailableButton /><MobileUpdatePrompt /></>));
    await until(() => vi.mocked(apiFetch).mock.calls.length > calls);
    await until(() => false, 50);
    expect(topButton()).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("sigue tras «Más tarde» y vuelve a abrir el aviso", async () => {
    feed = manifest(181);
    act(() => root.render(<><UpdateAvailableButton /><MobileUpdatePrompt /></>));
    await until(() => dialog() !== null);
    expect(dialog()).not.toBeNull();
    expect(topButton()?.getAttribute("aria-label")).toContain("1.1.181");
    const later = [...container.querySelectorAll("button")].find((b) => b.textContent === "Más tarde")!;
    act(() => later.click());
    expect(dialog()).toBeNull();
    expect(topButton()).not.toBeNull();
    act(() => topButton()!.click());
    expect(dialog()).not.toBeNull();
    expect(container.textContent).toContain("Descargar actualización");
  });
});
