/**
 * Identidad anónima de YouTube (`visitorData`) para pedir audio desde el servidor.
 *
 * Sin ella, el cliente VISIONOS recibe «confirma que no eres un bot». Además, YouTube asigna a
 * algunas identidades enlaces que se cortan tras el principio: por eso se puede descartar una y
 * pedir otra. Es el mismo criterio que `YoutubeExtractor.withWorkingIdentity` en Android.
 */

import type { InnertubeClient } from "@/lib/innertube";

const VISITOR_TTL_MS = 3600_000;
let saved: { client: string; data: string; at: number } | null = null;

/** Identidad vigente para ese cliente, o null si no se pudo obtener (la petición sigue sin ella). */
export async function visitorDataFor(client: InnertubeClient, now = Date.now()): Promise<string | null> {
  const key = `${client.clientId}|${client.version}`;
  if (saved && saved.client === key && now - saved.at < VISITOR_TTL_MS) return saved.data;
  try {
    const res = await fetch(`https://${client.host}/youtubei/v1/visitor_id?prettyPrint=false`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": client.httpUa,
        "X-YouTube-Client-Name": String(client.clientId),
        "X-YouTube-Client-Version": client.version,
      },
      body: JSON.stringify({ context: client.context }),
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { responseContext?: { visitorData?: unknown } };
    const data = body.responseContext?.visitorData;
    if (typeof data !== "string" || !data) return null;
    saved = { client: key, data, at: now };
    return data;
  } catch {
    return null;
  }
}

/** Suelta esa identidad, salvo que otra petición ya la haya cambiado. */
export function forgetVisitorData(data: string | null): void {
  if (data && saved?.data === data) saved = null;
}
