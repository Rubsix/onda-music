import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeMock = vi.hoisted(() => ({
  isAndroid: vi.fn(() => false),
  Onda: {
    speakLivi: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    playLiviNeuralAudio: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    stopLiviSpeech: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  },
}));
type FetchMock = (path: string, init?: RequestInit) => Promise<Response>;
const backendMock = vi.hoisted(() => ({ apiFetch: vi.fn<FetchMock>() }));
vi.mock("@/lib/native", () => nativeMock);
vi.mock("@/lib/backend", () => backendMock);

/**
 * Garantía de cara al usuario: DJ Livi **siempre** tiene voz. Si el servidor
 * no entrega el MP3 neural, se habla con la voz del navegador en vez de
 * quedarse en silencio (que era el síntoma del bug).
 */
import { registerLiviDuck, speakLiviSpanish, stopLiviSpeech } from "@/components/DjLivi";

type Spoken = { text: string; lang?: string; voiceName?: string; rate?: number };

let fetchMock: ReturnType<typeof vi.fn<FetchMock>>;
let spoken: Spoken[] = [];
let lastUtterance: { onend?: () => void; onerror?: () => void } | null = null;
let played: string[] = [];
let throwOnAudioPlay = false;

class FakeAudio {
  src: string;
  volume = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(src: string) {
    this.src = src;
    played.push(src);
  }
  play(): Promise<void> {
    if (throwOnAudioPlay) throw new Error("WebView no pudo iniciar el audio");
    queueMicrotask(() => this.onended?.());
    return Promise.resolve();
  }
  pause(): void {
    /* noop */
  }
}

function neuralOk(mp3 = new Blob([new Uint8Array(600).fill(3)], { type: "audio/mpeg" })) {
  fetchMock.mockResolvedValue({ ok: true, blob: async () => mp3 } as Response);
}

function neuralFails(status = 502) {
  fetchMock.mockResolvedValue({ ok: false, status, blob: async () => new Blob() } as Response);
}

beforeEach(() => {
  spoken = [];
  played = [];
  lastUtterance = null;
  throwOnAudioPlay = false;
  nativeMock.isAndroid.mockReset().mockReturnValue(false);
  nativeMock.Onda.speakLivi.mockReset().mockResolvedValue(undefined);
  nativeMock.Onda.playLiviNeuralAudio.mockReset().mockResolvedValue(undefined);
  nativeMock.Onda.stopLiviSpeech.mockReset().mockResolvedValue(undefined);
  registerLiviDuck(null);
  localStorage.removeItem("onda.dj_engine");
  fetchMock = vi.fn<FetchMock>();
  backendMock.apiFetch.mockReset();
  backendMock.apiFetch.mockImplementation((path: string, init?: RequestInit) => fetchMock(path, init));
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(window, "CapacitorWebFetch", { configurable: true, value: fetchMock });
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      lang?: string;
      rate?: number;
      voice?: { name: string; lang: string };
      onend?: () => void;
      onerror?: () => void;
      constructor(text: string) {
        this.text = text;
        lastUtterance = this as unknown as { onend?: () => void; onerror?: () => void };
      }
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      getVoices: () => [
        { name: "Microsoft Jorge", lang: "es-MX" },
        { name: "Google español", lang: "es-ES" },
        { name: "Samantha", lang: "en-US" },
      ],
      speak: (u: Spoken & { voice?: { name: string } }) => {
        spoken.push({ text: u.text, lang: u.lang, voiceName: u.voice?.name, rate: u.rate });
        queueMicrotask(() => lastUtterance?.onend?.());
      },
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});

