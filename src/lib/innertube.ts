/**
 * Innertube directo (sin Piped): petición al player de YouTube y selección de
 * audio. Compartido por cliente (navegador → youtubei) y servidor (ruta).
 * Clientes copiados exactos de yt-dlp (contexto + UA + headers por cliente).
 */

const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/** Cliente Innertube copiado exacto de yt-dlp: contexto + UA + headers + host. */
export interface InnertubeClient {
  name: string;
  host: string;
  clientId: number;
  version: string;
  httpUa: string;
  context: unknown;
}

export function androidClient(): InnertubeClient {
  const version = "21.26.364";
  const ua = `com.google.android.youtube/${version} (Linux; U; Android 11) gzip`;
  return {
    name: "android",
    host: "www.youtube.com",
    clientId: 3,
    version,
    httpUa: ua,
    context: {
      client: {
        clientName: "ANDROID",
        clientVersion: version,
        androidSdkVersion: 30,
        userAgent: ua,
        osName: "Android",
        osVersion: "11",
      },
    },
  };
}

export function tvClient(): InnertubeClient {
  const version = "7.20260707.07.00";
  const ua =
    "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)";
  return {
    name: "tv",
    host: "www.youtube.com",
    clientId: 7,
    version,
    httpUa: ua,
    context: { client: { clientName: "TVHTML5", clientVersion: version, userAgent: ua } },
  };
}

export function tvdClient(): InnertubeClient {
  const version = "5.20260707";
  const ua = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";
  return {
    name: "tvd",
    host: "www.youtube.com",
    clientId: 7,
    version,
    httpUa: ua,
    context: { client: { clientName: "TVHTML5", clientVersion: version, userAgent: ua } },
  };
}

export function embeddedClient(): InnertubeClient {
  const version = "2.20260708.00.00";
  const ua =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Safari/605.1.15,gzip(gfe)";
  return {
    name: "emb",
    host: "www.youtube.com",
    clientId: 56,
    version,
    httpUa: ua,
    context: {
      client: { clientName: "WEB_EMBEDDED_PLAYER", clientVersion: version, userAgent: ua },
    },
  };
}

export function remixClient(): InnertubeClient {
  const version = "1.20260707.12.00";
  return {
    name: "rem",
    host: "music.youtube.com",
    clientId: 67,
    version,
    httpUa: CHROME_UA,
    context: { client: { clientName: "WEB_REMIX", clientVersion: version } },
  };
}

export function webClient(version: string): InnertubeClient {
  return {
    name: "web",
    host: "www.youtube.com",
    clientId: 1,
    version,
    httpUa: CHROME_UA,
    context: { client: { clientName: "WEB", clientVersion: version } },
  };
}

export function visClient(): InnertubeClient {
  const version = "1.02";
  const ua =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
  return {
    name: "vis",
    host: "www.youtube.com",
    clientId: 101,
    version,
    httpUa: ua,
    context: {
      client: {
        clientName: "VISIONOS",
        clientVersion: version,
        deviceMake: "Apple",
        deviceModel: "RealityDevice17,1",
        userAgent: ua,
        osName: "visionOS",
        osVersion: "26.5.23O471",
      },
    },
  };
}

