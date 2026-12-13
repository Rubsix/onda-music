import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * La voz de DJ Livi se rompió cuando `speech.platform.bing.com` empezó a
 * responder 403 en el WebSocket de síntesis: la librería vieja nunca entregaba
 * audio y la petición quedaba colgada. Estos tests fijan el comportamiento
 * nuevo: audio cuando el servicio responde, y error (no cuelgue) cuando no.
 */
const msedgeMocks = vi.hoisted(() => ({ MsEdgeTTS: vi.fn() }));

vi.mock("msedge-tts", () => ({
  MsEdgeTTS: msedgeMocks.MsEdgeTTS,
  OUTPUT_FORMAT: {
    AUDIO_24KHZ_48KBITRATE_MONO_MP3: "audio-24khz-48kbitrate-mono-mp3",
  },
}));

import {
  clearLiviTtsCache,
  cleanTextForNeuralSpeech,
  DEFAULT_LIVI_VOICE,
  LiviTtsError,
  resolveLiviVoice,
  synthesizeLiviSpeech,
} from "@/lib/dj-tts";

type Scripted = {
  voice: string;
  chunks: Buffer[];
  failStream?: Error;
  neverEnds?: boolean;
};

let script: Scripted[] = [];
const opened: {
  voice: string;
  text: string;
  closed: number;
  prosody?: { rate?: string; pitch?: string; volume?: string };
}[] = [];

/** MP3 "de verdad": por encima del umbral de silencio. */
const realAudio = () => [Buffer.alloc(400, 7)];

function installMock(): void {
  msedgeMocks.MsEdgeTTS.mockImplementation(function (this: Record<string, unknown>) {
    let myVoice = "";
    let closed = false;
    return {
      setMetadata: vi.fn(async (voice: string) => {
        myVoice = voice;
      }),
      toStream: vi.fn((text: string, prosody?: { rate?: string; pitch?: string; volume?: string }) => {
        const step = script.shift() ?? { voice: myVoice, chunks: realAudio() };
        // Registramos voz y prosodia que recibió la síntesis.
        opened.push({ voice: myVoice, text, closed: 0, prosody });
        const stream = step.neverEnds
          ? new Readable({ read: () => {} })
          : Readable.from(step.chunks as unknown as Buffer[]);
        if (step.failStream) {
          queueMicrotask(() => stream.destroy(step.failStream));
        }
        return { audioStream: stream, metadataStream: null };
      }),
      close: vi.fn(() => {
        if (!closed) {
          closed = true;
          const last = opened[opened.length - 1];
          if (last) last.closed++;
        }
      }),
    };
  });
}

beforeEach(() => {
  clearLiviTtsCache();
  script = [];
  opened.length = 0;
  installMock();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("cleanTextForNeuralSpeech", () => {
  it("mantiene la fonética de locutor que ya usaba Livi", () => {
    expect(cleanTextForNeuralSpeech("Hola **Rubsix**, suena DJ Livi con Lo-Fi y R&B"))
      .toBe("Hola Rubsix, suena Diyei Lívi con lóu fai y ar and bi");
  });

  it("no deja `&` ni `<>` sueltos que rompan el SSML", () => {
    const clean = cleanTextForNeuralSpeech("Rock & Roll <3 > fiesta");
    expect(clean).not.toContain("&");
    expect(clean).not.toContain("<");
    expect(clean).not.toContain(">");
  });

  it("devuelve vacío para texto sin contenido", () => {
    expect(cleanTextForNeuralSpeech("   ***  ")).toBe("");
  });
});

describe("resolveLiviVoice", () => {
  it("cae en la voz por defecto si el id no existe", () => {
    expect(resolveLiviVoice("inventada").id).toBe(DEFAULT_LIVI_VOICE);
    expect(resolveLiviVoice(undefined).id).toBe(DEFAULT_LIVI_VOICE);
  });
});

describe("synthesizeLiviSpeech", () => {
  it("devuelve el MP3 del servicio de voz", async () => {
    script.push({ voice: "es-MX-DaliaNeural", chunks: realAudio() });
    const buf = await synthesizeLiviSpeech("¡Sale! Ahí viene tu sesión.", "dalia");
    expect(buf.length).toBe(400);
    expect(opened[0].text).toBe("¡Sale! Ahí viene tu sesión.");
    expect(opened[0].closed).toBe(1); // la conexión se cierra siempre
  });

  it("usa una locución neural más pausada para que las frases se entiendan mejor", async () => {
    await synthesizeLiviSpeech("Hola, vamos a poner algo para esta tarde.", "salome");

    expect(opened[0].prosody).toMatchObject({ rate: "+6%", pitch: "+2Hz" });
  });

  it("sirve la segunda llamada desde caché, sin abrir otro WebSocket", async () => {
    script.push({ voice: "es-CO-SalomeNeural", chunks: realAudio() });
    await synthesizeLiviSpeech("Cuña repetida", "salome");
    const second = await synthesizeLiviSpeech("Cuña repetida", "salome");
    expect(second.length).toBe(400);
    expect(opened).toHaveLength(1);
  });

  it("rechaza audio vacío en vez de mandar silencio al reproductor", async () => {
    script.push({ voice: "x", chunks: [Buffer.alloc(10, 0)] });
    await expect(synthesizeLiviSpeech("hola", "salome")).rejects.toThrow(LiviTtsError);
  });

  it("rechaza con error marcado como reintentable cuando el servicio falla", async () => {
    const upstream = new Error("Unexpected server response: 403");
    script.push({ voice: "x", chunks: [], failStream: upstream });
    await expect(synthesizeLiviSpeech("hola", "salome")).rejects.toMatchObject({
      name: "LiviTtsError",
      retryable: true,
    });
  });

  it("reintenta con la voz por defecto si la voz pedida falla", async () => {
    script.push(
      { voice: "es-AR-ElenaNeural", chunks: [], failStream: new Error("voz retirada") },
      { voice: "es-CO-SalomeNeural", chunks: realAudio() },
    );
    const buf = await synthesizeLiviSpeech("Elena se cayó", "elena");
    expect(buf.length).toBe(400);
    expect(opened.map((o) => o.voice)).toEqual(["es-AR-ElenaNeural", "es-CO-SalomeNeural"]);
  });

  it("no se queda colgado si el stream nunca termina", async () => {
    vi.useFakeTimers();
    script.push({ voice: "x", chunks: [], neverEnds: true });
    const pending = synthesizeLiviSpeech("hola", "salome");
    // El plazo duro debe cortar la espera aunque Microsoft no mande nada.
    await expect(
      Promise.race([
        pending.then(
          () => "resuelto",
          (e: Error) => e.message,
        ),
        vi.advanceTimersByTimeAsync(25_000).then(() => "sin cortar"),
      ]),
    ).resolves.toContain("ms");
  });

  it("marca como no reintentable el texto vacío", async () => {
    await expect(synthesizeLiviSpeech("   ", "salome")).rejects.toMatchObject({
      retryable: false,
    });
  });
});
