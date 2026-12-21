/**
 * Búsqueda y resolución de audio desde YouTube Music (API pública Innertube,
 * sin claves). Las pistas de Spotify conservan sus metadatos; el Modo YouTube
 * agrega resultados del catálogo de YouTube para poder reproducir temas propios.
 */
import type { Track } from "@/lib/types";

const YTM = "https://music.youtube.com/youtubei/v1";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const CONTEXT = {
  client: { clientName: "WEB_REMIX", clientVersion: "1.20250310.01.00", hl: "es", gl: "US" },
};
/** Filtro "Canciones" del buscador de YouTube Music */
const SONGS_FILTER = "EgWKAQIIAWoKEAkQBRAKEAMQBA==";

async function innertube(endpoint: string, body: object): Promise<any> {
  const res = await fetch(`${YTM}/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": UA,
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
      Cookie: "SOCS=CAI; CONSENT=YES+1",
    },
    body: JSON.stringify({ context: CONTEXT, ...body }),
    cache: "no-store",
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`innertube ${endpoint} ${res.status}`);
  return res.json();
}

function collect(node: unknown, key: string, out: any[], limit = 40): void {
  if (out.length >= limit || !node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) collect(n, key, out, limit);
    return;
  }
  const obj = node as Record<string, any>;
  if (obj[key] !== undefined) out.push(obj[key]);
  for (const k of Object.keys(obj)) if (k !== key) collect(obj[k], key, out, limit);
}

function toSeconds(txt: string | undefined): number {
  if (!txt || !/^\d{1,2}(:\d{2}){1,2}$/.test(txt)) return 0;
  return txt.split(":").reduce((a, n) => a * 60 + parseInt(n, 10), 0);
}

const MATCHER_VERSION = 11;
const MIN_MATCH_SCORE = 60;
/** Cambian la grabación: si nadie las pidió, el video se descarta (igual que SongScorer.HARD_VERSION_WORDS). */
const VERSION_MARKERS = new Set([
  "live", "vivo", "viva", "concierto", "directo", "concert", "tour",
  "acoustic", "acustica", "acustico", "unplugged", "cover", "covers", "karaoke",
  "instrumental", "slowed", "sped", "speed", "nightcore", "remix", "mashup",
  "extended", "edit", "loop", "8d", "tribute", "tributo", "parody", "parodia",
  "japanese", "japan", "jpn", "korean", "korea", "chinese", "mandarin",
  "english", "spanish", "thai", "french", "german", "version", "ver",
]);
/**
 * Restan puntos si aparecen en el título o el canal sin haberse pedido (igual que
 * SongScorer.VERSION_WORDS). Aquí no van «version» ni los idiomas: en el canal suelen venir
 * del nombre de un álbum oficial («Deluxe Version»).
 */
const PENALIZED_MARKERS = new Set([
  "live", "vivo", "viva", "concierto", "directo", "concert", "tour",
  "acoustic", "acustica", "acustico", "unplugged",
  "cover", "covers", "karaoke", "instrumental", "instrumentales",
  "slowed", "sped", "speed", "nightcore", "reverb", "boosted",
  "remix", "remixes", "mashup", "extended", "edit",
  "dj", "mix", "set",
  "gameplay", "tutorial", "reaction", "reaccion", "review",
  "parody", "parodia", "loop", "8d", "asmr", "tribute", "tributo",
  "lyrics", "lyric", "letra",
]);

/** Sinónimos de «en vivo» entre idiomas: piden/entregan la misma variante. */
const LIVE_MARKERS = new Set(["live", "vivo", "viva", "directo", "concierto", "concert", "tour"]);
/** Sinónimos de «acústico»: la otra familia de regrabaciones habituales. */
const ACOUSTIC_MARKERS = new Set(["acoustic", "acustica", "acustico", "unplugged"]);

const containsAny = (words: Set<string>, markers: Set<string>) => {
  for (const marker of markers) if (words.has(marker)) return true;
  return false;
};

const versionWordRequested = (word: string, wantedWords: Set<string>) =>
  wantedWords.has(word) ||
  ((word === "ver" || word === "version") && (wantedWords.has("ver") || wantedWords.has("version"))) ||
  // «En vivo» pedido en español acepta el «Live» en inglés (y viceversa).
  (LIVE_MARKERS.has(word) && containsAny(wantedWords, LIVE_MARKERS)) ||
  (ACOUSTIC_MARKERS.has(word) && containsAny(wantedWords, ACOUSTIC_MARKERS));

/** Título base: lo que va antes de «(...)», «[...]» o « - » (sufijos de versión/sala). */
const coreTitle = (title: string): string => {
  let cut = title.length;
  for (const sep of ["(", "[", " - "]) {
    const at = title.indexOf(sep);
    if (at >= 0 && at < cut) cut = at;
  }
  const core = title.slice(0, cut).trim();
  return core.length > 0 ? core : title;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Conserva los paréntesis como palabras: ahí vienen etiquetas como "Japanese ver.".
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface YoutubeCandidate {
  videoId: string;
  title: string;
  byline: string;
  seconds: number;
  fromMusic: boolean;
  artists?: string[];
  album?: string | null;
  image?: string | null;
}

type Candidate = YoutubeCandidate;

// «… (En Vivo)», «Live at …», «… Live»: no «Live Your Life» ni «Viva la Vida».
const LIVE_ALBUM = /(^| )en (vivo|directo|concierto)( |$)|(^| )in concert( |$)| live$|(^| )live (at|in|from|desde|en|on)( |$)|(^| )(concierto|concert) en vivo( |$)/;
const ACOUSTIC_ALBUM = /(^| )unplugged( |$)|(^| )(acustico|acustica)( |$)| acoustic$|(^| )acoustic (sessions?|version)( |$)/;

/** Relleno típico de títulos de YouTube que no cambia la canción (igual que SongScorer.TITLE_NOISE). */
const TITLE_NOISE = new Set([
  "official", "oficial", "video", "videoclip", "clip", "audio", "music", "musical", "musica",
  "lyric", "lyrics", "letra", "visualizer", "visualiser", "hd", "hq", "4k", "1080p", "720p",
  "mv", "m", "v", "topic", "vevo", "full", "song", "cancion", "remaster", "remastered", "remasterizado",
  "feat", "ft", "featuring", "prod", "by", "the", "el", "la", "los", "las", "a", "y", "and", "x",
  "explicit", "clean", "version", "original", "single", "new", "nuevo", "estreno", "premiere",
]);

/**
 * Palabras del NOMBRE de la canción del video que nadie pidió («Tengo Ganas De Ti» cuando
 * se pidió «Tengo Ganas»). Sin «(...)»/«[...]», sin lo que sigue a «feat.», y de las partes
 * separadas por « - » / « | » se queda la que más se parece al título pedido.
 */
export function extraSongWords(wantedTitle: string, foundTitle: string, wantedWords: Set<string>): number {
  const text = foundTitle.replace(/\([^)]*\)|\[[^\]]*\]/g, " ");
  const wantedCore = norm(coreTitle(wantedTitle)).split(" ").filter(Boolean);
  let best = ""; let bestCoverage = -1;
  for (const part of text.split(/\s+[-–—|]\s+|\s*[|｜]\s*/)) {
    const partWords = new Set(norm(part).split(" ").filter(Boolean));
    const coverage = wantedCore.length ? wantedCore.filter((word) => partWords.has(word)).length / wantedCore.length : 0;
    if (coverage > bestCoverage) { bestCoverage = coverage; best = norm(part); }
  }
  let extra = 0;
  for (const word of best.split(" ").filter(Boolean)) {
    if (word === "feat" || word === "ft" || word === "featuring" || word === "prod") break;
    if (/^\d+$/.test(word) || TITLE_NOISE.has(word) || PENALIZED_MARKERS.has(word) || wantedWords.has(word)) continue;
    extra++;
  }
  return extra;
}

/** «live» / «acoustic» si el álbum declara la variante sin ambigüedad (Spotify suele ponerla solo ahí). */
export function albumVariant(album: string): "live" | "acoustic" | "" {
  const normalized = norm(album ?? "");
  if (!normalized) return "";
  if (LIVE_ALBUM.test(normalized)) return "live";
  if (ACOUSTIC_ALBUM.test(normalized)) return "acoustic";
  return "";
}

/** ¿El candidato pega un número no pedido justo tras el título base? («Tengo Ganas 2.0»). */
function hasUnrequestedNumberAfterCore(wantedTitle: string, foundTitle: string, wantedWords: Set<string>): boolean {
  const core = norm(coreTitle(wantedTitle)).split(" ").filter(Boolean);
  const tokens = norm(foundTitle).split(" ").filter(Boolean);
  if (core.length === 0) return false;
  for (let start = 0; start + core.length < tokens.length; start++) {
    if (!core.every((word, i) => tokens[start + i] === word)) continue;
    const next = tokens[start + core.length];
    if (/^\d{1,2}$/.test(next) && !wantedWords.has(next)) return true;
  }
  return false;
}

export function scoreYoutubeCandidate(c: YoutubeCandidate, title: string, artist: string, durMs: number, album = ""): number {
  const wantedTitle = norm(title).split(" ").filter(Boolean);
  const wantedArtist = norm(artist).split(" ").filter(Boolean);
  const wantedWords = new Set([...wantedTitle, ...wantedArtist]);
  const variant = albumVariant(album);
  if (variant) wantedWords.add(variant);
  const titleWords = norm(c.title).split(" ").filter(Boolean);
  const candidateWords = new Set(norm(`${c.title} ${c.byline}`).split(" ").filter(Boolean));
  if (wantedTitle.length === 0 || titleWords.length === 0) return Number.NEGATIVE_INFINITY;

  // Un idioma/versión explícitos en el título indican otra grabación: no elegirla en silencio.
  if (titleWords.some((word) => VERSION_MARKERS.has(word) && !versionWordRequested(word, wantedWords))) return Number.NEGATIVE_INFINITY;

  // La variante pedida es obligatoria: pedir «(En Vivo)» no puede sonar como la
  // versión de estudio (o la «2.0») solo porque el título base coincide.
  const wantedTitleSet = new Set(wantedTitle);
  const liveRequested = containsAny(wantedTitleSet, LIVE_MARKERS) || variant === "live";
  const acousticRequested = containsAny(wantedTitleSet, ACOUSTIC_MARKERS) || variant === "acoustic";
  if (liveRequested && !containsAny(candidateWords, LIVE_MARKERS)) return Number.NEGATIVE_INFINITY;
  if (acousticRequested && !containsAny(candidateWords, ACOUSTIC_MARKERS)) return Number.NEGATIVE_INFINITY;
  if (hasUnrequestedNumberAfterCore(title, c.title, wantedWords)) return Number.NEGATIVE_INFINITY;
  // Los números cortos del título («2.0» → 2 y 0) identifican la grabación.
  if (wantedTitle.some((word) => /^\d{1,2}$/.test(word) && !candidateWords.has(word))) return Number.NEGATIVE_INFINITY;

  const expectedMs = Number(durMs);
  const actualMs = Number(c.seconds) * 1000;
  const delta = expectedMs > 0 && actualMs > 0 ? Math.abs(actualMs - expectedMs) : -1;
  if (delta >= 0 && delta > Math.max(30_000, expectedMs * 0.30)) return Number.NEGATIVE_INFINITY;

  const ratio = (wanted: string[], found = candidateWords) => wanted.length === 0
    ? 0
    : wanted.filter((word) =>
      found.has(word) ||
      (LIVE_MARKERS.has(word) && containsAny(found, LIVE_MARKERS)) ||
      (ACOUSTIC_MARKERS.has(word) && containsAny(found, ACOUSTIC_MARKERS))).length / wanted.length;
  const titleCoverage = ratio(wantedTitle);
  // El mínimo se exige sobre el título base: el sufijo de sala/gira es opcional.
  // Y se busca solo en el título: el canal trae el álbum, y en un disco homónimo («After Hours»)
  // cualquier otra de sus canciones («Faith») parecería la pedida.
  const coreCoverage = ratio(norm(coreTitle(title)).split(" ").filter(Boolean), new Set(titleWords));
  const artistCoverage = ratio(wantedArtist);
  if (coreCoverage < 0.6 || (wantedArtist.length > 0 && artistCoverage < 0.5)) return Number.NEGATIVE_INFINITY;
  // Palabras de más en el nombre de la canción: es OTRA canción del mismo artista.
  const extraWords = extraSongWords(title, c.title, new Set([...wantedWords, ...norm(album).split(" ").filter(Boolean)]));
  const wantedCoreSize = Math.max(1, norm(coreTitle(title)).split(" ").filter(Boolean).length);
  if (extraWords >= 2 && extraWords >= wantedCoreSize) return Number.NEGATIVE_INFINITY;

  // La edición (feat.) y la procedencia del álbum suelen venir en metadatos
  // de Spotify, pero no siempre aparecen en el título de YouTube. Puntuar el
  // núcleo evita rechazar el mismo audio por esos sufijos; la cobertura completa
  // aún sirve para desempatar candidatos que sí conservan toda la información.
  let points = coreCoverage * 55 + titleCoverage * 10 + artistCoverage * 35;
  const channelWords = new Set(norm(c.byline).split(" ").filter(Boolean));
  if (wantedArtist.length > 0 && wantedArtist.every((word) => channelWords.has(word))) points += 6;
  const unwantedVersions = [...candidateWords].filter((word) => PENALIZED_MARKERS.has(word) && !versionWordRequested(word, wantedWords)).length;
  points -= Math.min(50, unwantedVersions * 20);
  // Números no pedidos en el título del candidato («Tengo Ganas 2.0» cuando se
  // pidió la clásica): es otra grabación, debe quedar debajo de la original.
  const unexpectedNumbers = titleWords.filter((word) => /^\d{1,4}$/.test(word) && !wantedWords.has(word)
    // En un en-vivo pedido, el año del concierto («El Campín 2025») no es otra grabación.
    && !(liveRequested && /^(19|20)\d{2}$/.test(word))).length;
  points -= Math.min(30, unexpectedNumbers * 15);
  points -= Math.min(30, extraWords * 12);
  if (delta >= 0) points += Math.max(0, 6 - delta / 1000) - Math.min(24, delta / 3000);
  if (c.fromMusic) points += 5;
  const wantedAlbum = norm(album).split(" ").filter(Boolean);
  const candidateAlbum = norm(c.album ?? "").split(" ").filter(Boolean);
  if (wantedAlbum.length > 0) {
    if (candidateAlbum.length === 0) {
      // Los videos públicos no siempre incluyen álbum; no descartarlos si sí coinciden título,
      // artista y duración. Un álbum conocido distinto sigue siendo un rechazo fuerte abajo.
      points -= 8;
    } else {
      const albumCoverage = wantedAlbum.filter((word) => candidateAlbum.includes(word)).length / wantedAlbum.length;
      // Si YouTube identifica otro álbum, no reproducir silenciosamente otra grabación.
      points += albumCoverage >= 0.7 ? 32 * albumCoverage : -60;
    }
  }
  return points;
}


function musicArtistNames(runs: any[], texts: string[]): string[] {
  const linkedArtists = runs
    .filter((run) => {
      const endpoint = run?.navigationEndpoint?.browseEndpoint;
      const pageType = String(
        endpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? "",
      );
      return pageType.includes("ARTIST") || String(endpoint?.browseId ?? "").startsWith("UC");
    })
    .map((run) => String(run?.text ?? "").trim())
    .filter(Boolean);
  if (linkedArtists.length > 0) return Array.from(new Set(linkedArtists));

  const fallback = texts.find(
    (text) =>
      text.trim() &&
      text.trim() !== "•" &&
      !toSeconds(text) &&
      !/^(song|album|single|video|canción|álbum|sencillo|vídeo)$/i.test(text.trim()),
  );
  return fallback ? [fallback.trim()] : [];
}

function musicAlbumName(runs: any[]): string | null {
  const albumRun = runs.find((run) => {
    const pageType = String(
      run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? "",
    );
    return pageType.includes("ALBUM");
  });
  return typeof albumRun?.text === "string" ? albumRun.text.trim() || null : null;
}

function musicThumbnail(item: any): string | null {
  const thumbnails =
    item?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ??
    item?.thumbnail?.thumbnails ??
    [];
  return thumbnails[thumbnails.length - 1]?.url ?? null;
}

function videoThumbnail(item: any): string | null {
  const thumbnails = item?.thumbnail?.thumbnails ?? [];
  return thumbnails[thumbnails.length - 1]?.url ?? null;
}

function runsText(value: any): string {
  return (value?.runs?.map((run: any) => run.text as string).join("") ?? value?.simpleText ?? "") as string;
}

function videoCandidatesFromData(data: unknown, limit = 10): Candidate[] {
  const vrs: any[] = [];
  collect(data, "videoRenderer", vrs, limit);
  return vrs
    .filter((video) => video?.videoId)
    .map((video) => {
      const byline = [video.ownerText, video.longBylineText, video.shortBylineText]
        .map(runsText)
        .filter(Boolean)
        .join(" ");
      const owner = runsText(video.ownerText);
      return {
        videoId: video.videoId as string,
        title: runsText(video.title),
        byline,
        seconds: toSeconds(video.lengthText?.simpleText),
        fromMusic: false,
        artists: owner || byline ? [owner || byline] : [],
        image: videoThumbnail(video),
      };
    });
}

/** Decodifica un objeto JSON embebido sin asumir el nombre/orden del script. */
function parseJsonValueAt(source: string, start: number): unknown | null {
  let index = start;
  while (/\s/.test(source[index] ?? "")) index++;
  const opening = source[index];
  if (opening !== "{" && opening !== "[") return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let cursor = index; cursor < source.length; cursor++) {
    const char = source[cursor];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(index, cursor + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractInitialData(html: string): unknown | null {
  const markers = [
    /(?:var\s+|let\s+|const\s+)?(?:window\.)?ytInitialData\s*=\s*/g,
    /(?:var\s+|let\s+|const\s+)?window\[['"]ytInitialData['"]\]\s*=\s*/g,
    /['"]ytInitialData['"]\s*:\s*/g,
  ];
  for (const marker of markers) {
    for (const match of html.matchAll(marker)) {
      const parsed = parseJsonValueAt(html, (match.index ?? 0) + match[0].length);
      if (parsed) return parsed;
    }
  }
  return null;
}

async function musicCandidates(query: string): Promise<Candidate[]> {
  const data = await innertube("search", { query, params: SONGS_FILTER });
  const items: any[] = [];
  collect(data, "musicResponsiveListItemRenderer", items, 15);
  const out: Candidate[] = [];
  for (const it of items) {
    const cols = it.flexColumns ?? [];
    const titleRun = cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0];
    const videoId =
      titleRun?.navigationEndpoint?.watchEndpoint?.videoId ??
      it.playlistItemData?.videoId;
    if (!videoId) continue;
    const runs: any[] = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
    const texts = runs.map((r) => r.text as string);
    const seconds = texts.map(toSeconds).find((n) => n > 0) ?? 0;
    out.push({
      videoId,
      title: titleRun?.text ?? "",
      byline: texts.join(""),
      seconds,
      fromMusic: true,
      artists: musicArtistNames(runs, texts),
      album: musicAlbumName(runs),
      image: musicThumbnail(it),
    });
  }
  return out;
}

/** Búsqueda general de YouTube por API y, en paralelo, página web. */
async function videoCandidatesApi(query: string): Promise<Candidate[]> {
  const data = await innertube("search", { query });
  return videoCandidatesFromData(data);
}

const videoCandidateCache = new Map<string, { at: number; candidates: Candidate[] }>();
const videoCandidateInflight = new Map<string, Promise<Candidate[]>>();
const VIDEO_CANDIDATE_TTL_MS = 3 * 60_000;

async function videoCandidates(query: string): Promise<Candidate[]> {
  const key = norm(query);
  const cached = videoCandidateCache.get(key);
  if (cached && Date.now() - cached.at < VIDEO_CANDIDATE_TTL_MS) return cached.candidates;
  const running = videoCandidateInflight.get(key);
  if (running) return running;
  const pending = videoCandidatesUncached(query);
  videoCandidateInflight.set(key, pending);
  try {
    const candidates = await pending;
    if (candidates.length > 0) {
      if (videoCandidateCache.size > 300) videoCandidateCache.clear();
      videoCandidateCache.set(key, { at: Date.now(), candidates });
    }
    return candidates;
  } finally {
    if (videoCandidateInflight.get(key) === pending) videoCandidateInflight.delete(key);
  }
}

async function videoCandidatesUncached(query: string): Promise<Candidate[]> {
  const [api, scraped] = await Promise.all([
    videoCandidatesApi(query).catch(() => [] as Candidate[]),
    videoCandidatesScrape(query).catch(() => [] as Candidate[]),
  ]);
  const unique = new Map<string, Candidate>();
  for (const candidate of [...api, ...scraped]) {
    if (candidate.videoId && !unique.has(candidate.videoId)) unique.set(candidate.videoId, candidate);
  }
  return Array.from(unique.values());
}

async function videoCandidatesScrape(query: string): Promise<Candidate[]> {
  // Usar la página de resultados sin un filtro codificado evita que YouTube
  // descarte búsquedas con títulos compuestos, como "Feel It x Feel It".
  const response = await fetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
    {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "es-ES,es;q=0.9",
        Cookie: "SOCS=CAI; CONSENT=YES+1",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    },
  );
  if (!response.ok) return [];
  const html = await response.text();

  const initialData = extractInitialData(html);
  if (initialData) {
    const parsed = videoCandidatesFromData(initialData);
    if (parsed.length > 0) return parsed;
  }

  // También intenta leer cada renderer directamente si el bloque exterior de
  // ytInitialData cambió o trae JSON adicional que no se puede parsear entero.
  const isolated: Candidate[] = [];
  let offset = 0;
  while (isolated.length < 10) {
    const marker = html.indexOf('"videoRenderer"', offset);
    if (marker < 0) break;
    const colon = html.indexOf(":", marker + '"videoRenderer"'.length);
    if (colon < 0) break;
    const renderer = parseJsonValueAt(html, colon + 1);
    if (renderer && typeof renderer === "object") {
      isolated.push(...videoCandidatesFromData({ videoRenderer: renderer }, 1));
    }
    offset = colon + 1;
  }
  if (isolated.length > 0) return isolated;

  // Último recurso: conserva los IDs si YouTube cambia otra vez el formato.
  const regexMatches = Array.from(html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g));
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const match of regexMatches) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push({ videoId: id, title: query, byline: "", seconds: 0, fromMusic: false });
      if (out.length >= 5) break;
    }
  }
  return out;
}

let youtubeiSearchClientPromise: Promise<any> | null = null;

function innertubeText(value: any): string {
  if (typeof value === "string") return value;
  if (typeof value?.text === "string") return value.text;
  if (typeof value?.simpleText === "string") return value.simpleText;
  if (typeof value?.toString === "function") {
    const text = value.toString();
    if (text !== "[object Object]") return text;
  }
  return "";
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("YouTube search timed out")), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Último respaldo con el parser de youtubei.js (maneja cambios de la página). */
async function videoCandidatesYoutubei(query: string): Promise<Candidate[]> {
  try {
    const { Innertube } = await import("youtubei.js");
    youtubeiSearchClientPromise ??= Innertube.create({ retrieve_player: false });
    const searchPromise = youtubeiSearchClientPromise.then((client) => client.search(query, { type: "video" }));
    const response = await withTimeout<any>(searchPromise as Promise<any>, 3500);
    const results = response?.results;
    if (!results || typeof results[Symbol.iterator] !== "function") return [];

    const out: Candidate[] = [];
    for (const item of results as Iterable<any>) {
      const videoId = item?.video_id ?? item?.id;
      const title = innertubeText(item?.title);
      if (!videoId || !title) continue;
      const artist = innertubeText(item?.author?.name ?? item?.author);
      const thumbnails = item?.thumbnails ?? (item?.best_thumbnail ? [item.best_thumbnail] : []);
      const thumbnail = Array.from(thumbnails as Iterable<any>).at(-1);
      out.push({
        videoId,
        title,
        byline: artist,
        seconds: Number(item?.duration?.seconds) || toSeconds(item?.length_text?.text),
        fromMusic: false,
        artists: artist ? [artist] : [],
        image: thumbnail?.url ?? null,
      });
      if (out.length >= 15) break;
    }
    return out;
  } catch {
    return [];
  }
}

const SEARCH_FILLER_WORDS = new Set(["de", "del", "la", "el", "los", "las", "un", "una", "y", "en", "a", "the", "of", "and", "for", "to"]);

function searchTerms(query: string): string[] {
  return Array.from(new Set(
    norm(query).split(" ").filter((word) => word.length > 1 && !SEARCH_FILLER_WORDS.has(word)),
  ));
}

function candidateSearchScore(candidate: Candidate, query: string): number {
  const terms = searchTerms(query);
  if (terms.length === 0) return candidate.fromMusic ? 1 : 0;
  const title = norm(candidate.title);
  const metadata = norm([candidate.byline, ...(candidate.artists ?? [])].join(" "));
  const titleMatches = terms.filter((term) => ` ${title} `.includes(` ${term} `)).length;
  const allMatches = terms.filter((term) => ` ${title} ${metadata} `.includes(` ${term} `)).length;
  return titleMatches * 3 + allMatches + (allMatches === terms.length ? 8 : 0) + (candidate.fromMusic ? 0.5 : 0);
}

function candidateMatchesQuery(candidate: Candidate, query: string): boolean {
  const terms = searchTerms(query);
  if (terms.length === 0) return true;
  const title = norm(candidate.title);
  const metadata = norm([candidate.byline, ...(candidate.artists ?? [])].join(" "));
  const hits = terms.filter((term) => ` ${title} ${metadata} `.includes(` ${term} `)).length;
  return hits / terms.length >= 0.5;
}

export function searchQueryVariants(query: string): string[] {
  const original = query.trim().replace(/\s+/g, " ");
  const variants: string[] = [original];
  // Many users paste "artist - song" (or "song — artist"). Search both orders
  // instead of treating the separator and both names as one rigid phrase.
  const separated = original.split(/\s+(?:-|–|—|\|)\s+/).map((part) => part.trim()).filter(Boolean);
  if (separated.length === 2) {
    variants.push(`${separated[0]} ${separated[1]}`, `${separated[1]} ${separated[0]}`);
  }
  const simplified = original.split(/\s+/).filter((word) => !SEARCH_FILLER_WORDS.has(norm(word))).join(" ");
  if (simplified) variants.push(simplified);
  // Queries like "Feel It x Feel It" often contain a collaboration marker and
  // repeated title words. Retry with unique meaningful words for YouTube's index.
  const compact = Array.from(new Set(
    norm(original).split(" ").filter((word) => word.length > 1 && !SEARCH_FILLER_WORDS.has(word)),
  )).join(" ");
  if (compact) variants.push(compact);
  const normalized = original.replace(/[“”‘’\"']/g, " ").replace(/[()[\]{}]/g, " ").replace(/\s+/g, " ").trim();
  if (normalized) variants.push(normalized);
  const seen = new Set<string>();
  return variants.filter((variant) => {
    const key = norm(variant);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 4);
}

/** Query ladder for metadata matching: prefer album-aware catalog results, then broaden safely. */
function matchQueryVariants(title: string, artist: string, album: string): string[] {
  const variants = [
    [artist, title, album].filter(Boolean).join(" "),
    [artist, title].filter(Boolean).join(" "),
    [title, artist].filter(Boolean).join(" "),
    title,
  ];
  const seen = new Set<string>();
  return variants.map((value) => value.trim()).filter((value) => {
    const key = norm(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toYouTubeTrack(candidate: Candidate): Track {
  const fallbackArtist = candidate.byline.split("•")[0]?.trim().replace(/\s+-\s+Topic$/i, "");
  const artistNames = (candidate.artists?.length ? candidate.artists : fallbackArtist ? [fallbackArtist] : [])
    .map((name) => name.trim().replace(/\s+-\s+Topic$/i, ""))
    .filter(Boolean);
  return {
    key: `yt:${candidate.videoId}`,
    spotifyId: null,
    uri: null,
    title: candidate.title.trim(),
    artists: (artistNames.length ? artistNames : ["YouTube Music"]).map((name) => ({ id: null, name })),
    album: candidate.album ? { id: null, name: candidate.album } : null,
    image: candidate.image ?? `https://i.ytimg.com/vi/${candidate.videoId}/hqdefault.jpg`,
    durationMs: candidate.seconds * 1000,
    explicit: false,
    videoId: candidate.videoId,
    source: "youtube",
  };
}

