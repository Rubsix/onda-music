import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * «Abriendo instalador…» no debe quedarse para siempre: si Android responde que no
 * instaló (o no abrió la confirmación), el aviso lo dice y ofrece el instalador del sistema.
 */

const listeners = vi.hoisted(() => new Map<string, (value: unknown) => void>());
const native = vi.hoisted(() => ({
  downloadUpdate: vi.fn(async () => ({ alreadyDownloaded: false })),
  installUpdate: vi.fn(async () => ({ permissionRequired: false })),
}));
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
  apiFetch: vi.fn(async () => ({ ok: true, json: async () => ({
    configured: true, available: true, versionCode: 181, versionName: "1.1.181",
    sha256: "a".repeat(64), apkUrl: "https://example.com/onda.apk", notes: "",
  }) })),
}));
vi.mock("@/lib/native", () => ({
  isAndroid: () => true,
  Onda: {
    ...native,
    updateCapabilities: vi.fn(async () => ({ silent: false })),
    addListener: vi.fn(async (event: string, listener: (value: unknown) => void) => { listeners.set(event, listener); return { remove: async () => {} }; }),
  },
}));

import MobileUpdatePrompt from "./MobileUpdatePrompt";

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

const until = async (done: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;

describe("instalar la actualización", () => {
  it("si Android no instala, lo dice y ofrece el instalador del sistema", async () => {
    act(() => root.render(<MobileUpdatePrompt />));
    await until(() => Boolean(button("Descargar actualización")));
    act(() => button("Descargar actualización")!.click());
    await until(() => Boolean(button("Instalar actualización")));
    act(() => button("Instalar actualización")!.click());
    await until(() => native.installUpdate.mock.calls.length === 1);
    expect(container.textContent).toContain("Abriendo instalador");

    act(() => listeners.get("updateInstallStatus")!({ status: "conflict", message: "INSTALL_FAILED_UPDATE_INCOMPATIBLE" }));
    expect(container.textContent).not.toContain("Abriendo instalador");
    expect(container.textContent).toContain("Android no pudo actualizar encima");
    const classic = button("Abrir con el instalador del sistema");
    expect(classic).toBeTruthy();
    act(() => classic!.click());
    await until(() => native.installUpdate.mock.calls.length === 2);
    expect(native.installUpdate.mock.calls[1]).toEqual([expect.objectContaining({ classic: true })]);
  });
});
