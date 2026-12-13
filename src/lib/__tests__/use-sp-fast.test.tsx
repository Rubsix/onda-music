import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateSpFast, refreshSpFast, useSpAllFast, SP_FAST_REFRESH_MS } from "@/lib/use-sp-fast";

/**
 * Regresión reportada: la playlist "Your Episodes" (y cualquier playlist/liked)
 * nunca se volvía a pedir tras la primera carga porque la caché vive a nivel de
 * módulo y el WebView de Android sobrevive a cierres de la app.
 */

function Probe({ k, ttl }: { k: string; ttl?: number }) {
  const s = useSpAllFast<string, number>(
    k,
    (push) => {
      calls += 1;
      push([`lote-${calls}`]);
      return Promise.resolve(calls);
    },
    ttl,
  );
  return (
    <div data-done={String(s.done)} data-result={String(s.result)}>
      {s.items.join(",")}
    </div>
  );
}

let calls = 0;
let host: HTMLDivElement;
let root: Root;

async function mount(el: React.ReactElement) {
  await act(async () => {
    root.render(el);
  });
}
async function unmountOnce() {
  await act(async () => {
    root.render(null);
  });
}

describe("useSpAllFast: caché rápida pero viva", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    calls = 0;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    invalidateSpFast("pl");
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  });

  it("reabrir dentro del plazo de frescura NO re-pide", async () => {
    await mount(<Probe k="pl" />);
    expect(calls).toBe(1);
    expect(host.textContent).toContain("lote-1");
    await unmountOnce();
    await act(async () => {
      vi.advanceTimersByTime(SP_FAST_REFRESH_MS - 1_000);
    });
    await mount(<Probe k="pl" />);
    expect(calls).toBe(1); // instantánea, sin refetch
  });

  it("vencido el plazo revalida sola y actualiza los datos", async () => {
    await mount(<Probe k="pl" ttl={1_000} />);
    expect(calls).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(SP_FAST_REFRESH_MS + 60_000); // tick minutal + TTL vencido
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(calls).toBe(2);
    expect(host.textContent).toContain("lote-2");
  });

  it("durante la revalidación los datos viejos se conservan hasta el nuevo push", async () => {
    let resolveSlow: (() => void) | null = null;
    let slowCalls = 0;
    const Slow = ({ k }: { k: string }) => {
      const s = useSpAllFast<string, number>(
        k,
        (push) => {
          slowCalls += 1;
          if (slowCalls === 1) {
            push(["viejo"]);
            return Promise.resolve(1);
          }
          return new Promise<number>((resolve) => {
            resolveSlow = () => {
              push(["nuevo"]);
              resolve(2);
            };
          });
        },
        1_000,
      );
      return <div>{s.items.join(",")}</div>;
    };
    await mount(<Slow k="pl" />);
    expect(host.textContent).toContain("viejo");
    await act(async () => {
      vi.advanceTimersByTime(70_000);
    });
    // Revalidación en vuelo: la lista vieja sigue montada, sin pantalla en blanco.
    expect(host.textContent).toContain("viejo");
    await act(async () => {
      resolveSlow?.();
      await Promise.resolve();
    });
    expect(host.textContent).toContain("nuevo");
  });

  it("invalidateSpFast descarta; el siguiente consumidor re-carga", async () => {
    await mount(<Probe k="pl" />);
    expect(calls).toBe(1);
    act(() => {
      invalidateSpFast("pl");
    });
    await unmountOnce();
    await mount(<Probe k="pl" />);
    expect(calls).toBe(2);
    expect(host.textContent).toContain("lote-2");
  });

  it("refreshSpFast recalienta al instante con la vista montada (el botón)", async () => {
    await mount(<Probe k="pl" />);
    expect(calls).toBe(1);
    await act(async () => {
      refreshSpFast("pl");
      await Promise.resolve();
    });
    expect(calls).toBe(2);
    expect(host.textContent).toContain("lote-2");
  });
});

describe("guardianes del flujo de refresco", () => {
  it("la playlist remota ofrece botón de actualizar visible", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const view = readFileSync(join(__dirname, "..", "..", "components/views/PlaylistView.tsx"), "utf8");
    expect(view).toContain("Actualizar desde Spotify");
    expect(view).toContain("refreshSpFast(itemsKey)");
  });
});
