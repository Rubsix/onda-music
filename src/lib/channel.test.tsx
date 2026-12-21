// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ android: false, appId: "app.onda.music" as string | null, fail: false }));
vi.mock("@/lib/native", () => ({ isAndroid: () => env.android }));
vi.mock("@capacitor/app", () => ({
  App: {
    getInfo: async () => {
      if (env.fail) throw new Error("sin bridge");
      return { id: env.appId };
    },
  },
}));

import { __resetChannelForTests, detectChannel, isOn, isTestAppId, OnlyOn } from "@/lib/channel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  env.android = false;
  env.appId = "app.onda.music";
  env.fail = false;
  __resetChannelForTests();
});
afterEach(() => __resetChannelForTests());

describe("canales de ONDA", () => {
  it("el navegador (PC) es el canal web", async () => {
    expect(await detectChannel()).toBe("web");
  });

  it("la app oficial es android y ONDA Test es android-test", async () => {
    env.android = true;
    expect(await detectChannel()).toBe("android");
    __resetChannelForTests();
    env.appId = "app.onda.music.test";
    expect(await detectChannel()).toBe("android-test");
  });

  it("si Android no responde, se queda en la app oficial (nunca muestra lo de pruebas)", async () => {
    env.android = true;
    env.fail = true;
    expect(await detectChannel()).toBe("android");
  });

  it("isTestAppId e isOn", () => {
    expect(isTestAppId("app.onda.music.test")).toBe(true);
    expect(isTestAppId("app.onda.music")).toBe(false);
    expect(isOn(null, ["web"])).toBe(false);
    expect(isOn("web", ["android-test", "web"])).toBe(true);
    expect(isOn("android", ["android-test"])).toBe(false);
  });

  it("OnlyOn oculta en otros canales y no muestra nada mientras averigua", async () => {
    env.android = true;
    env.appId = "app.onda.music.test";
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<OnlyOn channels={["android-test"]} fallback={<b>web</b>}><i>test</i></OnlyOn>));
    expect(host.innerHTML).toBe("");
    await act(async () => { await detectChannel(); });
    expect(host.innerHTML).toBe("<i>test</i>");
    await act(async () => root.unmount());

    __resetChannelForTests();
    env.android = false;
    const host2 = document.createElement("div");
    const root2 = createRoot(host2);
    act(() => root2.render(<OnlyOn channels={["android-test"]} fallback={<b>web</b>}><i>test</i></OnlyOn>));
    expect(host2.innerHTML).toBe("<b>web</b>");
    await act(async () => root2.unmount());
  });
});
