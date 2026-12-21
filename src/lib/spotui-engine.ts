import { createHash, createHmac } from "node:crypto";
import { parseSpotifyCredits } from "@/lib/track-credits";
import { cookies } from "next/headers";
import { isTrustedNativeRequest } from "@/lib/request-security";
import {
  normalizeSpotifyImageUrl,
  type SpAlbumLite,
  type SpArtist,
  type SpImage,
  type SpPlaylist,
  type SpTrack,
  type SpUser,
} from "@/lib/types";
import { mergeSpotifyTopTrackRanges, type SpotifyTopTracksRange } from "@/lib/spotify-top-tracks";

/* ============================================================================
 * Port directo de H4zh4n/Spotui:
 * - spotify/src/main/kotlin/com/metrolist/spotify/SpotifyAuth.kt
 * - spotify/src/main/kotlin/com/metrolist/spotify/SpotifyHashProvider.kt
 * - spotify/src/main/kotlin/com/metrolist/spotify/Spotify.kt
 *
 * No requiere Spotify Developer Client ID, ni Redirect URI, ni cuenta Premium.
 * ========================================================================== */

const TOKEN_URL = "https://open.spotify.com/api/token";
const SERVER_TIME_URL = "https://open.spotify.com/api/server-time";
const NUANCE_GIST_URL = "https://api.github.com/gists/22ed9c6ba463899e933427f7de1f0eef";
const GQL_URL = "https://api-partner.spotify.com/pathfinder/v2/query";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * Hashes de consultas persistidas del reproductor web de Spotify.
 * Primarios extraídos del bundle actual (web-player.da8b87c8.js) y del registro
 * comunitario; los alternativos son los hashes previos, que Spotify suele seguir
 * aceptando durante un tiempo. gqlQuery los prueba en cascada si uno caduca (412).
 */
export const GQL_HASHES: Record<string, string> = {
  profileAttributes: "08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0",
  libraryV3: "390c78e5b951029bad359785e69b07b536a509c581cbcd0aded5e5067f187455",
  fetchPlaylist: "243c0ba2736f16da721e3a227004bbcdb8df6c846f198bd478172e00aa1faf42",
  fetchLibraryTracks: "087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240",
  searchDesktop: "4801118d4a100f756e833d33984436a3899cff359c532f8fd3aaf174b60b3b49",
  queryArtistOverview: "5b9e64f43843fa3a9b6a98543600299b0a2cbbbccfdcdcef2402eb9c1017ca4c",
  getAlbum: "6a74b456cd1735c9193d9e8ec8cc5184cad7ce13572210315229db3975964361",
  queryWhatsNewFeed: "d889c8c936ab192af8ced595427f5ba2acdf63478fdc0a181c8d477f8322630e",
  areEntitiesInLibrary: "134337999233cc6fdd6b1e6dbf94841409f04a946c5c7b744b09ba0dfe5a85ed",
  addToPlaylist: "47b2a1234b17748d332dd0431534f22450e9ecbb3d5ddcdacbd83368636a0990",
  removeFromPlaylist: "47b2a1234b17748d332dd0431534f22450e9ecbb3d5ddcdacbd83368636a0990",
  moveItemsInPlaylist: "47b2a1234b17748d332dd0431534f22450e9ecbb3d5ddcdacbd83368636a0990",
  addToLibrary: "1ad0d40b3c09660d818b9e770eb1e84745dfbe941df159a64f8772b6fa2bfc3a",
  removeFromLibrary: "1ad0d40b3c09660d818b9e770eb1e84745dfbe941df159a64f8772b6fa2bfc3a",
  home: "76243c78b0e20ecdbe41b794dec8cbe73f75e585b0a7201b8d2e84578412847a",
  internalLinkRecommenderTrack: "eda0a1e9140af4114340bf3098980172dfd1003b65cfc980c36ab238dbfcef84",
};

/** Hashes anteriores por si Spotify rota y el primario deja de valer. */
const GQL_HASH_FALLBACKS: Record<string, string[]> = {
  profileAttributes: ["53bcb064f6cd18c23f752bc324a791194d20df612d8e1239c735144ab0399ced"],
  libraryV3: ["973e511ca44261fda7eebac8b653155e7caee3675abb4fb110cc1b8c78b091c3"],
  fetchPlaylist: [
    "86dde7b9d9356e2369414647cf6950cfed96e778e129cfdfc99aea6c1613b3b0",
    "346811f856fb0b7e4f6c59f8ebea78dd081c6e2fb01b77c954b26259d5fc6763",
  ],
  getAlbum: ["b9bfabef66ed756e5e13f68a942deb60bd4125ec1f1be8cc42769dc0259b4b10"],
  home: ["23e37f2e58d82d567f27080101d36609009d8c3676457b1086cb0acc55b72a5d"],
  queryWhatsNewFeed: ["3b53dede3c6054e8b7c962dd280eb6761c5d1c82b06b039f4110d76a62b4966b"],
  addToLibrary: ["7c5a69420e2bfae3da5cc4e14cbc8bb3f6090f80afc00ffc179177f19be3f33d"],
  removeFromLibrary: ["7c5a69420e2bfae3da5cc4e14cbc8bb3f6090f80afc00ffc179177f19be3f33d"],
};

interface Nuance {
  s: string;
  v: number;
}

// Último secreto TOTP conocido como respaldo si GitHub API limita las peticiones
const FALLBACK_NUANCE: Nuance = {
  s: "GM3TMMJTGYZTQNZVGM4DINJZHA4TGOBYGMZTCMRTGEYDSMJRHE4TEOBUG4YTCMRUGQ4DQOJUGQYTAMRRGA2TCMJSHE3TCMBY",
  v: 61,
};

let cachedNuance: { nuance: Nuance; fetchedAt: number } | null = null;
type WebPlayerToken = { accessToken: string; expiresAtMs: number; isAnonymous: boolean };
const tokenCache = new Map<string, WebPlayerToken>();
const MAX_CACHED_TOKENS = 500;

/** Huella de la sesión completa: con solo un trozo, dos cuentas podrían compartir token. */
function tokenCacheKey(spDc: string): string {
  return spDc ? `dc:${createHash("sha256").update(spDc).digest("hex")}` : "anon";
}

/** Guarda el token y, al llegar al tope, suelta los vencidos y después los más antiguos. */
function rememberToken(key: string, token: WebPlayerToken): void {
  tokenCache.delete(key);
  if (tokenCache.size >= MAX_CACHED_TOKENS) {
    const now = Date.now();
    for (const [cachedKey, cached] of tokenCache) if (cached.expiresAtMs <= now) tokenCache.delete(cachedKey);
    for (const oldest of tokenCache.keys()) {
      if (tokenCache.size < MAX_CACHED_TOKENS) break;
      tokenCache.delete(oldest);
    }
  }
  tokenCache.set(key, token);
}
let topTracksRestQuotaBlocked = false;

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = input.toUpperCase().replace(/=+$/g, "");
  const output: number[] = [];
  let buffer = 0;
  let bitsLeft = 0;
  for (const c of cleaned) {
    const value = alphabet.indexOf(c);
    if (value < 0) continue;
    buffer = (buffer << 5) | value;
    bitsLeft += 5;
    if (bitsLeft >= 8) {
      bitsLeft -= 8;
      output.push((buffer >> bitsLeft) & 0xff);
    }
  }
  return Buffer.from(output);
}