function candidatesToYouTubeTracks(candidates: Candidate[], limit = 15): Track[] {
  const seen = new Set<string>();
  const tracks: Track[] = [];
  for (const candidate of candidates) {
    if (!candidate.videoId || seen.has(candidate.videoId) || !candidate.title.trim()) continue;
    seen.add(candidate.videoId);
    tracks.push(toYouTubeTrack(candidate));
    if (tracks.length >= limit) break;
  }
  return tracks;
}

const youtubeSearchCache = new Map<string, { at: number; tracks: Track[] }>();
const youtubeSearchInflight = new Map<string, Promise<Track[]>>();
const youtubeVideoSearchCache = new Map<string, { at: number; tracks: Track[] }>();
const youtubeVideoSearchInflight = new Map<string, Promise<Track[]>>();
const YOUTUBE_SEARCH_TTL_MS = 3 * 60_000;

/** Busca canciones directamente en YouTube Music y, como respaldo, en YouTube. */
export async function searchYouTubeTracks(query: string): Promise<Track[]> {
  const cleanQuery = query.trim().slice(0, 160);
  const cacheKey = cleanQuery
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
  if (cacheKey.length < 2) return [];
  const cached = youtubeSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < YOUTUBE_SEARCH_TTL_MS) return cached.tracks;
  const running = youtubeSearchInflight.get(cacheKey);
  if (running) return running;

  const pending = searchYouTubeTracksUncached(cleanQuery, cacheKey);
  youtubeSearchInflight.set(cacheKey, pending);
  try {
    return await pending;
  } finally {
    if (youtubeSearchInflight.get(cacheKey) === pending) youtubeSearchInflight.delete(cacheKey);
  }
}

