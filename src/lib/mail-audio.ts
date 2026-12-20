import { liveInstancesFast, pickPipedAudio } from "@/lib/piped";
import {
  androidClient,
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
import { visitorDataFor } from "@/lib/innertube-visitor";
import { decipherCipher, playerJsUrl, playerSts } from "@/lib/sigdecipher";

const MEDIA_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MAX_REDIRECTS = 3;
const WEB_VERSION_TTL_MS = 24 * 60 * 60 * 1_000;
const webVersionCache: { at: number; value: string } = {
  at: 0,
  value: "2.20241201.00.00",
};

type AudioCandidate = { url: string; mime: string };

/** Resolve and proxy audio in this request so the media fetch uses the same
 * server egress address and headers as Innertube's signed URL generation. */
export async function streamMailAudio(
  videoId: string,
  range: string | null,
  retry = false,
): Promise<Response | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;

  let winnerChosen = false;
  const attempts = [
    playInnertubeAudio(videoId, range, retry),
    playPipedAudio(videoId, range, retry),
  ].map(async (attempt) => {
    const response = await attempt;
    if (!response) throw new Error("audio source unavailable");
    if (winnerChosen) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("another audio source already won");
    }
    winnerChosen = true;
    return response;
  });

  return Promise.any(attempts).catch(() => null);
}

async function playInnertubeAudio(videoId: string, range: string | null, retry: boolean): Promise<Response | null> {
  const vis = visClient();
  const [version, sts, visitor] = await Promise.all([currentWebVersion(), playerSts().catch(() => null), visitorDataFor(vis)]);
  const clients: InnertubeClient[] = [
    tvClient(),
    embeddedClient(),
    tvdClient(),
    vis,
    androidClient(),
    remixClient(),
    webClient(version),
  ];
  if (retry) clients.reverse();

  const results = await Promise.allSettled(
    clients.map((client) => playerRequest(videoId, client, 4_000, false, sts, null, client === vis ? visitor : null)),
  );
  const candidates: AudioCandidate[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (result.status !== "fulfilled") continue;

    const { status, audio } = pickAudio(result.value);
    if (status !== "OK" || !audio) continue;

    let url: string | null = null;
    if (audio.kind === "url" && audio.url) {
      url = audio.url;
    } else if (audio.kind === "cipher" && audio.cipher) {
      const jsUrl = playerJsUrl(result.value);
      if (jsUrl) {
        try {
          url = await decipherCipher(jsUrl, audio.cipher);
        } catch {
          url = null;
        }
      }
    }

    const safeUrl = allowGoogleVideoUrl(url);
    if (safeUrl && !seen.has(safeUrl)) {
      seen.add(safeUrl);
      candidates.push({ url: safeUrl, mime: audio.mime || "audio/mp4" });
    }
  }

  if (retry) candidates.reverse();
  for (const candidate of candidates.slice(0, 4)) {
    const response = await fetchMedia(candidate.url, range, candidate.mime);
    if (response) return response;
  }
  return null;
}

async function playPipedAudio(videoId: string, range: string | null, retry: boolean): Promise<Response | null> {
  const bases = liveInstancesFast();
  if (bases.length === 0) return null;
  const ordered = retry ? [...bases.slice(1), bases[0]] : bases;

  let localWinnerChosen = false;
  const attempts = ordered.slice(0, 4).map(async (base) => {
    const response = await fetch(`${base}/streams/${videoId}`, {
      headers: { Accept: "application/json", "User-Agent": MEDIA_USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(4_500),
    });
    if (!response.ok) throw new Error(`piped ${response.status}`);
    const candidate = pickPipedAudio(await response.json());
    if (!candidate) throw new Error("piped has no audio stream");
    const url = allowGoogleVideoUrl(candidate.url);
    if (!url) throw new Error("piped returned an unsupported media host");
    const audioResponse = await fetchMedia(url, range, candidate.mime || "audio/mp4");
    if (!audioResponse) throw new Error("piped media fetch failed");
    if (localWinnerChosen) {
      await audioResponse.body?.cancel().catch(() => undefined);
      throw new Error("another Piped instance already won");
    }
    localWinnerChosen = true;
    return audioResponse;
  });

  return Promise.any(attempts).catch(() => null);
}

async function currentWebVersion(): Promise<string> {
  if (Date.now() - webVersionCache.at < WEB_VERSION_TTL_MS) return webVersionCache.value;
  try {
    const response = await fetch("https://www.youtube.com/embed/dQw4w9WgXcQ", {
      headers: { "User-Agent": MEDIA_USER_AGENT },
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    if (response.ok) {
      const html = await response.text();
      const match = html.match(/"INNERTUBE_CLIENT_VERSION":"([\d.]+)"/);
      if (match) webVersionCache.value = match[1];
    }
  } catch {
    /* The fixed version and other Innertube clients remain as fallbacks. */
  }
  webVersionCache.at = Date.now();
  return webVersionCache.value;
}

function allowGoogleVideoUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      (url.port && url.port !== "443") ||
      url.username ||
      url.password ||
      (host !== "googlevideo.com" && !host.endsWith(".googlevideo.com"))
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function fetchMedia(url: string, range: string | null, expectedMime: string): Promise<Response | null> {
  let target = url;
  const headers = new Headers({
    Accept: "audio/*, application/octet-stream;q=0.9, */*;q=0.8",
    "Accept-Encoding": "identity",
    Origin: "https://www.youtube.com",
    Referer: "https://www.youtube.com/",
    "User-Agent": MEDIA_USER_AGENT,
  });
  if (range && /^bytes=\d*-\d*$/.test(range)) headers.set("Range", range);

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (!allowGoogleVideoUrl(target)) return null;

    let response: Response;
    try {
      response = await fetch(target, {
        headers,
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(45_000),
      });
    } catch {
      return null;
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location || redirects === MAX_REDIRECTS) return null;
      try {
        target = new URL(location, target).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    const expectedAudioType = expectedMime.split(";")[0]?.trim().toLowerCase();
    if (
      contentType &&
      !contentType.startsWith("audio/") &&
      contentType !== "application/octet-stream" &&
      !(contentType.startsWith("video/") && expectedAudioType.startsWith("audio/"))
    ) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (
      expectedAudioType.startsWith("audio/") &&
      (!contentType || contentType === "application/octet-stream" || contentType.startsWith("video/"))
    ) {
      const normalizedHeaders = new Headers(response.headers);
      normalizedHeaders.set("content-type", expectedMime);
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: normalizedHeaders,
      });
    }
    return response;
  }
  return null;
}
