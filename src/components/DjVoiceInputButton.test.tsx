import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nativeMock = vi.hoisted(() => ({
  isAndroid: vi.fn(() => false),
  Onda: { recognizeSpeech: vi.fn() },
}));
vi.mock("@/lib/native", () => nativeMock);

import DjVoiceInputButton from "@/components/DjVoiceInputButton";

type FakeResult = { isFinal?: boolean; 0: { transcript: string }; length: number };
type FakeRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: FakeResult[]; resultIndex: number }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
};

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let instances: FakeRecognition[];

function installBrowserRecognition(): void {
  Object.defineProperty(window, "SpeechRecognition", {
    configurable: true,
    value: class {
      lang = "";
      continuous = false;
      interimResults = true;
      maxAlternatives = 1;
      onresult: FakeRecognition["onresult"] = null;
      onerror: FakeRecognition["onerror"] = null;
      onend: FakeRecognition["onend"] = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();
      constructor() {
        instances.push(this as unknown as FakeRecognition);
      }
    },
  });
}

describe("entrada de voz de DJ Livi", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    instances = [];
    nativeMock.isAndroid.mockReset().mockReturnValue(false);
    nativeMock.Onda.recognizeSpeech.mockReset().mockResolvedValue({ transcript: "", cancelled: true });
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: undefined });
    Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value: undefined });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("reconoce en español colombiano y envía la transcripción al chat", async () => {
    installBrowserRecognition();
    const onTranscript = vi.fn();
    await act(async () => root.render(<DjVoiceInputButton onTranscript={onTranscript} />));

    await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());
    expect(instances).toHaveLength(1);
    expect(instances[0].lang).toBe("es-CO");
    expect(instances[0].continuous).toBe(false);
    expect(instances[0].start).toHaveBeenCalledOnce();

    await act(async () => instances[0].onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "Pon salsa de Grupo Niche" }, length: 1 }],
    }));

    expect(onTranscript).toHaveBeenCalledWith("Pon salsa de Grupo Niche");
    expect(host.querySelector('[aria-label="Hablar con DJ Livi"]')).not.toBeNull();
  });

  it("prefiere el reconocimiento del sistema en Android y solicita es-CO", async () => {
    nativeMock.isAndroid.mockReturnValue(true);
    installBrowserRecognition();
    nativeMock.Onda.recognizeSpeech.mockResolvedValue({ transcript: "Pon jazz suave", cancelled: false });
    const onTranscript = vi.fn();
    await act(async () => root.render(<DjVoiceInputButton onTranscript={onTranscript} />));

    await act(async () => {
      host.querySelector<HTMLButtonElement>("button")?.click();
      await Promise.resolve();
    });

    expect(nativeMock.Onda.recognizeSpeech).toHaveBeenCalledWith({ language: "es-CO" });
    expect(instances).toHaveLength(0);
    expect(onTranscript).toHaveBeenCalledWith("Pon jazz suave");
  });

  it("explica cuando el navegador no ofrece reconocimiento de voz", async () => {
    const onTranscript = vi.fn();
    await act(async () => root.render(<DjVoiceInputButton onTranscript={onTranscript} />));
    await act(async () => host.querySelector<HTMLButtonElement>("button")?.click());

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("no permite el reconocimiento de voz");
    expect(onTranscript).not.toHaveBeenCalled();
  });

  it("traduce el rechazo del permiso de Android a una instrucción clara", async () => {
    nativeMock.isAndroid.mockReturnValue(true);
    nativeMock.Onda.recognizeSpeech.mockRejectedValue({ code: "MICROPHONE_PERMISSION_DENIED" });
    await act(async () => root.render(<DjVoiceInputButton onTranscript={vi.fn()} />));
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button")?.click();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Activa el permiso de micrófono");
  });
});