async function searchYouTubeTracksUncached(cleanQuery: string, cacheKey: string): Promise<Track[]> {
  const variants = searchQueryVariants(cleanQuery);
  const searchGroups = (queries: string[]) => Promise.all(queries.map(async (searchQuery) => {
    const [music, videos] = await Promise.all([
      musicCandidates(searchQuery).catch(() => [] as Candidate[]),
      videoCandidates(searchQuery).catch(() => [] as Candidate[]),
    ]);
    return [...music, ...videos];
  }));
  let candidates = (await searchGroups(variants.slice(0, 2))).flat();
  let goodEnoughCount = candidates.filter((candidate) => candidateMatchesQuery(candidate, cleanQuery)).length;
  // Search alternate word order only when the first catalog/video pass is sparse.
  // This keeps typeahead cheap while recovering queries like "artist - song".
  if (goodEnoughCount < 5 && variants.length > 2) {
    candidates = [...candidates, ...(await searchGroups(variants.slice(2, 4))).flat()];
    goodEnoughCount = candidates.filter((candidate) => candidateMatchesQuery(candidate, cleanQuery)).length;
  }
  // The direct Innertube + page parsers can return a tiny partial page after YouTube
  // changes its response shape. Ask the maintained parser for more candidates when
  // results are sparse, not only when the first parsers return absolutely nothing.
  if (goodEnoughCount < 5) {
    const fallbackQueries = variants.slice(0, 2);
    const fallbackGroups = await Promise.all(fallbackQueries.map((searchQuery) => videoCandidatesYoutubei(searchQuery)));
    candidates = [...candidates, ...fallbackGroups.flat()];
  }
  const ranked = candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => candidateSearchScore(b.candidate, cleanQuery) - candidateSearchScore(a.candidate, cleanQuery) || a.index - b.index)
    .map(({ candidate }) => candidate);
  const matching = ranked.filter((candidate) => candidateMatchesQuery(candidate, cleanQuery));
  const orderedCandidates = matching.length > 0 ? matching : ranked;
  const tracks = candidatesToYouTubeTracks(orderedCandidates);

  if (tracks.length > 0) {
    if (youtubeSearchCache.size > 300) youtubeSearchCache.clear();
    youtubeSearchCache.set(cacheKey, { at: Date.now(), tracks });
  }
  return tracks;
}