function generateTotp(secret: string, serverTimeSec: number): string {
  const key = base32Decode(secret);
  const timeStep = BigInt(Math.floor(serverTimeSec / 30));
  const timeBytes = Buffer.alloc(8);
  timeBytes.writeBigInt64BE(timeStep);
  const hmac = createHmac("sha1", key).update(timeBytes).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

async function fetchNuance(): Promise<Nuance> {
  if (cachedNuance && Date.now() - cachedNuance.fetchedAt < 30 * 60_000) {
    return cachedNuance.nuance;
  }
  try {
    const res = await fetch(NUANCE_GIST_URL, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const gist = (await res.json()) as { files?: Record<string, { content?: string }> };
    const firstFile = Object.values(gist.files ?? {})[0]?.content;
    if (!firstFile) throw new Error("Empty gist");
    const nuances = JSON.parse(firstFile) as Nuance[];
    const latest = nuances.reduce((a, b) => (b.v > a.v ? b : a));
    cachedNuance = { nuance: latest, fetchedAt: Date.now() };
    return latest;
  } catch {
    return cachedNuance?.nuance ?? FALLBACK_NUANCE;
  }
}

async function fetchServerTime(): Promise<number> {
  try {
    const res = await fetch(SERVER_TIME_URL, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { serverTime?: number };
    return data.serverTime ?? Math.floor(Date.now() / 1000);
  } catch {
    return Math.floor(Date.now() / 1000);
  }
}

/**
 * Obtiene un token del Web Player de Spotify usando TOTP (igual que SpotifyAuth.kt).
 * - Si se pasa `spDc`, devuelve el token personal de la cuenta (requireAnonymous = false).
 * - Si no se pasa `spDc`, devuelve un token WebPlayer anónimo válido para catálogo/GQL.
 */
export async function fetchWebPlayerToken(
  spDc = "",
  spKey = "",
): Promise<{ accessToken: string; expiresAtMs: number; isAnonymous: boolean }> {
  const cacheKey = tokenCacheKey(spDc);
  const cached = tokenCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAtMs - 60_000) {
    return cached;
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const nuance = await fetchNuance();
      const serverTime = await fetchServerTime();
      const totp = generateTotp(nuance.s, serverTime);
      const url = `${TOKEN_URL}?reason=transport&productType=web-player&totp=${totp}&totpServer=${totp}&totpVer=${nuance.v}`;
      const headers: Record<string, string> = {
        "User-Agent": USER_AGENT,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "es,en;q=0.9",
        Origin: "https://open.spotify.com",
        Referer: "https://open.spotify.com/",
      };
      if (spDc) {
        headers.Cookie = spKey ? `sp_dc=${spDc}; sp_key=${spKey}` : `sp_dc=${spDc}`;
      }

      const res = await fetch(url, { headers, cache: "no-store" });
      if (!res.ok) throw new Error(`Spotify token HTTP ${res.status}`);
      const data = (await res.json()) as {
        accessToken?: string;
        accessTokenExpirationTimestampMs?: number;
        isAnonymous?: boolean;
      };
      if (!data.accessToken) throw new Error("Empty accessToken");
      if (spDc && data.isAnonymous) {
        throw new Error("sp_dc inválida o expirada (Spotify devolvió sesión anónima)");
      }
      const entry = {
        accessToken: data.accessToken,
        expiresAtMs: data.accessTokenExpirationTimestampMs ?? Date.now() + 3600_000,
        isAnonymous: Boolean(data.isAnonymous),
      };
      rememberToken(cacheKey, entry);
      return entry;
    } catch (e) {
      lastErr = e as Error;
    }
  }
  throw lastErr ?? new Error("No se pudo generar el token de Spotify");
}

export interface SpotuiSessionInfo {
  token: string;
  mode: "sp_dc" | "oauth" | "profile" | "guest";
  spDc?: string;
  profileUserId?: string;
  profileName?: string;
  profileAvatar?: string;
}

function safeDecode(v?: string | null): string {
  if (!v) return "";
  try {
    return decodeURIComponent(v).trim();
  } catch {
    return v.trim();
  }
}

/** Resuelve cookies web o credenciales cifradas del shell Android de confianza. */
export async function resolveSpotuiSession(reqHeaders?: Headers): Promise<SpotuiSessionInfo> {
  const store = await cookies();
  const trustedNative = Boolean(reqHeaders && isTrustedNativeRequest({ headers: reqHeaders }));
  const hdrDc = trustedNative ? (reqHeaders?.get("x-sp-dc")?.trim() ?? "") : "";
  const hdrKey = trustedNative ? (reqHeaders?.get("x-sp-key")?.trim() ?? "") : "";
  const hdrUser = safeDecode(reqHeaders?.get("x-sp-user"));
  const hdrName = safeDecode(reqHeaders?.get("x-sp-name"));
  const hdrAvatar = safeDecode(reqHeaders?.get("x-sp-avatar"));
  const hdrMode = reqHeaders?.get("x-sp-mode")?.trim() ?? "";

  const spDc = (hdrDc || store.get("sp_dc")?.value || process.env.SPOTIFY_SP_DC || "").trim();
  const spKey = (hdrKey || store.get("sp_key")?.value || "").trim();
  const directToken = (store.get("sp_direct_token")?.value ?? "").trim();
  const profileUserId = (hdrUser || store.get("sp_user")?.value || "").trim();

  if (spDc && hdrMode !== "guest" && hdrMode !== "profile") {
    try {
      const tok = await fetchWebPlayerToken(spDc, spKey);
      return { token: tok.accessToken, mode: "sp_dc", spDc };
    } catch {
      // Si la sp_dc caducó, continúa al siguiente método disponible
    }
  }

  if (directToken && hdrMode !== "guest") {
    return { token: directToken, mode: "sp_dc" };
  }

  const oauthAt = store.get("sp_at")?.value;
  const oauthExp = Number(store.get("sp_exp")?.value ?? 0);
  if (oauthAt && Date.now() < oauthExp - 30_000 && hdrMode !== "guest" && hdrMode !== "profile") {
    return { token: oauthAt, mode: "oauth" };
  }

  const anon = await fetchWebPlayerToken();
  if (profileUserId && hdrMode !== "guest") {
    return {
      token: anon.accessToken,
      mode: "profile",
      profileUserId,
      profileName: hdrName || undefined,
      profileAvatar: hdrAvatar || undefined,
    };
  }
  return {
    token: anon.accessToken,
    mode: "guest",
    profileName: hdrName || undefined,
  };
}

/* -------------------------------------------------------------------------- */
/*  Cliente GraphQL Pathfinder (api-partner.spotify.com/pathfinder/v2/query)  */
/* -------------------------------------------------------------------------- */

 

export async function gqlQuery(
  token: string,
  operationName: string,
  variables: Record<string, unknown> = {},
   
): Promise<any> {
  const primary = GQL_HASHES[operationName];
  if (!primary) throw new Error(`Unknown GQL operation: ${operationName}`);
  const candidates = [primary, ...(GQL_HASH_FALLBACKS[operationName] ?? [])];

  let lastError: Error | null = null;
  for (const sha256Hash of candidates) {
    const res = await fetch(GQL_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json;charset=UTF-8",
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        "app-platform": "WebPlayer",
        Origin: "https://open.spotify.com",
        Referer: "https://open.spotify.com/",
      },
      body: JSON.stringify({
        variables,
        operationName,
        extensions: { persistedQuery: { version: 1, sha256Hash } },
      }),
      cache: "no-store",
    });

    // 412 = "Invalid query hash": Spotify rotó el hash, probamos el siguiente.
    if (res.status === 412) {
      lastError = new Error(`GQL ${operationName}: hash caducado (412)`);
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`GQL ${operationName} HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    const msg = data?.errors?.[0]?.message ?? "";
    if (/PersistedQueryNotFound/i.test(msg)) {
      lastError = new Error(`GQL ${operationName}: PersistedQueryNotFound`);
      continue;
    }
    return data;
  }
  throw lastError ?? new Error(`GQL ${operationName} sin hash válido`);
}

export async function spclientGet(token: string, url: string): Promise<any> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "app-platform": "WebPlayer",
      Origin: "https://open.spotify.com",
      Referer: "https://open.spotify.com/",
    },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`spclient HTTP ${res.status}`);
  return res.json();
}

/* -------------------------------------------------------------------------- */
/*  Conversores GQL → Modelos de nuestra UI (idénticos a Spotify.kt)          */
/* -------------------------------------------------------------------------- */

function parseGqlImages(sources: any[] | undefined): SpImage[] {
  if (!Array.isArray(sources)) return [];
  return sources
    .filter((s) => typeof s?.url === "string")
    .map((s) => ({
      url: s.url as string,
      width: typeof s.width === "number" ? s.width : null,
      height: typeof s.height === "number" ? s.height : null,
    }));
}

function parseGqlPlaylistImages(imagesObj: any): SpImage[] {
  const items = imagesObj?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((g: any) => parseGqlImages(g?.sources));
}

function parseGqlSimpleArtist(artistObj: any): { id: string; name: string; uri: string } | null {
  const uri: string | undefined = artistObj?.uri;
  const name: string = artistObj?.profile?.name ?? artistObj?.name ?? "";
  if (!uri && !name) return null;
  const id = uri ? uri.split(":").pop() ?? "" : "";
  return { id, name, uri: uri ?? (id ? `spotify:artist:${id}` : "") };
}

function parseGqlTrackDurationMs(trackData: any): number {
  const d1 = trackData?.duration?.totalMilliseconds;
  if (typeof d1 === "number" && d1 > 0) return d1;
  const d2 = trackData?.durationMs ?? trackData?.duration_ms;
  if (typeof d2 === "number" && d2 > 0) return d2;
  const d3 = trackData?.trackDuration?.totalMilliseconds;
  if (typeof d3 === "number" && d3 > 0) return d3;
  return 0;
}

export function parseGqlTrack(trackData: any, albumOverride?: SpAlbumLite, uriOverride?: string): SpTrack | null {
  if (!trackData || typeof trackData !== "object") return null;
  const uri: string = uriOverride ?? trackData.uri ?? trackData._uri ?? "";
  const id = uri ? uri.split(":").pop() ?? null : (trackData.id ?? null);
  const name: string = trackData.name ?? "";
  if (!name) return null;

  const rawArtists: any[] = trackData.artists?.items ?? trackData.firstArtist?.items ?? [];
  const artists = rawArtists
    .map(parseGqlSimpleArtist)
    .filter((a): a is { id: string; name: string; uri: string } => Boolean(a));

  let album: SpAlbumLite | undefined = albumOverride;
  if (!album && trackData.albumOfTrack) {
    const al = trackData.albumOfTrack;
    const alUri: string = al.uri ?? "";
    const alId = alUri ? alUri.split(":").pop() ?? null : (al.id ?? null);
    album = {
      id: alId,
      name: al.name ?? "",
      uri: alUri || (alId ? `spotify:album:${alId}` : undefined),
      images: parseGqlImages(al.coverArt?.sources),
    };
  }

  const explicit =
    trackData.contentRating?.label === "EXPLICIT" || Boolean(trackData.explicit);

  return {
    id,
    name,
    uri: uri || (id ? `spotify:track:${id}` : ""),
    type: "track",
    duration_ms: parseGqlTrackDurationMs(trackData),
    explicit,
    artists,
    album,
  };
}

/* -------------------------------------------------------------------------- */
/*  Operaciones de alto nivel (portadas de Spotify.kt y Api.kt)               */
/* -------------------------------------------------------------------------- */

export async function spotuiGetMe(session: SpotuiSessionInfo): Promise<SpUser & { authMode?: string }> {
  if (session.mode === "sp_dc" || session.mode === "oauth") {
    try {
      const r = await gqlQuery(session.token, "profileAttributes");
      const profile = r?.data?.me?.profile;
      if (profile) {
        const uri: string = profile.uri ?? "";
        return {
          id: uri.split(":").pop() || "me",
          display_name: profile.name ?? "Mi Spotify",
          images: parseGqlImages(profile.avatar?.sources),
          product: "spotui",
          authMode: "sp_dc",
        };
      }
    } catch {
      // Fallback a REST /v1/me
      try {
        const res = await fetch("https://api.spotify.com/v1/me", {
          headers: { Authorization: `Bearer ${session.token}` },
          cache: "no-store",
        });
        if (res.ok) {
          const u = (await res.json()) as SpUser;
          return { ...u, authMode: session.mode };
        }
      } catch {
        /* ignore */
      }
    }
  }

  if (session.mode === "profile" && session.profileUserId) {
    try {
      const p = await fetchUserProfileView(session.token, session.profileUserId);
      const name = p?.name || session.profileName || session.profileUserId;
      const img = normalizeSpotifyImageUrl(p?.image_url || session.profileAvatar || null);
      return {
        id: session.profileUserId,
        display_name: name,
        images: img ? [{ url: img }] : [],
        product: "spotui",
        authMode: "profile",
      };
    } catch {
      return {
        id: session.profileUserId,
        display_name: session.profileName || session.profileUserId,
        images: session.profileAvatar ? [{ url: session.profileAvatar }] : [],
        product: "spotui",
        authMode: "profile",
      };
    }
  }

  return {
    id: "guest",
    display_name: session.profileName || "Invitado",
    images: [],
    product: "spotui",
    authMode: "guest",
  };
}

const profileViewCache = new Map<string, { data: any; at: number }>();

export async function fetchUserProfileView(token: string, userId: string): Promise<any> {
  const key = userId.toLowerCase();
  const hit = profileViewCache.get(key);
  if (hit && Date.now() - hit.at < 120_000) return hit.data;
  const data = await spclientGet(
    token,
    `https://spclient.wg.spotify.com/user-profile-view/v3/profile/${encodeURIComponent(userId)}?playlist_limit=50&artist_limit=50&market=from_token`,
  );
  if (profileViewCache.size > 200) profileViewCache.clear();
  profileViewCache.set(key, { data, at: Date.now() });
  return data;
}

