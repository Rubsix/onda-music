/**
 * Síntesis de voz de DJ Livi (servidor).
 *
 * Usa `msedge-tts`, que sintetiza a través de `api.msedgeservices.com`, el
 * host por el que Edge mismo habla hoy. El antiguo
 * `speech.platform.bing.com/.../edge/v1` (el que usaba `edge-tts-universal`)
 * responde **403** desde el 12 de octubre de 2026, y por eso Livi se quedó
 * muda: el WebSocket nunca entregaba audio.
 *
 * Además de cambiar de host, aquí todo tiene límite de tiempo: conexión,
 * síntesis y un plazo duro por petición. Antes, una falla dejaba la promesa
 * colgada para siempre y `/api/dj/tts` nunca respondía, así que tampoco
 * llegaba a sonar el respaldo del navegador.
 */

import { MsEdgeTTS, OUTPUT_FORMAT, type ProsodyOptions } from "msedge-tts";

export interface LiviVoicePreset {
  id: string;
  label: string;
  /** `ShortName` de la voz neural de Microsoft Edge. */
  voice: string;
  rate: string;
  pitch: string;
}

export const LIVI_VOICE_PRESETS: Record<string, LiviVoicePreset> = {
  salome: {
    id: "salome",
    label: "Salomé · DJ Cálida (Latina)",
    voice: "es-CO-SalomeNeural",
    rate: "+6%",
    pitch: "+2Hz",
  },
  dalia: {
    id: "dalia",
    label: "Dalia · Locutora Radio (México)",
    voice: "es-MX-DaliaNeural",
    rate: "+7%",
    pitch: "+3Hz",
  },
  jorge: {
    id: "jorge",
    label: "Jorge · DJ Urbano (México)",
    voice: "es-MX-JorgeNeural",
    rate: "+5%",
    pitch: "+1Hz",
  },
  elena: {
    id: "elena",
    label: "Elena · Vibra Nocturna (Argentina)",
    voice: "es-AR-ElenaNeural",
    rate: "+5%",
    pitch: "+2Hz",
  },
  ximena: {
    id: "ximena",
    label: "Ximena · Estudio (España)",
    voice: "es-ES-XimenaNeural",
    rate: "+6%",
    pitch: "+2Hz",
  },
  ava: {
    id: "ava",
    label: "Ava · Natural y expresiva",
    voice: "en-US-AvaMultilingualNeural",
    rate: "+4%",
    pitch: "+0Hz",
  },
  emma: {
    id: "emma",
    label: "Emma · Alegre y conversacional",
    voice: "en-US-EmmaMultilingualNeural",
    rate: "+4%",
    pitch: "+0Hz",
  },
  andrew: {
    id: "andrew",
    label: "Andrew · Cálido y seguro",
    voice: "en-US-AndrewMultilingualNeural",
    rate: "+3%",
    pitch: "+0Hz",
  },
  brian: {
    id: "brian",
    label: "Brian · Relajado y casual",
    voice: "en-US-BrianMultilingualNeural",
    rate: "+3%",
    pitch: "+0Hz",
  },
  thalita: {
    id: "thalita",
    label: "Thalita · Amigable",
    voice: "pt-BR-ThalitaMultilingualNeural",
    rate: "+3%",
    pitch: "+0Hz",
  },
};

export const DEFAULT_LIVI_VOICE = "salome";

/** Largo máximo que aceptamos para una cuña de locutor. */
export const LIVI_MAX_TEXT_CHARS = 520;

/** Un MP3 de menos de esto es silencio: no sirve para reproducir. */
const MIN_AUDIO_BYTES = 256;

/** Plazos (ms). Ninguno puede dejar la petición colgada. */
const CONNECTION_TIMEOUT_MS = 8_000;
const SYNTHESIS_IDLE_TIMEOUT_MS = 15_000;
const HARD_DEADLINE_MS = 20_000;

export class LiviTtsError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = "LiviTtsError";
  }
}

export function resolveLiviVoice(presetKey?: string | null): LiviVoicePreset {
  const fallback = LIVI_VOICE_PRESETS[DEFAULT_LIVI_VOICE];
  if (!presetKey) return fallback;
  return LIVI_VOICE_PRESETS[presetKey] ?? fallback;
}