afterEach(() => {
  stopLiviSpeech();
  registerLiviDuck(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("speakLiviSpanish", () => {
  it("usa la voz neural cuando el servidor responde", async () => {
    neuralOk();
    await speakLiviSpanish("¡Sale! Ahí viene tu sesión.", true, "dalia");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/dj/tts");
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      text: "¡Sale! Ahí viene tu sesión.",
      voice: "dalia",
    });
    expect(played).toHaveLength(1);
    expect(spoken).toHaveLength(0);
  });

  it("habla con la voz del navegador si el servidor responde 502", async () => {
    neuralFails(502);
    await speakLiviSpanish("Hola Rubsix, qué bueno tenerte por aquí.", true, "salome");

    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe("Hola Rubsix, qué bueno tenerte por aquí.");
    expect(spoken[0].lang?.startsWith("es")).toBe(true);
    expect(spoken[0].rate).toBe(1.0);
  });

  it("habla con la voz del navegador si la petición se corta", async () => {
    fetchMock.mockRejectedValue(new Error("AbortError"));
    await speakLiviSpanish("Se cayó la red.", true, "elena");

    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe("Se cayó la red.");
  });

  it("trata un MP3 vacío como fallo y usa el respaldo", async () => {
    neuralOk(new Blob([new Uint8Array(10)], { type: "audio/mpeg" }));
    await speakLiviSpanish("Audio vacío.", true, "salome");

    expect(spoken).toHaveLength(1);
  });

  it("prefiere una voz masculina del navegador para la voz Jorge", async () => {
    neuralFails();
    await speakLiviSpanish("Jorge al micrófono.", true, "jorge");

    expect(spoken[0].voiceName).toBe("Microsoft Jorge");
  });

  it("usa la voz neural elegida en Android aunque la música esté activa y ya hubiera caído a nativa", async () => {
    nativeMock.isAndroid.mockReturnValue(true);
    nativeMock.Onda.playLiviNeuralAudio.mockResolvedValue(undefined);
    localStorage.setItem("onda.dj_engine", "native");
    neuralOk();
    let volume = 0.8;
    const setVolume = vi.fn((next: number) => { volume = next; });
    registerLiviDuck({ get: () => volume, set: setVolume, isPlaying: () => true });

    const engine = await speakLiviSpanish("Seguimos con la siguiente canción.", true, "dalia");

    expect(engine).toBe("neural");
    expect(nativeMock.Onda.speakLivi).not.toHaveBeenCalled();
    expect(nativeMock.Onda.playLiviNeuralAudio).toHaveBeenCalledWith({ base64: expect.any(String) });
    expect(nativeMock.Onda.stopLiviSpeech).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body).voice).toBe("dalia");
    expect(played).toHaveLength(0);
    expect(localStorage.getItem("onda.dj_engine")).toBeNull();
    expect(volume).toBeCloseTo(0.8);
  });

  it("mantiene el TTS nativo como respaldo cuando la neural falla en Android", async () => {
    nativeMock.isAndroid.mockReturnValue(true);
    localStorage.setItem("onda.dj_engine", "native");
    neuralFails(502);
    let volume = 0.8;
    registerLiviDuck({ get: () => volume, set: (next) => { volume = next; }, isPlaying: () => true });

    const engine = await speakLiviSpanish("La voz alternativa falló.", true, "salome");

    expect(engine).toBe("native");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(nativeMock.Onda.speakLivi).toHaveBeenCalledOnce();
    expect(localStorage.getItem("onda.dj_engine")).toBeNull();
    expect(volume).toBeCloseTo(0.8);
  });

  it("restaura el volumen si el audio neural falla al iniciar sincrónicamente", async () => {
    throwOnAudioPlay = true;
    let volume = 0.8;
    const setVolume = vi.fn((next: number) => { volume = next; });
    registerLiviDuck({ get: () => volume, set: setVolume, isPlaying: () => false });
    neuralOk();

    const engine = await speakLiviSpanish("La voz sigue por el navegador.", true, "salome");

    expect(engine).toBe("browser");
    expect(spoken).toHaveLength(1);
    expect(volume).toBeCloseTo(0.8);
  });

  it("no dice nada si la voz está desactivada", async () => {
    neuralOk();
    await speakLiviSpanish("No debería sonar.", false, "salome");

    expect(fetchMock).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(0);
  });
});