/** Búsqueda separada de videos públicos de YouTube para la sección Videos. */
export async function searchYouTubeVideos(query: string): Promise<Track[]> {
  const cleanQuery = query.trim().slice(0, 160);
  const cacheKey = norm(cleanQuery);
  if (cacheKey.length < 2) return [];
  const cached = youtubeVideoSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < YOUTUBE_SEARCH_TTL_MS) return cached.tracks;
  const running = youtubeVideoSearchInflight.get(cacheKey);
  if (running) return running;

  const pending = searchYouTubeVideosUncached(cleanQuery, cacheKey);
  youtubeVideoSearchInflight.set(cacheKey, pending);
  try {
    return await pending;
  } finally {
    if (youtubeVideoSearchInflight.get(cacheKey) === pending) youtubeVideoSearchInflight.delete(cacheKey);
  }
}

async function searchYouTubeVideosUncached(cleanQuery: string, cacheKey: string): Promise<Track[]> {
  const variants = searchQueryVariants(cleanQuery);
  const countGoodMatches = (items: Candidate[]) => new Set(
    items.filter((candidate) => candidateMatchesQuery(candidate, cleanQuery)).map((candidate) => candidate.videoId),
  ).size;
  let candidates = (await Promise.all(variants.slice(0, 2).map((variant) => videoCandidates(variant)))).flat();
  let goodEnoughCount = countGoodMatches(candidates);
  if (goodEnoughCount < 5 && variants.length > 2) {
    candidates = [...candidates, ...(await Promise.all(variants.slice(2, 4).map((variant) => videoCandidates(variant)))).flat()];
    goodEnoughCount = countGoodMatches(candidates);
  }
  if (goodEnoughCount < 5) {
    const fallbackQueries = variants.slice(0, 2);
    const fallbackGroups = await Promise.all(fallbackQueries.map((variant) => videoCandidatesYoutubei(variant)));
    candidates = [...candidates, ...fallbackGroups.flat()];
  }

  const ranked = candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => candidateSearchScore(b.candidate, cleanQuery) - candidateSearchScore(a.candidate, cleanQuery) || a.index - b.index)
    .map(({ candidate }) => candidate);
  const matching = ranked.filter((candidate) => candidateMatchesQuery(candidate, cleanQuery));
  const tracks = candidatesToYouTubeTracks(matching.length > 0 ? matching : ranked);
  if (tracks.length > 0) {
    if (youtubeVideoSearchCache.size > 300) youtubeVideoSearchCache.clear();
    youtubeVideoSearchCache.set(cacheKey, { at: Date.now(), tracks });
  }
  return tracks;
}

