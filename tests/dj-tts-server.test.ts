import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * La voz neural no puede colgar la ruta: cuando Edge TTS no responde y el
 * respaldo de Google falla, el servidor responde 500 rápido para que la app
 * caiga al respaldo nativo sin esperar medio minuto.
 */

vi.mock("edge-tts-universal", () => ({
  EdgeTTS: class {
    constructor(public text: string) {}
    // Proveedor colgado: nunca resuelve ni rechaza (como cuando el socket se queda
    // abierto esperando a un endpoint que no contesta).
    synthesize(): Promise<never> {
      return new Promise<never>(() => {});
    }
  },
}));

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", (url: string, init?: RequestInit) => fetchMock(url, init));

import { POST } from "@/app/api/dj/tts/route";

describe("/api/dj/tts con proveedores colgados", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response("Too Many Requests", { status: 429 }));
  });
  afterEach(() => vi.useRealTimers());

  it("responde 500 en el plazo duro en lugar de esperar al proveedor", async () => {
    vi.useFakeTimers();
    const req = new NextRequest("http://onda.local/api/dj/tts", {
      method: "POST",
      body: JSON.stringify({ text: "Probando", voice: "salome" }),
    });
    const pending = POST(req);
    const settled = Promise.race([pending.then(() => "done"), pending.then(() => "done")]);
    await vi.runAllTimersAsync();
    const res = await pending;
    await settled;
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error?: string; fallback?: string };
    expect(body.fallback).toBe("browser-tts");
    expect(body.error).toBeTruthy();
  }, 10_000);
});
