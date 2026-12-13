import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Contrato HTTP de la voz de DJ Livi. El detalle que arregla el bug: cuando el
 * proveedor de voz falla la ruta responde **502** con `fallback: browser-tts`,
 * y no un 500 opaco ni una petición colgada, para que el cliente pueda hablar
 * con la voz del navegador.
 */
const ttsMocks = vi.hoisted(() => ({ synthesizeLiviSpeech: vi.fn() }));

vi.mock("@/lib/dj-tts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dj-tts")>();
  return { ...actual, synthesizeLiviSpeech: ttsMocks.synthesizeLiviSpeech };
});

import { GET, POST } from "./route";
import { LiviTtsError } from "@/lib/dj-tts";

const mp3 = Buffer.alloc(1024, 9);

function get(url: string): NextRequest {
  return new NextRequest(new URL(url, "https://onda.example"));
}

function post(body: unknown): NextRequest {
  return new NextRequest("https://onda.example/api/dj/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  ttsMocks.synthesizeLiviSpeech.mockReset();
});

describe("POST /api/dj/tts", () => {
  it("devuelve el MP3 con el tipo de contenido correcto", async () => {
    ttsMocks.synthesizeLiviSpeech.mockResolvedValue(mp3);
    const res = await POST(post({ text: "¡Hola! Soy Lívi.", voice: "dalia" }));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(res.headers.get("Content-Length")).toBe("1024");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(Buffer.from(await res.arrayBuffer()).equals(mp3)).toBe(true);
    expect(ttsMocks.synthesizeLiviSpeech).toHaveBeenCalledWith("¡Hola! Soy Lívi.", "dalia");
  });

  it("responde 502 con respaldo cuando el proveedor de voz falla", async () => {
    ttsMocks.synthesizeLiviSpeech.mockRejectedValue(
      new LiviTtsError("No se pudo sintetizar la voz: Unexpected server response: 403"),
    );
    const res = await POST(post({ text: "hola", voice: "salome" }));
    const data = (await res.json()) as { error: string; fallback: string };

    expect(res.status).toBe(502);
    expect(data.fallback).toBe("browser-tts");
    expect(data.error).toContain("403");
  });

  it("responde 400 (no reintentable) cuando el texto viene vacío", async () => {
    ttsMocks.synthesizeLiviSpeech.mockRejectedValue(new LiviTtsError("Texto vacío", false));
    const res = await POST(post({ text: "   " }));

    expect(res.status).toBe(400);
    expect(((await res.json()) as { fallback: string }).fallback).toBe("browser-tts");
  });

  it("no explota si el cuerpo no es JSON válido", async () => {
    ttsMocks.synthesizeLiviSpeech.mockResolvedValue(mp3);
    const res = await POST(
      new NextRequest("https://onda.example/api/dj/tts", {
        method: "POST",
        body: "no soy json",
      }),
    );
    expect(res.status).toBe(200);
    expect(ttsMocks.synthesizeLiviSpeech).toHaveBeenCalledWith("", null);
  });
});

describe("GET /api/dj/tts", () => {
  it("sintetiza desde la query y permite cachear", async () => {
    ttsMocks.synthesizeLiviSpeech.mockResolvedValue(mp3);
    const res = await GET(get("/api/dj/tts?text=Hola&voice=jorge"));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(res.headers.get("Cache-Control")).toContain("public");
    expect(ttsMocks.synthesizeLiviSpeech).toHaveBeenCalledWith("Hola", "jorge");
  });

  it("usa la voz por defecto si no viene en la query", async () => {
    ttsMocks.synthesizeLiviSpeech.mockResolvedValue(mp3);
    await GET(get("/api/dj/tts?text=Hola"));
    expect(ttsMocks.synthesizeLiviSpeech).toHaveBeenCalledWith("Hola", undefined);
  });

  it("devuelve 502 si la síntesis falla", async () => {
    ttsMocks.synthesizeLiviSpeech.mockRejectedValue(new LiviTtsError("sin audio"));
    const res = await GET(get("/api/dj/tts?text=Hola"));
    expect(res.status).toBe(502);
  });
});