const cache = new Map<string, string>();
/** Peticiones en vuelo: el prefetch y el play de la misma pista comparten una búsqueda. */
const inflight = new Map<string, Promise<string | null>>();
/** Fallos recientes (TTL corto) para no repetir búsquedas inútiles al cambiar de pista. */
const negative = new Map<string, number>();
const NEGATIVE_TTL_MS = 45_000;

/** Devuelve el videoId que mejor coincide con la pista de Spotify. */
export async function resolveVideo(
  title: string,
  artist: string,
  durMs: number,
  retry = false,
  excludeVideoIds?: string | readonly string[] | null,
  album = "",
): Promise<string | null> {
  const key = `matcher-v${MATCHER_VERSION}|${norm(title)}|${norm(artist)}|${norm(album)}|${Math.round(durMs / 5000)}`;
  const previous = cache.get(key);
  if (previous && !retry) return previous;
  if (!retry) {
    const failedAt = negative.get(key);
    if (failedAt && Date.now() - failedAt < NEGATIVE_TTL_MS) return null;
    const running = inflight.get(key);
    if (running) return running;
  }
  const requestedExclusions = typeof excludeVideoIds === "string" ? [excludeVideoIds] : excludeVideoIds ?? [];
  const excludedVideoIds = new Set([previous, ...(retry ? requestedExclusions : [])].filter((id): id is string => Boolean(id)));
  const promise = resolveVideoUncached(title, artist, durMs, retry, key, excludedVideoIds, album);
  if (!retry) {
    inflight.set(key, promise);
    promise.finally(() => inflight.delete(key));
  }
  return promise;
}