/** Limpia markdown, símbolos y pronuncia siglas musicalmente en español. */
export function cleanTextForNeuralSpeech(raw: string): string {
  return raw
    .replace(/\*\*/g, "")
    .replace(/[*_#`~<>]/g, "")
    .replace(/[«»"']/g, "")
    .replace(/[\u2190-\u21FF\u2300-\u27BF\u2B00-\u2BFF\uFE0F\u200D]/g, "")
    .replace(/[🎧🌧☔🚗⚡☕💔🎉🌅🎲✨🎤🎸🔀😊💜📻🔥]/g, "")
    .replace(/\bDJ\s+Livi\b/gi, "Diyei Lívi")
    .replace(/\bLivi\b/gi, "Lívi")
    .replace(/\bDJ\b/gi, "diyei")
    .replace(/\bThe\s+Weeknd\b/gi, "De Wíkend")
    .replace(/\bLo-?Fi\b/gi, "lóu fai")
    .replace(/\bR&B\b/gi, "ar and bi")
    .replace(/\bK-?Pop\b/gi, "kei pop")
    .replace(/\bSynthwave\b/gi, "síntweiv")
    .replace(/\bChill\b/gi, "chil")
    .replace(/\bHype\b/gi, "jaip")
    .replace(/\bMood\b/gi, "mud")
    .replace(/\bPlaylist\b/gi, "pléilist")
    .replace(/&/g, " y ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LIVI_MAX_TEXT_CHARS);
}

/**
 * El texto va dentro de un `<speak>` de SSML: si queda un `&` o un `<` suelto
 * el servicio responde un error de XML en vez de audio.
 */
function escapeForSsml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Cache en memoria de cuñas ya sintetizadas (mismo proceso serverless). */
const audioCache = new Map<string, Buffer>();
const MAX_CACHE_ENTRIES = 120;

function cacheGet(key: string): Buffer | undefined {
  const hit = audioCache.get(key);
  if (hit) {
    // Reinsertar para que el borrado por tamaño respete el uso reciente.
    audioCache.delete(key);
    audioCache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, buf: Buffer): void {
  if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = audioCache.keys().next().value;
    if (oldest !== undefined) audioCache.delete(oldest);
  }
  audioCache.set(key, buf);
}

export function clearLiviTtsCache(): void {
  audioCache.clear();
}

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  await new Promise<void>((resolve, reject) => {
    stream.on("data", (chunk: Uint8Array | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    });
    stream.on("end", resolve);
    stream.on("error", reject);
  });
  return Buffer.concat(chunks);
}

async function synthesizeOnce(clean: string, preset: LiviVoicePreset): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: CONNECTION_TIMEOUT_MS,
    synthesisTimeoutMs: SYNTHESIS_IDLE_TIMEOUT_MS,
  });

  const prosody: ProsodyOptions = {
    rate: preset.rate,
    pitch: preset.pitch,
    volume: "+0%",
  };

  try {
    await tts.setMetadata(preset.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
      sentenceBoundaryEnabled: false,
      wordBoundaryEnabled: false,
    });

    const { audioStream } = tts.toStream(escapeForSsml(clean), prosody);

    const buf = await Promise.race<Buffer>([
      readStream(audioStream),
      new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(
            new LiviTtsError(
              `La síntesis superó los ${HARD_DEADLINE_MS} ms`,
            ),
          );
        }, HARD_DEADLINE_MS);
        // No debe mantener vivo el proceso serverless una vez resuelto.
        timer.unref?.();
      }),
    ]);

    if (buf.length <= MIN_AUDIO_BYTES) {
      throw new LiviTtsError("El servicio de voz devolvió un audio vacío");
    }
    return buf;
  } finally {
    try {
      tts.close();
    } catch {
      /* la conexión ya se cerró sola */
    }
  }
}

/**
 * Sintetiza una cuña de DJ Livi y devuelve el MP3.
 * Lanza `LiviTtsError` si ningún intento produjo audio: el cliente usa eso
 * para caer en la voz del navegador en vez de quedarse en silencio.
 */
export async function synthesizeLiviSpeech(
  text: string,
  presetKey?: string | null,
): Promise<Buffer> {
  const clean = cleanTextForNeuralSpeech(text ?? "");
  if (!clean) throw new LiviTtsError("Texto vacío", false);

  // Intento 1: la voz pedida. Intento 2: la voz por defecto, por si la
  // elegida dejó de existir en el catálogo de Microsoft.
  const requested = resolveLiviVoice(presetKey);
  const fallback = resolveLiviVoice(DEFAULT_LIVI_VOICE);
  const attempts = requested.id === fallback.id ? [requested] : [requested, fallback];

  const cached = cacheGet(`${requested.id}|${clean}`);
  if (cached) return cached;

  let lastError: Error = new LiviTtsError("No se pudo sintetizar la voz");
  const deadline = Date.now() + HARD_DEADLINE_MS;
  for (const preset of attempts) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const buf = await Promise.race([
        synthesizeOnce(clean, preset),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new LiviTtsError(`La síntesis superó los ${HARD_DEADLINE_MS} ms`)),
            remainingMs,
          );
          timer.unref?.();
        }),
      ]);
      cacheSet(`${preset.id}|${clean}`, buf);
      return buf;
    } catch (e) {
      lastError = e instanceof Error ? e : new LiviTtsError(String(e));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw new LiviTtsError(`No se pudo sintetizar la voz: ${lastError.message}`);
}
