import { NextRequest, NextResponse } from "next/server";
import { AudioLinkCache, audioLinkHeaders, parseAudioLinkRequest, type AudioLinkRequest } from "@/lib/audio-link-cache";
import type { DownloadQuality } from "@/lib/download-quality";
import {
  embeddedClient,
  pickAudio,
  playerRequest,
  remixClient,
  tvClient,
  tvdClient,
  visClient,
  webClient,
  type InnertubeClient,
} from "@/lib/innertube";
import { forgetVisitorData, visitorDataFor } from "@/lib/innertube-visitor";
import { decipherCipher, lastPlayerJsUrl, playerJsUrl, playerSts, shortErr, verifyAudioUrl } from "@/lib/sigdecipher";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { serverYoutubeAuth, serverYoutubeAuthStatus, youtubeAuthHeaders } from "@/lib/youtube-cookies";

export const dynamic = "force-dynamic";

/**
 * GET /api/yt/audio?videoId=<id>[&fresh=1][&quality=low|standard|high] → { url, mime }
 * Extracción Innertube en servidor.
 * Orden: TV → EMBED → TVD → VIS → REMIX → WEB
 * (ANDROID se quitó el 28-dic: responde OK pero sin enlaces de audio.)
 * (primero los clientes sin política PO conocida).
 * v2: descrifra firmas (motor por ejecución) + verifica 1 byte antes de servir.
 * v3: + signatureTimestamp + clientes tvd/vis.
 */
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const cache = new AudioLinkCache<{ url: string; mime: string; via: string }>();
const webVerCache = { at: 0, v: "2.20241201.00.00" };

async function webVersion(): Promise<string> {
  if (Date.now() - webVerCache.at < 24 * 3600_000) return webVerCache.v;
  try {
    const res = await fetch("https://www.youtube.com/embed/dQw4w9WgXcQ", {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/"INNERTUBE_CLIENT_VERSION":"([\d.]+)"/);
      if (m) webVerCache.v = m[1];
    }
  } catch {
    /* respaldo */
  }
  webVerCache.at = Date.now();
  return webVerCache.v;
}

/** Carga perezosa del firmador PO: si el módulo no carga, stubs (fase 1 intacta). */
async function loadPo(): Promise<{
  ok: boolean;
  poToken: (binding: string) => Promise<string | null>;
  poVisitorData: () => Promise<string>;
  poLastError: () => string;
  hasCanvas: () => boolean;
}> {
  try {
    const m = await import("@/lib/potoken");
    return { ok: true, poToken: m.poToken, poVisitorData: m.poVisitorData, poLastError: m.poLastError, hasCanvas: m.poHasCanvas };
  } catch {
    return {
      ok: false,
      poToken: () => Promise.resolve(null),
      poVisitorData: () => Promise.resolve(""),
      poLastError: () => "",
      hasCanvas: () => false,
    };
  }
}

/** Anexa `pot` a URLs de GoogleVideo (inocuo si el servidor lo ignora). */
function withPot(url: string, pot: string | null): string {
  if (!pot) return url;
  try {
    const u = new URL(url);
    if (u.hostname !== "googlevideo.com" && !u.hostname.endsWith(".googlevideo.com")) return url;
    if (u.searchParams.has("pot")) return url;
    u.searchParams.set("pot", pot);
    return u.toString();
  } catch {
    return url;
  }
}

/** «Confirma tu edad» también llega como LOGIN_REQUIRED, pero es del video y no de la identidad. */
const isAgeNotice = (reason?: string) => /\b(age|edad)\b/i.test(reason ?? "");

type Diag = Array<{ client: string; status?: string; error?: string; reason?: string }>;