async function resolveVideoUncached(
  title: string,
  artist: string,
  durMs: number,
  retry: boolean,
  key: string,
  excludedVideoIds: ReadonlySet<string>,
  album: string,
): Promise<string | null> {

  const query = [artist, title, album].filter(Boolean).join(" ").trim();
  const queryVariants = matchQueryVariants(title, artist, album);
  let candidates: YoutubeCandidate[] = [];

  if (!retry) {
    // Primero las dos fuentes principales en paralelo con álbum para desambiguar;
    // si no dan una coincidencia aceptable, se amplía a título/artista sin álbum.
    const [music, web] = await Promise.all([
      musicCandidates(query).catch(() => [] as YoutubeCandidate[]),
      videoCandidates(`${query} audio`).catch(() => [] as YoutubeCandidate[]),
    ]);
    candidates = [...music, ...web];
  } else {
    // El reintento busca una alternativa y excluye el video que ya falló.
    const variants = queryVariants.slice(0, 3);
    const results = await Promise.all(variants.map(async (q, i) => {
      const [music, videos] = await Promise.all([
        i === 0 ? musicCandidates(`${q} official audio`).catch(() => [] as YoutubeCandidate[]) : Promise.resolve([] as YoutubeCandidate[]),
        videoCandidates(`${q} audio`).catch(() => [] as YoutubeCandidate[]),
      ]);
      return [...music, ...videos];
    }));
    candidates = results.flat();
  }

  const rankCandidates = (items: YoutubeCandidate[]) => {
    const pool = retry && excludedVideoIds.size > 0
      ? items.filter((candidate) => !excludedVideoIds.has(candidate.videoId))
      : items;
    return pool
      .map((candidate) => ({ candidate, points: scoreYoutubeCandidate(candidate, title, artist, durMs, album) }))
      .filter((entry) => entry.points >= MIN_MATCH_SCORE)
      .sort((a, b) => b.points - a.points);
  };

  let ranked = rankCandidates(candidates);
  if (ranked.length === 0) {
    const broaderQueries = queryVariants.filter((q) => norm(q) !== norm(query)).slice(0, 3);
    const expanded = await Promise.all(broaderQueries.map(async (q) => {
      const [music, videos] = await Promise.all([
        musicCandidates(q).catch(() => [] as YoutubeCandidate[]),
        videoCandidates(`${q} audio`).catch(() => [] as YoutubeCandidate[]),
      ]);
      return [...music, ...videos];
    }));
    candidates = [...candidates, ...expanded.flat()];
    ranked = rankCandidates(candidates);

    // Last resort matches Metrolist's resilient Innertube path: use the maintained
    // parser if the public JSON/page shapes produce no acceptable song candidates.
    if (ranked.length === 0) {
      const parserFallbacks = await Promise.all(broaderQueries.slice(0, 2).map(videoCandidatesYoutubei));
      candidates = [...candidates, ...parserFallbacks.flat()];
      ranked = rankCandidates(candidates);
    }
  }
  if (ranked.length === 0) {
    if (negative.size > 500) negative.clear();
    negative.set(key, Date.now());
    return null;
  }
  const best = ranked[0].candidate;
  if (cache.size > 2000) cache.clear();
  cache.set(key, best.videoId);
  negative.delete(key);
  return best.videoId;
}