export interface SpotifyUserCandidate {
  id: string;
  displayName: string;
  avatar: string | null;
  playlistsCount: number;
  artistsCount: number;
  followersCount: number;
}

/**
 * Busca perfiles reales de Spotify por usuario, correo o nombre (sin necesidad de OAuth ni F12).
 * Enriquece los resultados con sus playlists y artistas recientes desde user-profile-view/v3.
 */
export async function spotuiSearchUsers(
  token: string,
  rawQuery: string,
): Promise<SpotifyUserCandidate[]> {
  const q = rawQuery.trim();
  if (!q) return [];

  // Si pegaron un link open.spotify.com/user/XXX o spotify:user:XXX
  const urlMatch = q.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?user\/([^/?#&\s]+)/i);
  const uriMatch = q.match(/spotify:user:([^:\s]+)/i);
  const directId = urlMatch?.[1] ? decodeURIComponent(urlMatch[1]) : uriMatch?.[1] ?? null;

  if (directId) {
    try {
      const p = await fetchUserProfileView(token, directId);
      if (p && (p.uri || p.name)) {
        return [
          {
            id: directId,
            displayName: p.name ?? directId,
            avatar: p.image_url ?? null,
            playlistsCount: p.total_public_playlists_count ?? p.public_playlists?.length ?? 0,
            artistsCount: p.recently_played_artists?.length ?? 0,
            followersCount: p.followers_count ?? 0,
          },
        ];
      }
    } catch {
      /* continúa a búsqueda general */
    }
  }

  // Si escribieron un email (ej. juan.perez@gmail.com), buscamos la parte local y su versión con espacios
  const terms: string[] = [];
  if (q.includes("@")) {
    const local = q.split("@")[0].trim();
    if (local) {
      terms.push(local);
      const spaced = local.replace(/[._-]+/g, " ").replace(/\d+$/g, "").trim();
      if (spaced && spaced !== local) terms.push(spaced);
    }
  } else {
    terms.push(q.replace(/^@/, ""));
  }

  const candidateMap = new Map<string, { id: string; displayName: string; avatar: string | null }>();

  // Si parece un username exacto sin espacios, probamos también perfil directo en paralelo
  const directCheckPromise = !q.includes(" ") && !q.includes("@")
    ? fetchUserProfileView(token, q.replace(/^@/, "")).catch(() => null)
    : Promise.resolve(null);

  const searchPromises = terms.map((term) =>
    gqlQuery(token, "searchDesktop", {
      searchTerm: term,
      offset: 0,
      limit: 8,
      numberOfTopResults: 5,
      includeAudiobooks: false,
      includeArtistHasConcertsField: false,
      includePreReleases: false,
      includeLocalConcertsField: false,
      includeAuthors: false,
    }).catch(() => null),
  );

  const [directProfile, ...searchResults] = await Promise.all([directCheckPromise, ...searchPromises]);

  if (directProfile && (directProfile.uri || directProfile.name)) {
    const cleanId = (directProfile.uri?.split(":").pop() ?? q.replace(/^@/, "")).trim();
    candidateMap.set(cleanId, {
      id: cleanId,
      displayName: directProfile.name ?? cleanId,
      avatar: directProfile.image_url ?? null,
    });
  }

  for (const r of searchResults) {
    const rawUsers: any[] = r?.data?.searchV2?.users?.items ?? [];
    for (const u of rawUsers) {
      const d = u?.data;
      if (!d || d.__typename !== "User") continue;
      const id: string = d.id ?? d.username ?? d.uri?.split(":").pop() ?? "";
      if (!id || candidateMap.has(id)) continue;
      const sources: any[] = d.avatar?.sources ?? [];
      const avatar = sources[sources.length - 1]?.url ?? sources[0]?.url ?? null;
      candidateMap.set(id, {
        id,
        displayName: d.displayName ?? d.username ?? id,
        avatar,
      });
    }
  }

  const candidates = Array.from(candidateMap.values()).slice(0, 8);
  const enriched = await Promise.all(
    candidates.map(async (c) => {
      try {
        const p = await fetchUserProfileView(token, c.id);
        return {
          id: c.id,
          displayName: p?.name || c.displayName,
          avatar: p?.image_url || c.avatar,
          playlistsCount: p?.total_public_playlists_count ?? p?.public_playlists?.length ?? 0,
          artistsCount: p?.recently_played_artists?.length ?? 0,
          followersCount: p?.followers_count ?? 0,
        } satisfies SpotifyUserCandidate;
      } catch {
        return {
          id: c.id,
          displayName: c.displayName,
          avatar: c.avatar,
          playlistsCount: 0,
          artistsCount: 0,
          followersCount: 0,
        } satisfies SpotifyUserCandidate;
      }
    }),
  );

  // Ordenar priorizando perfiles con playlists, artistas recientes y seguidores
  return enriched.sort((a, b) => {
    const scoreA = a.playlistsCount * 5 + a.artistsCount * 3 + Math.min(a.followersCount, 50);
    const scoreB = b.playlistsCount * 5 + b.artistsCount * 3 + Math.min(b.followersCount, 50);
    return scoreB - scoreA;
  });
}

export interface HomeSectionItem {
  kind: "playlist" | "album" | "artist";
  id: string;
  uri: string;
  name: string;
  subtitle: string;
  image: string | null;
}

export interface HomeSection {
  title: string;
  items: HomeSectionItem[];
}

export async function spotuiGetHomeFeed(token: string): Promise<{ greeting: string; sections: HomeSection[] }> {
  const r = await gqlQuery(token, "home", {
    homeEndUserIntegration: "INTEGRATION_WEB_PLAYER",
    timeZone: "America/Mexico_City",
    sp_t: "",
    facet: "",
    sectionItemsLimit: 14,
    includeEpisodeContentRatingsV2: false,
  });

  const homeData = r?.data?.home;
  const greeting: string = homeData?.greeting?.transformedLabel ?? "";
  const rawSections: any[] = homeData?.sectionContainer?.sections?.items ?? [];
  const sections: HomeSection[] = [];
  const seenTitles = new Set<string>();

  for (const sec of rawSections) {
    const title: string =
      sec?.data?.title?.transformedLabel ??
      sec?.data?.title?.translatedBaseText ??
      sec?.data?.title?.text ??
      "";
    const rawItems: any[] = sec?.sectionItems?.items ?? [];
    const items: HomeSectionItem[] = [];
    const seenUris = new Set<string>();

    for (const it of rawItems) {
      const wrapper = it?.content?.__typename;
      const d = it?.content?.data;
      if (!d || typeof d !== "object") continue;
      const uri: string = d.uri ?? "";
      if (!uri || seenUris.has(uri)) continue;
      seenUris.add(uri);
      const id = uri.split(":").pop() ?? "";
      if (!id) continue;

      if (wrapper === "PlaylistResponseWrapper" || d.__typename === "Playlist") {
        const img = d.images?.items?.[0]?.sources?.[0]?.url ?? null;
        const owner = d.ownerV2?.data?.name ?? "Spotify";
        items.push({
          kind: "playlist",
          id,
          uri,
          name: d.name ?? "Playlist",
          subtitle: d.description ? stripHtml(d.description) : `De ${owner}`,
          image: img,
        });
      } else if (wrapper === "AlbumResponseWrapper" || d.__typename === "Album") {
        const img = d.coverArt?.sources?.[0]?.url ?? null;
        const artists = (d.artists?.items ?? [])
          .map((a: any) => a?.profile?.name)
          .filter(Boolean)
          .join(", ");
        items.push({
          kind: "album",
          id,
          uri,
          name: d.name ?? "Álbum",
          subtitle: artists || "Álbum",
          image: img,
        });
      } else if (wrapper === "ArtistResponseWrapper" || d.__typename === "Artist") {
        const img = d.visuals?.avatarImage?.sources?.[0]?.url ?? null;
        items.push({
          kind: "artist",
          id,
          uri,
          name: d.profile?.name ?? "Artista",
          subtitle: "Artista",
          image: img,
        });
      }
    }

    if (items.length > 0) {
      const cleanTitle = title || "Recomendado para ti";
      const key = cleanTitle.toLowerCase();
      if (!seenTitles.has(key)) {
        seenTitles.add(key);
        sections.push({ title: cleanTitle, items });
      }
    }
  }

  return { greeting, sections };
}

function stripHtml(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .trim();
}

export async function spotuiGetMyPlaylists(
  session: SpotuiSessionInfo,
  limit = 50,
  offset = 0,
): Promise<{ items: SpPlaylist[]; total: number; limit: number; next: string | null }> {
  if (session.mode === "sp_dc" || session.mode === "oauth") {
    const r = await gqlQuery(session.token, "libraryV3", {
      filters: ["Playlists"],
      order: null,
      textFilter: "",
      features: ["LIKED_SONGS", "YOUR_EPISODES_V2", "PRERELEASES", "EVENTS"],
      limit,
      offset,
      flatten: true,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: false,
    });
    const lib = r?.data?.me?.libraryV3;
    const rawItems: any[] = lib?.items ?? [];
    const items: SpPlaylist[] = [];
    for (const el of rawItems) {
      const wrapper = el?.item;
      const tn: string = wrapper?.__typename ?? "";
      if (!tn.toLowerCase().includes("playlist")) continue;
      const d = wrapper?.data;
      if (!d || d.__typename !== "Playlist") continue;
      const uri: string = wrapper._uri ?? d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      if (!id) continue;
      const ownerData = d.ownerV2?.data;
      items.push({
        id,
        name: d.name ?? "Playlist",
        uri: uri || `spotify:playlist:${id}`,
        description: stripHtml(d.description),
        images: parseGqlPlaylistImages(d.images),
        owner: {
          id: ownerData?.uri?.split(":").pop() ?? ownerData?.id ?? "spotify",
          display_name: ownerData?.name ?? "Spotify",
        },
      });
    }
    const total: number = lib?.totalCount ?? items.length;
    const next = offset + items.length < total && items.length > 0 ? `me/playlists?limit=${limit}&offset=${offset + limit}` : null;
    return { items, total, limit, next };
  }

  if (session.mode === "profile" && session.profileUserId) {
    try {
      const p = await fetchUserProfileView(session.token, session.profileUserId);
      const raw: any[] = p?.public_playlists ?? [];
      const items: SpPlaylist[] = [];
      for (const pl of raw) {
        const uri: string = pl?.uri ?? "";
        const id = uri.split(":").pop() ?? "";
        if (!id) continue;
        const imgUrl = normalizeSpotifyImageUrl(pl.image_url);
        items.push({
          id,
          name: pl.name ?? "Playlist",
          uri,
          images: imgUrl ? [{ url: imgUrl }] : [],
          owner: {
            id: pl.owner_uri?.split(":").pop() ?? session.profileUserId!,
            display_name: pl.owner_name ?? p?.name ?? session.profileUserId!,
          },
        });
      }
      if (items.length > 0) {
        return { items, total: items.length, limit, next: null };
      }
    } catch {
      /* fallthrough a playlists recomendadas */
    }
  }

  // Modo invitado: playlists destacadas del Home de Spotify
  try {
    const home = await spotuiGetHomeFeed(session.token);
    const seen = new Set<string>();
    const items: SpPlaylist[] = [];
    for (const sec of home.sections) {
      for (const it of sec.items) {
        if (it.kind === "playlist" && !seen.has(it.id)) {
          seen.add(it.id);
          items.push({
            id: it.id,
            name: it.name,
            uri: it.uri,
            description: it.subtitle,
            images: it.image ? [{ url: it.image }] : [],
            owner: { id: "spotify", display_name: "Spotify" },
          });
        }
      }
    }
    return { items, total: items.length, limit, next: null };
  } catch {
    return { items: [], total: 0, limit, next: null };
  }
}

export async function spotuiGetMyAlbums(
  session: SpotuiSessionInfo,
  limit = 50,
  offset = 0,
): Promise<{ items: { album: SpAlbumLite }[]; total: number; limit: number; next: string | null }> {
  if (session.mode === "sp_dc" || session.mode === "oauth") {
    const r = await gqlQuery(session.token, "libraryV3", {
      filters: ["Albums"],
      order: null,
      textFilter: "",
      features: ["LIKED_SONGS", "YOUR_EPISODES_V2", "PRERELEASES", "EVENTS"],
      limit,
      offset,
      flatten: false,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: true,
    });
    const lib = r?.data?.me?.libraryV3;
    const rawItems: any[] = lib?.items ?? [];
    const items: { album: SpAlbumLite }[] = [];
    for (const el of rawItems) {
      const wrapper = el?.item;
      const tn: string = wrapper?.__typename ?? "";
      if (!tn.toLowerCase().includes("album")) continue;
      const d = wrapper?.data;
      if (!d) continue;
      const uri: string = wrapper._uri ?? d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      if (!id || !d.name) continue;
      const artists = (d.artists?.items ?? [])
        .map(parseGqlSimpleArtist)
        .filter((a: any): a is { id: string; name: string; uri: string } => Boolean(a));
      items.push({
        album: {
          id,
          name: d.name,
          uri: uri || `spotify:album:${id}`,
          images: parseGqlImages(d.coverArt?.sources),
          artists,
          release_date: d.date?.year ? String(d.date.year) : undefined,
        },
      });
    }
    const total: number = lib?.totalCount ?? items.length;
    const next = offset + items.length < total && items.length > 0 ? `me/albums?limit=${limit}&offset=${offset + limit}` : null;
    return { items, total, limit, next };
  }

  return { items: [], total: 0, limit, next: null };
}

export async function spotuiGetMyArtists(
  session: SpotuiSessionInfo,
  limit = 50,
  offset = 0,
): Promise<{ artists: { items: SpArtist[]; total: number; limit: number; next: string | null } }> {
  if (session.mode === "sp_dc" || session.mode === "oauth") {
    const r = await gqlQuery(session.token, "libraryV3", {
      filters: ["Artists"],
      order: null,
      textFilter: "",
      features: ["LIKED_SONGS", "YOUR_EPISODES_V2", "PRERELEASES", "EVENTS"],
      limit,
      offset,
      flatten: false,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: true,
    });
    const lib = r?.data?.me?.libraryV3;
    const rawItems: any[] = lib?.items ?? [];
    const items: SpArtist[] = [];
    for (const el of rawItems) {
      const wrapper = el?.item;
      const tn: string = wrapper?.__typename ?? "";
      if (!tn.toLowerCase().includes("artist")) continue;
      const d = wrapper?.data;
      if (!d) continue;
      const uri: string = wrapper._uri ?? d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      const name: string = d.profile?.name ?? d.name ?? "";
      if (!id || !name) continue;
      items.push({
        id,
        name,
        uri: uri || `spotify:artist:${id}`,
        images: parseGqlImages(d.visuals?.avatarImage?.sources),
      });
    }
    const total: number = lib?.totalCount ?? items.length;
    const next =
      offset + rawItems.length < total && rawItems.length > 0
        ? `me/following?type=artist&limit=${limit}&offset=${offset + rawItems.length}`
        : null;
    return { artists: { items, total, limit, next } };
  }

  if (session.mode === "profile" && session.profileUserId) {
    try {
      const p = await fetchUserProfileView(session.token, session.profileUserId);
      const raw: any[] = p?.recently_played_artists ?? [];
      const items: SpArtist[] = [];
      for (const a of raw) {
        const uri: string = a?.uri ?? "";
        const id = uri.split(":").pop() ?? "";
        if (!id || !a?.name) continue;
        const imgUrl = normalizeSpotifyImageUrl(a.image_url);
        items.push({
          id,
          name: a.name,
          uri,
          images: imgUrl ? [{ url: imgUrl }] : [],
        });
      }
      if (items.length > 0) {
        return { artists: { items, total: items.length, limit, next: null } };
      }
    } catch {
      /* fallthrough */
    }
  }

  // Modo invitado o perfil sin artistas recientes: artistas populares del Home de Spotify
  try {
    const home = await spotuiGetHomeFeed(session.token);
    const items: SpArtist[] = [];
    const seen = new Set<string>();
    for (const sec of home.sections) {
      for (const it of sec.items) {
        if (it.kind === "artist" && !seen.has(it.id)) {
          seen.add(it.id);
          items.push({
            id: it.id,
            name: it.name,
            uri: it.uri,
            images: it.image ? [{ url: it.image }] : [],
          });
        }
      }
    }
    return { artists: { items, total: items.length, limit, next: null } };
  } catch {
    return { artists: { items: [], total: 0, limit, next: null } };
  }
}

/**
 * Algoritmo de Gustos en Servidor (Top Artists reales del usuario en Spotify):
 * Pondera y fusiona:
 *  1) Artistas escuchados recientemente en el perfil de Spotify (`user-profile-view/v3` -> +6 pts)
 *  2) Artistas seguidos en `libraryV3` (+5 pts)
 *  3) Frecuencia de aparición en «Tus me gusta» (`fetchLibraryTracks` -> +3 pts por canción)
 *  4) Frecuencia de aparición en las playlists del usuario (`libraryV3` + `fetchPlaylist` -> +2 pts por canción)
 */
export async function spotuiGetTopArtists(
  session: SpotuiSessionInfo,
): Promise<{ items: SpArtist[]; total: number; limit: number; next: null }> {
  const scores = new Map<string, { artist: SpArtist; score: number }>();

  const bump = (id: string | null | undefined, name: string, images: SpImage[] | undefined, weight: number) => {
    const cleanName = (name ?? "").trim();
    if (!cleanName) return;
    const key = (id && id.length > 5 ? id : cleanName.toLowerCase());
    const existing = scores.get(key);
    if (existing) {
      existing.score += weight;
      if ((!existing.artist.images || existing.artist.images.length === 0) && images && images.length > 0) {
        existing.artist.images = images;
      }
    } else {
      const resolvedId = id && id.length > 5 ? id : cleanName;
      scores.set(key, {
        artist: {
          id: resolvedId,
          name: cleanName,
          uri: `spotify:artist:${resolvedId}`,
          images: images ?? [],
        },
        score: weight,
      });
    }
  };

  if (session.mode === "sp_dc" || session.mode === "oauth") {
    const [meInfo, followedRes, likedRes, myPlaylistsRes] = await Promise.all([
      spotuiGetMe(session).catch(() => null),
      spotuiGetMyArtists(session, 30, 0).catch(() => ({ artists: { items: [] as SpArtist[] } })),
      spotuiGetLikedTracks(session, 50, 0).catch(() => ({ items: [] as { added_at: string; track: SpTrack }[] })),
      spotuiGetMyPlaylists(session, 10, 0).catch(() => ({ items: [] as SpPlaylist[] })),
    ]);

    // 1) Artistas recientes del perfil en spclient
    if (meInfo?.id && meInfo.id !== "guest") {
      const prof = await fetchUserProfileView(session.token, meInfo.id).catch(() => null);
      for (const a of prof?.recently_played_artists ?? []) {
        const uri: string = a?.uri ?? "";
        const id = uri.split(":").pop() ?? "";
        const img = normalizeSpotifyImageUrl(a?.image_url);
        bump(id, a?.name ?? "", img ? [{ url: img }] : [], 6);
      }
    }

    // 2) Artistas seguidos en libraryV3
    for (const a of followedRes.artists.items) {
      bump(a.id, a.name, a.images, 5);
    }

    // 3) Artistas de «Tus me gusta» (frecuencia ponderada)
    for (const item of likedRes.items) {
      const albumImgs = item.track.album?.images;
      for (const art of item.track.artists ?? []) {
        bump(art.id, art.name, albumImgs, 3);
      }
    }

    // 4) Artistas dentro de las primeras playlists del usuario
    const samplePlaylists = myPlaylistsRes.items.slice(0, 2);
    if (samplePlaylists.length > 0) {
      const plTracksList = await Promise.all(
        samplePlaylists.map((pl) => spotuiGetPlaylistItems(session.token, pl.id, 35, 0).catch(() => null)),
      );
      for (const plData of plTracksList) {
        for (const it of plData?.items ?? []) {
          const albumImgs = it.track.album?.images;
          for (const art of it.track.artists ?? []) {
            bump(art.id, art.name, albumImgs, 2);
          }
        }
      }
    }
  } else {
    const followed = await spotuiGetMyArtists(session, 20, 0);
    for (const a of followed.artists.items) {
      bump(a.id, a.name, a.images, 4);
    }
  }

  const ranked = Array.from(scores.values())
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.artist)
    .slice(0, 20);

  if (ranked.length > 0) {
    return { items: ranked, total: ranked.length, limit: 20, next: null };
  }

  const fallback = await spotuiGetMyArtists(session, 20, 0);
  return { items: fallback.artists.items, total: fallback.artists.total, limit: 20, next: null };
}

/**
 * Obtiene las canciones principales del gusto del usuario combinando:
 * 1) «Tus me gusta» reales de Spotify (`fetchLibraryTracks`)
 * 2) Canciones de sus playlists personales
 * 3) Los mejores temas de sus artistas con mayor afinidad
 */
export async function spotuiGetTopTracks(
  session: SpotuiSessionInfo,
): Promise<{ items: SpTrack[]; total: number; limit: number; next: null }> {
  const collected: SpTrack[] = [];
  const seen = new Set<string>();

  const pushTrack = (t: SpTrack | null | undefined) => {
    if (!t?.id || seen.has(t.id)) return;
    seen.add(t.id);
    collected.push(t);
  };

  if (session.mode === "sp_dc" || session.mode === "oauth") {
    const [likedRes, myPlRes] = await Promise.all([
      spotuiGetLikedTracks(session, 30, 0).catch(() => ({ items: [] as { added_at: string; track: SpTrack }[] })),
      spotuiGetMyPlaylists(session, 6, 0).catch(() => ({ items: [] as SpPlaylist[] })),
    ]);

    for (const item of likedRes.items) {
      pushTrack(item.track);
    }

    if (myPlRes.items.length > 0 && collected.length < 20) {
      const plItems = await Promise.all(
        myPlRes.items.slice(0, 2).map((pl) => spotuiGetPlaylistItems(session.token, pl.id, 20, 0).catch(() => null)),
      );
      for (const pl of plItems) {
        for (const it of pl?.items ?? []) {
          pushTrack(it.track);
        }
      }
    }
  }

  // Completar con las canciones más populares de sus artistas favoritos
  if (collected.length < 20) {
    const { items: artists } = await spotuiGetTopArtists(session);
    if (artists.length > 0) {
      const overviews = await Promise.all(
        artists
          .slice(0, 4)
          .map((a) => spotuiGetArtistOverview(session.token, a.id).catch(() => null)),
      );
      for (let i = 0; i < 6; i++) {
        for (const ov of overviews) {
          pushTrack(ov?.topTracks?.[i]);
        }
      }
    }
  }

  return {
    items: collected.slice(0, 24),
    total: collected.length,
    limit: 24,
    next: null,
  };
}

export interface PersonalTopTracksResult {
  items: SpTrack[];
  total: number;
  limit: number;
  next: null;
  /** Indicates whether Spotify's ranked top-tracks endpoint supplied the list. */
  source: "spotify-top" | "spotify-top+library" | "taste-fallback" | "unavailable";
  quotaExceeded: boolean;
}

/**
 * Builds a personal top-100 from Spotify's three ranked top-tracks periods.
 * If Spotify withholds that endpoint, it falls back to the account's own liked
 * tracks, playlists and ONDA's already-ranked personal taste list (never global
 * charts). The source field lets the caller describe that fallback honestly.
 */
export async function spotuiGetMostPlayedTracks(
  session: SpotuiSessionInfo,
  requestedLimit = 100,
): Promise<PersonalTopTracksResult> {
  const limit = Math.max(1, Math.min(100, Math.floor(requestedLimit)));
  if (session.mode !== "sp_dc" && session.mode !== "oauth") {
    return { items: [], total: 0, limit, next: null, source: "unavailable", quotaExceeded: false };
  }

  const ranges: Partial<Record<SpotifyTopTracksRange, SpTrack[]>> = {};
  let quotaExceeded = false;
  const fetchRange = async (range: SpotifyTopTracksRange): Promise<SpTrack[]> => {
    if (topTracksRestQuotaBlocked) {
      quotaExceeded = true;
      return [];
    }
    const query = new URLSearchParams({ limit: "50", time_range: range });
    const response = await fetch(`https://api.spotify.com/v1/me/top/tracks?${query.toString()}`, {
      headers: {
        Authorization: `Bearer ${session.token}`,
        "User-Agent": USER_AGENT,
        "app-platform": "WebPlayer",
        Origin: "https://open.spotify.com",
        Referer: "https://open.spotify.com/",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 429) {
      topTracksRestQuotaBlocked = true;
      quotaExceeded = true;
      return [];
    }
    if (!response.ok) return [];
    const data = (await response.json()) as { items?: SpTrack[] };
    return Array.isArray(data.items) ? data.items : [];
  };

  try {
    ranges.long_term = await fetchRange("long_term");
    // Avoid further REST requests if Spotify has already signalled a quota wall.
    if (!quotaExceeded) {
      const [medium, short] = await Promise.all([
        fetchRange("medium_term"),
        fetchRange("short_term"),
      ]);
      ranges.medium_term = medium;
      ranges.short_term = short;
    }
  } catch {
    // Use the non-REST Spotify GraphQL sources below if this endpoint is unavailable.
  }

  const personalRanking = mergeSpotifyTopTrackRanges(ranges, limit);
  if (personalRanking.length >= limit) {
    return {
      items: personalRanking,
      total: personalRanking.length,
      limit,
      next: null,
      source: "spotify-top",
      quotaExceeded,
    };
  }

  const ranked = new Map<string, { track: SpTrack; score: number; order: number }>();
  let order = 0;
  const addCandidates = (tracks: SpTrack[], weight: number) => {
    tracks.forEach((track, index) => {
      const id = track?.id ?? track?.uri;
      if (!id || !track?.name || !/^spotify:track:/.test(track.uri ?? "")) return;
      const score = weight * (tracks.length - index) / Math.max(1, tracks.length);
      const existing = ranked.get(id);
      if (existing) existing.score += score;
      else ranked.set(id, { track, score, order: order++ });
    });
  };

  // Keep Spotify's official ranking at the front, then use only this user's
  // library/taste signals to fill gaps (the API may return fewer than 100 unique).
  addCandidates(personalRanking, 4);
  const [taste, liked, playlists] = await Promise.all([
    spotuiGetTopTracks(session).catch(() => ({ items: [] as SpTrack[] })),
    spotuiGetLikedTracks(session, 100, 0).catch(() => ({ items: [] as { added_at: string; track: SpTrack }[] })),
    spotuiGetMyPlaylists(session, 8, 0).catch(() => ({ items: [] as SpPlaylist[] })),
  ]);
  addCandidates(taste.items, 1.4);
  addCandidates(liked.items.map((entry) => entry.track), 0.9);

  const playlistPages = await Promise.all(
    playlists.items.slice(0, 5).map((playlist) =>
      spotuiGetPlaylistItems(session.token, playlist.id, 60, 0).catch(() => null),
    ),
  );
  for (const page of playlistPages) {
    if (page) addCandidates(page.items.map((entry) => entry.track), 0.55);
  }

  const seen = new Set(personalRanking.map((track) => track.id ?? track.uri));
  const supplemental = [...ranked.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((entry) => entry.track)
    .filter((track) => {
      const id = track.id ?? track.uri;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  const items = [...personalRanking, ...supplemental].slice(0, limit);
  return {
    items,
    total: items.length,
    limit,
    next: null,
    source: personalRanking.length > 0 ? "spotify-top+library" : items.length > 0 ? "taste-fallback" : "unavailable",
    quotaExceeded,
  };
}

/**
 * Obtiene el historial de reproducción reciente del usuario usando
 * `spclient.wg.spotify.com/recently-played/v3` + resolución GraphQL, evitando el bloqueo 429 de REST.
 */
export async function spotuiGetRecentlyPlayed(
  session: SpotuiSessionInfo,
): Promise<{ items: { track: SpTrack; played_at?: string }[]; total: number; limit: number; next: null }> {
  const items: { track: SpTrack; played_at?: string }[] = [];
  const seen = new Set<string>();

  if (session.mode === "sp_dc" || session.mode === "oauth") {
    try {
      const me = await spotuiGetMe(session);
      if (me?.id && me.id !== "guest") {
        const rp = await spclientGet(
          session.token,
          `https://spclient.wg.spotify.com/recently-played/v3/user/${encodeURIComponent(
            me.id,
          )}/recently-played?format=json&offset=0&limit=25&filter=default,collection-new-episodes`,
        ).catch(() => null);

        const contexts: any[] = rp?.playContexts ?? [];
        const playlistIds: string[] = [];
        const albumIds: string[] = [];

        for (const ctx of contexts) {
          const uri: string = ctx?.uri ?? "";
          if (uri.startsWith("spotify:playlist:") && playlistIds.length < 3) {
            playlistIds.push(uri.split(":").pop()!);
          } else if (uri.startsWith("spotify:album:") && albumIds.length < 2) {
            albumIds.push(uri.split(":").pop()!);
          }
        }

        const [plDatas, alDatas] = await Promise.all([
          Promise.all(
            playlistIds.map((id) => spotuiGetPlaylistItems(session.token, id, 12, 0).catch(() => null)),
          ),
          Promise.all(
            albumIds.map((id) => spotuiGetAlbum(session.token, id).catch(() => null)),
          ),
        ]);

        for (const pl of plDatas) {
          for (const it of pl?.items ?? []) {
            if (it.track?.id && !seen.has(it.track.id)) {
              seen.add(it.track.id);
              items.push({ track: it.track, played_at: it.added_at });
            }
          }
        }
        for (const al of alDatas) {
          for (const t of al?.tracks?.items ?? []) {
            if (t?.id && !seen.has(t.id)) {
              seen.add(t.id);
              items.push({ track: t });
            }
          }
        }
      }
    } catch {
      /* fallback below */
    }
  }

  if (items.length < 10) {
    const top = await spotuiGetTopTracks(session).catch(() => ({ items: [] as SpTrack[] }));
    for (const t of top.items) {
      if (t?.id && !seen.has(t.id)) {
        seen.add(t.id);
        items.push({ track: t });
      }
    }
  }

  return { items: items.slice(0, 24), total: items.length, limit: 24, next: null };
}

export async function spotuiGetLikedTracks(
  session: SpotuiSessionInfo,
  limit = 50,
  offset = 0,
): Promise<{ items: { added_at: string; track: SpTrack }[]; total: number; limit: number; next: string | null }> {
  if (session.mode !== "sp_dc" && session.mode !== "oauth") {
    return { items: [], total: 0, limit, next: null };
  }
  const r = await gqlQuery(session.token, "fetchLibraryTracks", { offset, limit });
  const tracksData = r?.data?.me?.library?.tracks;
  const rawItems: any[] = tracksData?.items ?? [];
  const items: { added_at: string; track: SpTrack }[] = [];
  for (const el of rawItems) {
    const trackWrapper = el?.track;
    const trackData = trackWrapper?.data;
    const wrapperUri = trackWrapper?._uri ?? trackWrapper?.uri;
    const parsed = parseGqlTrack(trackData, undefined, wrapperUri);
    if (parsed) {
      items.push({
        added_at: el?.addedAt?.isoString ?? "",
        track: parsed,
      });
    }
  }
  const total: number = tracksData?.totalCount ?? items.length;
  const next = offset + items.length < total && items.length > 0 ? `me/tracks?limit=${limit}&offset=${offset + limit}` : null;
  return { items, total, limit, next };
}

/** Convierte un episodio guardado (REST /me/episodes o GQL libraryV3) a una
 * pista reproducible por la app: el show hace de artista y de álbum, así el
 * buscador nativo lo resuelte por título + show + duración. */
export function spotuiEpisodeToTrack(
  episode: any,
): SpTrack | null {
  if (!episode || typeof episode !== "object") return null;
  const name: string = episode.name ?? "";
  if (!name) return null;
  const uri: string = episode.uri ?? (episode.id ? `spotify:episode:${episode.id}` : "");
  const id = uri ? uri.split(":").pop() ?? episode.id ?? null : (episode.id ?? null);
  const show = episode.show?.data ?? episode.show ?? null;
  const showName: string = show?.name ?? episode.showName ?? "";
  const images =
    [episode.coverArt?.sources, episode.images, show?.images, show?.coverArt?.sources]
      .map((src: any) => (Array.isArray(src) ? parseGqlImages(src) : []))
      .find((list: SpImage[]) => list.length > 0) ?? [];
  const durationMs: number =
    episode.duration_ms ??
    episode.duration?.totalMilliseconds ??
    episode.duration?.totalMillisecondsPlayed ??
    0;
  return {
    id,
    name,
    uri: uri || (id ? `spotify:episode:${id}` : ""),
    type: "track",
    duration_ms: durationMs,
    explicit: episode.explicit === true,
    artists: showName ? [{ id: null, name: showName, uri: show?.uri ?? "" }] : [],
    album: { id: null, name: showName, uri: show?.uri ?? undefined, images },
  };
}

/** "Tus episodios": lectura oficial REST primero; sin cuota REST, GQL libraryV3. */
export async function spotuiGetYourEpisodes(
  session: SpotuiSessionInfo,
  limit = 100,
  offset = 0,
): Promise<{ items: { added_at: string; track: SpTrack }[]; total: number; limit: number; offset: number; next: string | null }> {
  const empty = { items: [], total: 0, limit, offset, next: null };
  if (session.mode !== "sp_dc" && session.mode !== "oauth") return empty;
  // 1) REST oficial /me/episodes (los tokens del web player traen el scope).
  try {
    const res = await fetch(`https://api.spotify.com/v1/me/episodes?limit=${limit}&offset=${offset}`, {
      headers: {
        Authorization: `Bearer ${session.token}`,
        "app-platform": "WebPlayer",
        Origin: "https://open.spotify.com",
      },
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      const raw: any[] = data?.items ?? [];
      const items: { added_at: string; track: SpTrack }[] = [];
      for (const el of raw) {
        const parsed = spotuiEpisodeToTrack(el?.episode);
        if (parsed) items.push({ added_at: el?.added_at ?? "", track: parsed });
      }
      const total: number = data?.total ?? items.length;
      const next = offset + raw.length < total && raw.length > 0 ? `playlists/your-episodes/items?limit=${limit}&offset=${offset + raw.length}` : null;
      return { items, total, limit, offset, next };
    }
  } catch { /* probar el camino GQL */ }
  // 2) GQL libraryV3 centrado en episodios (mismos hashes que Playlists).
  try {
    const r = await gqlQuery(session.token, "libraryV3", {
      filters: ["YourEpisodes"],
      order: null,
      textFilter: "",
      features: ["LIKED_SONGS", "YOUR_EPISODES_V2", "PRERELEASES", "EVENTS"],
      limit,
      offset,
      flatten: true,
      expandedFolders: [],
      folderUri: null,
      includeFoldersWhenFlattening: false,
    });
    const lib = r?.data?.me?.libraryV3;
    const raw: any[] = lib?.items ?? [];
    const items: { added_at: string; track: SpTrack }[] = [];
    for (const el of raw) {
      const wrapper = el?.item;
      const uri: string = wrapper?._uri ?? "";
      if (uri && !uri.includes(":episode:")) continue;
      const parsed = spotuiEpisodeToTrack(wrapper?.data);
      if (parsed) items.push({ added_at: el?.addedAt?.isoString ?? "", track: parsed });
    }
    const total: number = lib?.totalCount ?? items.length;
    const next = offset + items.length < total && items.length > 0 ? `playlists/your-episodes/items?limit=${limit}&offset=${offset + limit}` : null;
    return { items, total, limit, offset, next };
  } catch {
    return empty;
  }
}

export async function spotuiGetPlaylist(
  token: string,
  playlistId: string,
): Promise<SpPlaylist> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const r = await gqlQuery(token, "fetchPlaylist", {
    uri: `spotify:playlist:${cleanId}`,
    offset: 0,
    limit: 25,
    enableWatchFeedEntrypoint: false,
  });
  const pl = r?.data?.playlistV2;
  if (!pl) throw new Error("Playlist no encontrada");
  const ownerData = pl.ownerV2?.data;
  const ownerUri: string = ownerData?.uri ?? "";
  const totalCount: number = pl.content?.totalCount ?? 0;
  return {
    id: cleanId,
    name: pl.name ?? "Playlist",
    uri: `spotify:playlist:${cleanId}`,
    description: stripHtml(pl.description),
    images: parseGqlPlaylistImages(pl.images),
    owner: {
      id: ownerUri.split(":").pop() || "spotify",
      display_name: ownerData?.name ?? "Spotify",
    },
    collaborative: (pl.members?.items?.length ?? 0) > 1,
    tracks: { total: totalCount },
    items: { total: totalCount },
  };
}

export async function spotuiGetPlaylistItems(
  token: string,
  playlistId: string,
  limit = 100,
  offset = 0,
): Promise<{ items: { added_at?: string; track: SpTrack }[]; total: number; limit: number; offset: number; next: string | null }> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const r = await gqlQuery(token, "fetchPlaylist", {
    uri: `spotify:playlist:${cleanId}`,
    offset,
    limit,
    enableWatchFeedEntrypoint: false,
  });
  const content = r?.data?.playlistV2?.content;
  if (!content) throw new Error("Sin contenido en playlist");
  const rawItems: any[] = content.items ?? [];
  const items: { added_at?: string; track: SpTrack }[] = [];
  for (const el of rawItems) {
    const itemWrapper = el?.itemV2;
    const itemData = itemWrapper?.data;
    const wrapperUri = itemWrapper?._uri ?? itemWrapper?.uri;
    const parsed = parseGqlTrack(itemData, undefined, wrapperUri);
    if (parsed) {
      items.push({
        added_at: el?.addedAt?.isoString ?? undefined,
        track: parsed,
      });
    }
  }
  const total: number = content.totalCount ?? items.length;
  const next =
    offset + rawItems.length < total && rawItems.length > 0
      ? `playlists/${cleanId}/items?limit=${limit}&offset=${offset + rawItems.length}`
      : null;
  return { items, total, limit, offset, next };
}

export async function spotuiGetAlbum(token: string, albumId: string, offset = 0, limit = 50) {
  const cleanId = albumId.replace(/^spotify:album:/, "");
  const safeOffset = Math.max(0, Math.floor(offset));
  const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const r = await gqlQuery(token, "getAlbum", {
    uri: `spotify:album:${cleanId}`,
    locale: "",
    offset: safeOffset,
    limit: safeLimit,
  });
  const albumData = r?.data?.albumUnion;
  if (!albumData) throw new Error("Álbum no encontrado");
  const artists = (albumData.artists?.items ?? [])
    .map(parseGqlSimpleArtist)
    .filter((a: any): a is { id: string; name: string; uri: string } => Boolean(a));
  const images = parseGqlImages(albumData.coverArt?.sources);
  const albumSimple: SpAlbumLite = {
    id: cleanId,
    name: albumData.name ?? "",
    uri: `spotify:album:${cleanId}`,
    images,
    artists,
    release_date: albumData.date?.isoString ?? (albumData.date?.year ? String(albumData.date.year) : undefined),
    album_type: albumData.type?.toLowerCase(),
  };
  const rawTracks: any[] = albumData.tracksV2?.items ?? [];
  const trackItems = rawTracks
    .map((el) => parseGqlTrack(el?.track, albumSimple))
    .filter((t): t is SpTrack => Boolean(t));
  const copyrights = (albumData.copyright?.items ?? [])
    .map((c: any) => (c?.text ? { text: String(c.text) } : null))
    .filter(Boolean);
  const totalTracks = albumData.tracksV2?.totalCount ?? trackItems.length;
  const nextOffset = safeOffset + trackItems.length;

  return {
    ...albumSimple,
    uri: `spotify:album:${cleanId}`,
    total_tracks: totalTracks,
    tracks: {
      items: trackItems,
      total: totalTracks,
      limit: safeLimit,
      offset: safeOffset,
      next: trackItems.length > 0 && nextOffset < totalTracks ? String(nextOffset) : null,
    },
    copyrights,
  };
}

/** Créditos reales de Spotify (compositores, productores, intérpretes). */
export async function spotuiGetTrackCredits(token: string, trackId: string) {
  const cleanId = trackId.replace(/^spotify:track:/, "");
  if (!/^[A-Za-z0-9]{10,40}$/.test(cleanId)) throw new Error("ID de canción no válido");
  const raw = await spclientGet(token, `https://spclient.wg.spotify.com/track-credits-view/v0/experimental/${cleanId}/credits`);
  return parseSpotifyCredits(raw);
}

export async function spotuiGetArtistOverview(token: string, artistId: string) {
  const cleanId = artistId.replace(/^spotify:artist:/, "");
  const r = await gqlQuery(token, "queryArtistOverview", {
    uri: `spotify:artist:${cleanId}`,
    locale: "",
  });
  const a = r?.data?.artistUnion;
  if (!a) throw new Error("Artista no encontrado");

  const avatar = parseGqlImages(a.visuals?.avatarImage?.sources);
  const header = parseGqlImages(a.visuals?.headerImage?.sources);
  const images = header.length > 0 ? header : avatar;
  const artistName: string = a.profile?.name ?? "Artista";

  const topTrackItems: any[] = a.discography?.topTracks?.items ?? [];
  const topTracks: SpTrack[] = topTrackItems
    .map((el) => {
      const t = parseGqlTrack(el?.track);
      if (t && (!t.album?.images || t.album.images.length === 0) && avatar.length > 0) {
        t.album = { ...(t.album ?? { id: null, name: "" }), images: avatar };
      }
      return t;
    })
    .filter((t): t is SpTrack => Boolean(t));

  const releaseNodes: [string, string | undefined][] = [
    ["albums", "album"],
    ["singles", "single"],
    ["compilations", "compilation"],
    ["popularReleases", undefined],
  ];
  const seenAlbumIds = new Set<string>();
  const albums: SpAlbumLite[] = [];
  for (const [node, forcedType] of releaseNodes) {
    const items: any[] = a.discography?.[node]?.items ?? [];
    for (const el of items) {
      const rel = el?.releases?.items?.[0] ?? el;
      const uri: string = rel?.uri ?? "";
      const id = uri ? uri.split(":").pop() ?? "" : (rel?.id ?? "");
      if (!id || seenAlbumIds.has(id) || !rel?.name) continue;
      seenAlbumIds.add(id);
      albums.push({
        id,
        name: rel.name,
        uri: uri || `spotify:album:${id}`,
        album_type: forcedType ?? rel.type?.toLowerCase() ?? "album",
        images: parseGqlImages(rel.coverArt?.sources),
        release_date: rel.date?.isoString ?? (rel.date?.year ? String(rel.date.year) : undefined),
        artists: [{ id: cleanId, name: artistName, uri: `spotify:artist:${cleanId}` }],
      });
    }
  }

  const relatedItems: any[] = a.relatedContent?.relatedArtists?.items ?? [];
  const relatedArtists: SpArtist[] = [];
  for (const el of relatedItems) {
    const uri: string = el?.uri ?? "";
    const id = uri.split(":").pop() ?? "";
    const name: string = el?.profile?.name ?? "";
    if (!id || !name) continue;
    relatedArtists.push({
      id,
      name,
      uri,
      images: parseGqlImages(el?.visuals?.avatarImage?.sources),
    });
  }

  const monthlyListeners = a.stats?.monthlyListeners ?? null;

  return {
    id: cleanId,
    name: artistName,
    uri: `spotify:artist:${cleanId}`,
    images,
    avatarImages: avatar,
    monthlyListeners: typeof monthlyListeners === "number" ? monthlyListeners : null,
    biography: stripHtml(a.profile?.biography?.text),
    topTracks,
    albums,
    relatedArtists,
  };
}

export async function spotuiSearch(
  token: string,
  query: string,
  limit = 20,
  offset = 0,
) {
  const r = await gqlQuery(token, "searchDesktop", {
    searchTerm: query,
    offset,
    limit,
    numberOfTopResults: 5,
    includeAudiobooks: false,
    includeArtistHasConcertsField: false,
    includePreReleases: false,
    includeLocalConcertsField: false,
    includeAuthors: false,
  });

  const searchData = r?.data?.searchV2;
  const trackItems: SpTrack[] = (searchData?.tracksV2?.items ?? [])
    .map((el: any) => {
      const wrapper = el?.item;
      if (wrapper?.__typename !== "TrackResponseWrapper") return null;
      const d = wrapper?.data;
      if (d?.__typename !== "Track") return null;
      return parseGqlTrack(d, undefined, wrapper?._uri ?? wrapper?.uri);
    })
    .filter((t: SpTrack | null): t is SpTrack => Boolean(t));

  const albumItems: SpAlbumLite[] = (searchData?.albumsV2?.items ?? [])
    .map((el: any) => {
      if (el?.__typename !== "AlbumResponseWrapper") return null;
      const d = el?.data;
      if (d?.__typename !== "Album") return null;
      const uri: string = d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      if (!id) return null;
      return {
        id,
        name: d.name ?? "",
        uri,
        album_type: d.type?.toLowerCase(),
        images: parseGqlImages(d.coverArt?.sources),
        release_date: d.date?.year ? String(d.date.year) : undefined,
        artists: (d.artists?.items ?? [])
          .map(parseGqlSimpleArtist)
          .filter((a: any): a is { id: string; name: string; uri: string } => Boolean(a)),
      } satisfies SpAlbumLite;
    })
    .filter((x: SpAlbumLite | null): x is SpAlbumLite => Boolean(x));

  const artistItems: SpArtist[] = (searchData?.artists?.items ?? [])
    .map((el: any) => {
      if (el?.__typename !== "ArtistResponseWrapper") return null;
      const d = el?.data;
      if (d?.__typename !== "Artist") return null;
      const uri: string = d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      if (!id) return null;
      return {
        id,
        name: d.profile?.name ?? "",
        uri,
        images: parseGqlImages(d.visuals?.avatarImage?.sources),
      } satisfies SpArtist;
    })
    .filter((x: SpArtist | null): x is SpArtist => Boolean(x));

  const playlistItems: SpPlaylist[] = (searchData?.playlists?.items ?? [])
    .map((el: any) => {
      if (el?.__typename !== "PlaylistResponseWrapper") return null;
      const d = el?.data;
      if (d?.__typename !== "Playlist") return null;
      const uri: string = d.uri ?? "";
      const id = uri.split(":").pop() ?? "";
      if (!id) return null;
      const ownerData = d.ownerV2?.data;
      return {
        id,
        name: d.name ?? "",
        uri,
        description: stripHtml(d.description),
        images: parseGqlPlaylistImages(d.images),
        owner: {
          id: ownerData?.uri?.split(":").pop() ?? "spotify",
          display_name: ownerData?.name ?? "Spotify",
        },
      } satisfies SpPlaylist;
    })
    .filter((x: SpPlaylist | null): x is SpPlaylist => Boolean(x));

  return {
    tracks: { items: trackItems, total: searchData?.tracksV2?.totalCount ?? trackItems.length, limit, offset, next: null },
    albums: { items: albumItems, total: searchData?.albumsV2?.totalCount ?? albumItems.length, limit, offset, next: null },
    artists: { items: artistItems, total: searchData?.artists?.totalCount ?? artistItems.length, limit, offset, next: null },
    playlists: { items: playlistItems, total: searchData?.playlists?.totalCount ?? playlistItems.length, limit, offset, next: null },
  };
}

/**
 * Radio / Recomendaciones reales de Spotify para una pista (igual que Api.kt#getRecommendations en H4zh4n/Spotui):
 * 1) spclient inspiredby-mix seed_to_playlist → fetchPlaylist
 * 2) GQL internalLinkRecommenderTrack
 */
export async function spotuiGetTrackRadio(token: string, trackId: string): Promise<SpTrack[]> {
  const cleanId = trackId.replace(/^spotify:track:/, "");
  try {
    const mix = await spclientGet(
      token,
      `https://spclient.wg.spotify.com/inspiredby-mix/v2/seed_to_playlist/spotify:track:${cleanId}?response-format=json`,
    );
    const playlistUri: string | undefined = mix?.mediaItems?.[0]?.uri;
    const playlistId = playlistUri?.split(":").pop();
    if (playlistId) {
      const pl = await spotuiGetPlaylistItems(token, playlistId, 50, 0);
      const tracks = pl.items.map((i) => i.track).filter((t) => t.id && t.id !== cleanId);
      if (tracks.length > 0) return tracks;
    }
  } catch {
    /* fallback a internalLinkRecommenderTrack */
  }

  try {
    const rec = await gqlQuery(token, "internalLinkRecommenderTrack", {
      uri: `spotify:track:${cleanId}`,
    });
    const items: any[] = rec?.data?.seoRecommendedTrack?.items ?? [];
    const tracks = items
      .map((el) => parseGqlTrack(el?.data, undefined, el?._uri ?? el?.data?.uri))
      .filter((t): t is SpTrack => Boolean(t && t.id && t.id !== cleanId));
    if (tracks.length > 0) return tracks;
  } catch {
    /* ignore */
  }

  return [];
}

/** Letras sincronizadas oficiales de Spotify (spclient color-lyrics). */
export async function spotuiGetLyrics(
  token: string,
  trackId: string,
): Promise<{ synced: boolean; lines: { startMs: number; words: string }[] }> {
  const cleanId = trackId.replace(/^spotify:track:/, "");
  const root = await spclientGet(
    token,
    `https://spclient.wg.spotify.com/color-lyrics/v2/track/${cleanId}?format=json&vocalRemoval=false&market=from_token`,
  );
  const lyricsObj = root?.lyrics;
  if (!lyricsObj) throw new Error("Sin letra disponible");
  const synced = lyricsObj.syncType === "LINE_SYNCED";
  const lines = (lyricsObj.lines ?? [])
    .map((l: any) => ({
      startMs: Number(l?.startTimeMs ?? 0),
      words: String(l?.words ?? "").trim(),
    }))
    .filter((l: { startMs: number; words: string }) => l.words.length > 0 && l.words !== "♪");
  return { synced, lines };
}

/** Estado "guardado en tu biblioteca" de varias URIs (GQL areEntitiesInLibrary). */
export async function spotuiAreInLibrary(token: string, uris: string[]): Promise<boolean[]> {
  if (!uris.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < uris.length; i += 40) {
    chunks.push(uris.slice(i, i + 40));
  }
  // En paralelo: el chequeo de corazones deja de ser una ronda por cada 40.
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const res = await gqlQuery(token, "areEntitiesInLibrary", { uris: chunk });
         
        const lookup: any[] = res?.data?.lookup ?? [];
        return chunk.map((_, j) => Boolean(lookup[j]?.data?.saved));
      } catch {
        return chunk.map(() => false);
      }
    }),
  );
  return results.flat();
}

export async function spotuiModifyLibrary(
  session: SpotuiSessionInfo,
  uris: string[],
  add: boolean,
): Promise<boolean> {
  if (session.mode !== "sp_dc" && session.mode !== "oauth") return false;
  await gqlQuery(session.token, add ? "addToLibrary" : "removeFromLibrary", {
    libraryItemUris: uris,
  });
  return true;
}