export async function playerRequest(
  videoId: string,
  client: InnertubeClient,
  timeoutMs: number,
  asTextPlain: boolean,
  sts: string | null = null,
  poToken: string | null = null,
  visitorData: string | null = null,
  /** Sesión de YouTube (solo servidor): cabeceras ya firmadas por youtubeAuthHeaders. */
  authHeaders: Record<string, string> | null = null,
): Promise<unknown> {
  const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
  // Nota: User-Agent es "forbidden header" en navegadores (se ignora); en Node sí se envía.
  // Los X-* solo van en servidor (en navegador dispararían preflight CORS).
  const headers: Record<string, string> = {
    "Content-Type": asTextPlain ? "text/plain" : "application/json",
    "User-Agent": client.httpUa,
    ...(asTextPlain
      ? {}
      : {
          "X-YouTube-Client-Name": String(client.clientId),
          "X-YouTube-Client-Version": client.version,
          "X-Origin": `https://${client.host}`,
        }),
    ...(asTextPlain || !visitorData ? {} : { "X-Goog-Visitor-Id": visitorData }),
    ...(asTextPlain || !authHeaders ? {} : authHeaders),
  };
  const baseContext = client.context as { client?: Record<string, unknown> };
  const body: Record<string, unknown> = {
    context: visitorData
      ? { ...baseContext, client: { ...baseContext.client, visitorData } }
      : client.context,
    videoId,
    racyCheckOk: true,
    contentCheckOk: true,
    ...(poToken ? { serviceIntegrityDimensions: { poToken } } : {}),
    playbackContext: {
      contentPlaybackContext: {
        html5Preference: "HTML5_PREF_WANTS",
        ...(sts ? { signatureTimestamp: sts } : {}),
      },
    },
  };
  const res = await fetch(
    `https://${client.host}/youtubei/v1/player?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
  });
  if (!res.ok) throw new Error(`player http${res.status}`);
  return res.json();
}

interface InnertubeFormat {
  mimeType?: string;
  codec?: string;
  bitrate?: number;
  averageBitrate?: number;
  url?: string;
  signatureCipher?: string;
  cipher?: string;
}

export interface InnertubeAudio {
  kind: "url" | "cipher";
  url?: string;
  cipher?: string;
  mime: string;
}

import { selectQualityStream, type DownloadQuality } from "@/lib/download-quality";

export function pickAudio(data: unknown, quality?: DownloadQuality): { status: string; reason: string; audio: InnertubeAudio | null } {
  const d = data as {
    playabilityStatus?: { status?: string; reason?: string };
    streamingData?: { adaptiveFormats?: InnertubeFormat[]; formats?: InnertubeFormat[] };
  } | null;
  const status = d?.playabilityStatus?.status ?? "MISSING";
  const psReason = d?.playabilityStatus?.reason;
  const reason = typeof psReason === "string" ? psReason.slice(0, 80) : "";
  if (status !== "OK") return { status, reason, audio: null };
  const all = [...(d?.streamingData?.adaptiveFormats ?? []), ...(d?.streamingData?.formats ?? [])];
  if (quality !== undefined) {
    // Calidad de descarga elegida por la persona (histórico de la app nativa).
    const audioOnly = all.filter((format) => format?.mimeType?.startsWith("audio/"));
    const direct = audioOnly.filter((format) => typeof format.url === "string" && format.url.startsWith("https://"));
    const picked = selectQualityStream(direct, quality);
    if (picked?.mimeType) return { status, reason, audio: { kind: "url", url: picked.url as string, mime: picked.mimeType } };
    const cipher = audioOnly.filter((format) => {
      const value = format.signatureCipher ?? format.cipher;
      return typeof value === "string" && value.length > 0;
    });
    const pickedCipher = selectQualityStream(cipher, quality);
    const cipherValue = pickedCipher?.signatureCipher ?? pickedCipher?.cipher;
    if (cipherValue) return { status, reason, audio: { kind: "cipher", cipher: cipherValue, mime: pickedCipher?.mimeType ?? "" } };
    return { status, reason, audio: null };
  }
  let bestUrl: InnertubeAudio | null = null;
  let bestUrlScore = -1;
  let bestCipher: InnertubeAudio | null = null;
  let bestCipherScore = -1;
  for (const f of all) {
    if (!f?.mimeType?.startsWith("audio/")) continue;
    const sig = `${f.codec ?? ""} ${f.mimeType ?? ""}`.toLowerCase();
    const fmt =
      sig.includes("mp4a") || sig.includes("m4a") || sig.includes("aac") || sig.includes("mp4")
        ? 2
        : sig.includes("opus") || sig.includes("webm") || sig.includes("ogg")
          ? 1
          : 0;
    const score = fmt * 10_000_000 + (f.bitrate ?? f.averageBitrate ?? 0);
    if (typeof f.url === "string" && f.url.startsWith("https://")) {
      if (score > bestUrlScore) {
        bestUrlScore = score;
        bestUrl = { kind: "url", url: f.url, mime: f.mimeType };
      }
    } else {
      const sc = f.signatureCipher ?? f.cipher;
      if (typeof sc === "string" && sc.length > 0 && score > bestCipherScore) {
        bestCipherScore = score;
        bestCipher = { kind: "cipher", cipher: sc, mime: f.mimeType ?? "" };
      }
    }
  }
  if (bestUrl) return { status, reason, audio: bestUrl };
  if (bestCipher) return { status, reason, audio: bestCipher };
  return { status, reason, audio: null };
}