const radioCache = new Map<string, { at: number; tracks: Track[] }>();
const RADIO_TTL_MS = 10 * 60_000;

/** Radio de YouTube Music a partir de un video (recomendaciones infinitas). */
export async function radioFor(videoId: string): Promise<Track[]> {
  const hit = radioCache.get(videoId);
  if (hit && Date.now() - hit.at < RADIO_TTL_MS) return hit.tracks;
  try {
    const data = await innertube("next", {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true,
      enablePersistentPlaylistPanel: true,
      tunerSettingValue: "AUTOMIX_SETTING_NORMAL",
    });
    const items: any[] = [];
    collect(data, "playlistPanelVideoRenderer", items, 50);
    const out: Track[] = [];
    for (const it of items) {
      if (!it?.videoId || it.videoId === videoId) continue;
      const runs: any[] = it.longBylineText?.runs ?? it.shortBylineText?.runs ?? [];
      const artistRuns: string[] = [];
      let album: string | null = null;
      let sep = 0;
      for (const r of runs) {
        if (r.text === " • ") {
          sep++;
          continue;
        }
        if (sep === 0 && r.text !== " & " && r.text !== ", ") artistRuns.push(r.text);
        else if (sep === 1) album = r.text;
      }
      const thumbs = it.thumbnail?.thumbnails ?? [];
      out.push({
        key: `yt:${it.videoId}`,
        spotifyId: null,
        uri: null,
        title: it.title?.runs?.[0]?.text ?? "Sin título",
        artists: (artistRuns.length ? artistRuns : ["YouTube Music"]).map((n) => ({ id: null, name: n })),
        album: album ? { id: null, name: album } : null,
        image: thumbs[thumbs.length - 1]?.url ?? null,
        durationMs: toSeconds(it.lengthText?.runs?.[0]?.text) * 1000,
        explicit: false,
        videoId: it.videoId,
        source: "youtube",
      });
    }
    // Una lista vacía suele ser un fallo pasajero de YouTube: no se guarda.
    if (out.length > 0) {
      if (radioCache.size > 100) radioCache.clear();
      radioCache.set(videoId, { at: Date.now(), tracks: out });
    }
    return out;
  } catch {
    return [];
  }
}