/** Resuelve el primer audio usable de un lote player (verificado con 1 byte). */
async function attemptResolve(
  clients: InnertubeClient[],
  settled: PromiseSettledResult<unknown>[],
  gvsPot: string | null,
  diag: Diag,
  quality?: DownloadQuality,
): Promise<{ url: string; mime: string; via: string } | null> {
  for (let i = 0; i < clients.length; i++) {
    const name = clients[i].name;
    const r = settled[i];
    if (r.status === "rejected") {
      diag.push({ client: name, error: shortErr(r.reason) });
      continue;
    }
    try {
      const data = r.value;
      const { status, reason, audio } = pickAudio(data, quality);
      if (status !== "OK" || !audio) {
        diag.push({
          client: name,
          status,
          reason: reason || undefined,
          error: status === "OK" ? "no-audio-fmts" : undefined,
        });
        continue;
      }
      if (audio.kind === "url" && audio.url) {
        const final = withPot(audio.url, gvsPot);
        try {
          await verifyAudioUrl(final);
        } catch (e) {
          diag.push({ client: name, status, error: shortErr(e) });
          continue;
        }
        return { url: final, mime: audio.mime, via: gvsPot ? "pot" : "plain" };
      }
      // WEB_REMIX no trae el reproductor en su respuesta: se usa el que leyó playerSts().
      const jsUrl = playerJsUrl(data) ?? lastPlayerJsUrl();
      if (!audio.cipher || !jsUrl) {
        diag.push({ client: name, status, error: !jsUrl ? "no-player-js" : "cipher fields" });
        continue;
      }
      try {
        const clear = withPot(await decipherCipher(jsUrl, audio.cipher), gvsPot);
        await verifyAudioUrl(clear);
        return { url: clear, mime: audio.mime, via: gvsPot ? "pot" : "dec" };
      } catch (e) {
        diag.push({ client: name, status, error: shortErr(e) });
        continue;
      }
    } catch (e) {
      diag.push({ client: name, error: shortErr(e) });
    }
  }
  return null;
}

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("videoId") ?? "").trim();
  if (!/^[\w-]{11}$/.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const decision = await checkRateLimit(req, { name: "youtube-audio", limit: 24, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  const request = parseAudioLinkRequest(req.nextUrl.searchParams, id);
  const hit = cache.get(request);
  if (hit) return NextResponse.json(hit.value, { headers: audioLinkHeaders(request, hit.until) });
  const vis = visClient();
  const [webVer, sts, visitor] = await Promise.all([webVersion(), playerSts(), visitorDataFor(vis)]);
  const clients = [
    tvClient(),
    embeddedClient(),
    tvdClient(),
    vis,
    remixClient(),
    webClient(webVer),
  ];
  const diag: Array<{ client: string; status?: string; error?: string; reason?: string }> = [];
  // Fase 1: sin PO (rápida; si la IP no está marcada, gana aquí).
  const s1 = await Promise.allSettled(clients.map((c) => playerRequest(id, c, 4000, false, sts, null, c === vis ? visitor : null)));
  const hit1 = await attemptResolve(clients, s1, null, diag, request.quality);
  if (hit1) return store(request, hit1);
  // Enlace cortado o identidad rechazada: una sola vez más, con una identidad nueva.
  const rejected = diag.find((entry) => entry.client === vis.name);
  if (visitor && (rejected?.error === "verify403" || rejected?.status === "LOGIN_REQUIRED") && !isAgeNotice(rejected.reason)) {
    forgetVisitorData(visitor);
    const renewed = await visitorDataFor(vis);
    if (renewed) {
      const again = await Promise.allSettled([playerRequest(id, vis, 4000, false, sts, null, renewed)]);
      const hit = await attemptResolve([vis], again, null, diag, request.quality);
      if (hit) return store(request, hit);
      forgetVisitorData(renewed);
    }
  }
  // Con sesión (YOUTUBE_COOKIES): la IP del servidor está marcada como bot y una sesión iniciada
  // es lo que YouTube pide. Solo clientes que aceptan sesión (VISIONOS no). Nunca se registra.
  const auth = serverYoutubeAuth();
  diag.push({ client: "sesión", status: serverYoutubeAuthStatus() });
  if (auth) {
    const withSession = [tvClient(), webClient(webVer), remixClient(), embeddedClient(), tvdClient()];
    // TV responde «The page needs to be reloaded» sin identidad de visitante.
    const tvVisitor = await visitorDataFor(withSession[0]).catch(() => null);
    const settled = await Promise.allSettled(
      withSession.map((c) => playerRequest(id, c, 5000, false, sts, null, c.clientId === 7 ? tvVisitor : null, youtubeAuthHeaders(auth, `https://${c.host}`))),
    );
    const named = withSession.map((c) => ({ ...c, name: `${c.name}+sesión` }));
    const hit = await attemptResolve(named, settled, null, diag, request.quality);
    if (hit) return store(request, { ...hit, via: `${hit.via}+sesión` });
  }
  // Fase 2 (PO) desactivada por defecto: experimento concluido — el token webpo
  // válido es ignorado por el endpoint player en web-family (yt-dlp solo usa
  // PO de player en android/ios vía DroidGuard, o cookies). Se conserva el
  // código tras este interruptor por si se necesita `pot` para GVS a futuro.
  if (process.env.YT_PO_PHASE2 !== "1") {
    return NextResponse.json({ error: "no_audio", videoId: id, diag }, { status: 502 });
  }
  // Fase 2: con PO (solo si la fase 1 se atrancó en gating).
  const po = await loadPo();
  const [playerPot, vd] = await Promise.all([po.poToken(id), po.poVisitorData()]);
  diag.length = 0;
  diag.push({ client: "pot", error: !po.ok ? "load-fail" : playerPot ? (po.hasCanvas() ? "minted canvas" : "minted nocanvas") : po.poLastError() || "mint-fail" });
  if (!playerPot) return NextResponse.json({ error: "no_audio", videoId: id, diag }, { status: 502 });
  const s2 = await Promise.allSettled(
    clients.map((c) => playerRequest(id, c, 4000, false, sts, playerPot, vd || null)),
  );
  const gvs = (await po.poToken(vd || id)) ?? playerPot;
  const hit2 = await attemptResolve(clients, s2, gvs, diag, request.quality);
  if (hit2) return store(request, hit2);
  return NextResponse.json({ error: "no_audio", videoId: id, diag }, { status: 502 });
}

function store(request: AudioLinkRequest, link: { url: string; mime: string; via: string }) {
  return NextResponse.json(link, { headers: audioLinkHeaders(request, cache.set(request, link)) });
}
