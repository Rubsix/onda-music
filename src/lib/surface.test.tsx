// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const platform = vi.hoisted(() => ({ android: false }));
vi.mock("@/lib/native", () => ({ isAndroid: () => platform.android }));

import { currentSurface, useWebDesktop, WEB_DESKTOP_QUERY } from "@/lib/surface";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function readHook(): boolean {
  let value = false;
  function Probe() {
    value = useWebDesktop();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return value;
}

function stubWidth(wide: boolean) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === WEB_DESKTOP_QUERY ? wide : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
}

describe("superficie web/app", () => {
  afterEach(() => {
    platform.android = false;
    vi.unstubAllGlobals();
  });

  it("la web de escritorio usa su propio diseño", () => {
    stubWidth(true);
    expect(currentSurface()).toBe("web");
    expect(readHook()).toBe(true);
  });

  it("la web en pantalla estrecha comparte el diseño de la app", () => {
    stubWidth(false);
    expect(readHook()).toBe(false);
  });

  it("la app Android nunca usa el diseño web, aunque la pantalla sea ancha", () => {
    platform.android = true;
    stubWidth(true);
    expect(currentSurface()).toBe("app");
    expect(readHook()).toBe(false);
  });
});