const videoRadioCache = new Map<string, { at: number; tracks: Track[] }>();

/**
 * Radio de videos similares: usa el mix «RD…» de la página pública de YouTube
 * (cliente WEB), que trae videos parecidos al que suena, en lugar de la radio
 * musical de YouTube Music. Lo usa la sección Videos.
 */
export async function videoRadioFor(videoId: string): Promise<Track[]> {
  const hit = videoRadioCache.get(videoId);
  if (hit && Date.now() - hit.at < RADIO_TTL_MS) return hit.tracks;
  try {
    const res = await fetch("https://www.youtube.com/youtubei/v1/next?prettyPrint=false", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": UA,
        Origin: "https://www.youtube.com",
        Referer: "https://www.youtube.com/",
        Cookie: "SOCS=CAI; CONSENT=YES+1",
      },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20260708.00.00", hl: "es", gl: "US" } },
        videoId,
        playlistId: `RD${videoId}`,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) throw new Error(`video radio ${res.status}`);
    const data = await res.json();
    const items: any[] = [];
    collect(data, "playlistPanelVideoRenderer", items, 60);
    // Respaldo: si el mix no llega, usar los videos relacionados del panel lateral.
    if (items.length === 0) collect(data, "compactVideoRenderer", items, 60);
    const out: Track[] = [];
    const seen = new Set<string>([videoId]);
    for (const it of items) {
      const id = typeof it?.videoId === "string" ? it.videoId : "";
      if (!/^[\w-]{11}$/.test(id) || seen.has(id)) continue;
      const title: string =
        it.title?.runs?.map((r: any) => r?.text ?? "").join("") ?? it.title?.simpleText ?? "";
      if (!title.trim()) continue;
      seen.add(id);
      const bylineRuns: any[] = it.shortBylineText?.runs ?? it.longBylineText?.runs ?? [];
      const channel = bylineRuns.map((r) => r?.text ?? "").join("").trim() || "YouTube";
      const thumbs: any[] = it.thumbnail?.thumbnails ?? [];
      out.push({
        key: `yt:${id}`,
        spotifyId: null,
        uri: null,
        title: title.trim(),
        artists: [{ id: null, name: channel }],
        album: null,
        image: thumbs[thumbs.length - 1]?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        durationMs: toSeconds(it.lengthText?.runs?.[0]?.text ?? it.lengthText?.simpleText) * 1000,
        explicit: false,
        videoId: id,
        source: "youtube",
        isRecommended: true,
        recommendBadge: "Videos similares",
      });
      if (out.length >= 25) break;
    }
    if (out.length > 0) {
      if (videoRadioCache.size > 100) videoRadioCache.clear();
      videoRadioCache.set(videoId, { at: Date.now(), tracks: out });
    }
    return out;
  } catch {
    return [];
  }
}
