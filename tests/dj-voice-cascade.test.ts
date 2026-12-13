// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Cascada de voz del DJ con fallos reales: la neural del servidor cae →
 * la voz del sistema habla → informa el respaldo, con los
 * avisos visibles que antes se tragaba el `catch` silencioso.
 */

const apiFetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
const speakLivi = vi.fn<(o: { text: string; voice?: string }) => Promise<void>>();
const playLiviNeuralAudio = vi.fn<(o: { base64: string }) => Promise<void>>();

vi.mock("@/lib/backend", () => ({
  apiFetch: (path: string, init?: RequestInit) => apiFetch(path, init),
  getBackendUrl: () => "https://spotv3.vercel.app",
}));
vi.mock("@/lib/native", () => ({
  isAndroid: () => true,
  Onda: {
    speakLivi: (o: { text: string; voice?: string }) => speakLivi(o),
    playLiviNeuralAudio: (o: { base64: string }) => playLiviNeuralAudio(o),
    stopLiviSpeech: vi.fn().mockResolvedValue(undefined),
  },
}));

async function freshDj() {
  vi.resetModules();
  return import("@/components/DjLivi");
}

describe("cascada de voz de DJ Livi ante fallos", () => {
  beforeEach(() => {
    window.localStorage.clear();
    apiFetch.mockReset();
    speakLivi.mockReset();
    playLiviNeuralAudio.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it("un motor nativo guardado no bloquea neural; ante HTTP 500 usa TTS Android", async () => {
    window.localStorage.setItem("onda.dj_engine", "native");
    apiFetch.mockResolvedValue(new Response("tier not", { status: 500 }));
    speakLivi.mockResolvedValue(undefined);
    const dj = await freshDj();
    const flash = vi.fn<(message: string) => void>();
    dj.setLiviSpeechIssueNotifier(flash);

    const engine = await dj.speakLiviSpanish("Hola desde el DJ");
    expect(engine).toBe("native");
    expect(apiFetch).toHaveBeenCalledOnce();
    expect(speakLivi).toHaveBeenCalledWith(expect.objectContaining({ text: "Hola desde el DJ" }));
    expect(flash).toHaveBeenCalledWith(expect.stringContaining("voz del sistema"));
    expect(window.localStorage.getItem("onda.dj_engine")).toBeNull();
  });

  it("un fallback nativo aprendido no impide volver a intentar la voz neural", async () => {
    window.localStorage.setItem("onda.dj_engine", "native");
    apiFetch.mockResolvedValue(new Response(new Uint8Array(600).fill(7), {
      headers: { "Content-Type": "audio/mpeg" },
    }));
    playLiviNeuralAudio.mockResolvedValue(undefined);
    const dj = await freshDj();

    const engine = await dj.speakLiviSpanish("Otra frase");
    expect(engine).toBe("neural");
    expect(apiFetch).toHaveBeenCalledOnce();
    expect(playLiviNeuralAudio).toHaveBeenCalledWith({ base64: expect.any(String) });
    expect(speakLivi).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("onda.dj_engine")).toBeNull();
  });

  it("todo caído (sin red y sin sistema TTS, sin speechSynthesis) → «none» con aviso", async () => {
    apiFetch.mockRejectedValue(new Error("fetch failed"));
    speakLivi.mockRejectedValue(new Error("La voz del sistema no pudo hablar."));
    const dj = await freshDj();
    const flash = vi.fn<(message: string) => void>();
    dj.setLiviSpeechIssueNotifier(flash);

    const engine = await dj.speakLiviSpanish("Probando");
    expect(engine).toBe("none");
    expect(flash).toHaveBeenCalledWith(expect.stringContaining("no está disponible"));
  });

  it("voz desactivada: no habla ni persiste nada", async () => {
    const dj = await freshDj();
    const engine = await dj.speakLiviSpanish("Ho la", false);
    expect(engine).toBe("none");
    expect(apiFetch).not.toHaveBeenCalled();
    expect(speakLivi).not.toHaveBeenCalled();
  });
});
