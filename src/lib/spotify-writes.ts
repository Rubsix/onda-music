import { gqlQuery } from "@/lib/spotui-engine";

/**
 * Escrituras reales en Spotify usando los mismos endpoints del reproductor web
 * (spclient.wg.spotify.com/playlist/v2 + mutaciones GQL), porque la REST
 * api.spotify.com/v1 responde 429 QUOTA_EXCEEDED con el token de web player.
 *
 * Verificado con una sesión sp_dc real:
 *   POST /playlist/v2/playlist            -> 200 (respuesta protobuf con el URI)
 *   POST /playlist/v2/playlist/{id}/changes -> 200 (renombrar/descripción)
 *   GQL addToPlaylist                     -> 200 (añadir canciones)
 */

const PLAYLIST_V2 = "https://spclient.wg.spotify.com/playlist/v2";
const PLAYLIST_PERMISSION_API = "https://spclient.wg.spotify.com/playlist-permission/v1";
const COLLABORATOR_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": UA,
    "app-platform": "WebPlayer",
    Origin: "https://open.spotify.com",
    Referer: "https://open.spotify.com/",
  };
}

/** Delta ListChanges (protobuf-JSON) tal y como lo serializa el web player. */
function attributesDelta(values: Record<string, unknown>) {
  return {
    ops: [
      {
        kind: "UPDATE_LIST_ATTRIBUTES",
        updateListAttributes: {
          newAttributes: {
            values: { formatAttributes: [], pictureSize: [], ...values },
            noValue: [],
          },
        },
      },
    ],
  };
}

/** Extrae `spotify:playlist:<22>` de la respuesta protobuf binaria. */
function parsePlaylistUri(buf: ArrayBuffer): string | null {
  const text = Buffer.from(buf).toString("latin1");
  return text.match(/spotify:playlist:[A-Za-z0-9]{22}/)?.[0] ?? null;
}

/** Identificador canónico del usuario (necesario para escribir en su biblioteca). */
let cachedUsername: string | null = null;

async function getCanonicalUsername(token: string): Promise<string | null> {
  if (cachedUsername) return cachedUsername;
  try {
    const res = await gqlQuery(token, "profileAttributes", {});
    const profile = res?.data?.me?.profile;
    const uri: string = profile?.uri ?? "";
    const username: string = profile?.username ?? uri.split(":").pop() ?? "";
    if (username) cachedUsername = username;
    return username || null;
  } catch {
    return null;
  }
}

/**
 * Inserta la playlist en la biblioteca del usuario (rootlist), igual que hace el
 * reproductor web. Sin este paso la playlist existe pero no aparece listada.
 */
async function addToRootlist(token: string, playlistUri: string): Promise<void> {
  const username = await getCanonicalUsername(token);
  if (!username) return;
  await fetch(
    `${PLAYLIST_V2}/user/${encodeURIComponent(username)}/rootlist/changes`,
    {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({
        deltas: [
          {
            ops: [
              {
                kind: "ADD",
                add: {
                  addFirst: true,
                  items: [
                    {
                      uri: playlistUri,
                      attributes: {
                        timestamp: String(Date.now()),
                        formatAttributes: [],
                        availableSignals: [],
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
      cache: "no-store",
    },
  );
}

/** Lee un varint protobuf desde `offset` (suficiente para campos e IDs de longitud). */
function readProtoVarint(bytes: Buffer, offset: number): { value: number; next: number } | null {
  let value = 0;
  let multiplier = 1;
  let next = offset;
  while (next < bytes.length && multiplier <= Number.MAX_SAFE_INTEGER) {
    const byte = bytes[next++];
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) return { value, next };
    multiplier *= 0x80;
  }
  return null;
}

/** Codifica PermissionGrantOptions{permission{permission_level: CONTRIBUTOR}, ttl_ms}. */
function collaboratorInviteOptionsProto(): Buffer {
  let ttl = COLLABORATOR_INVITE_TTL_MS;
  const ttlBytes: number[] = [];
  while (ttl >= 0x80) {
    ttlBytes.push((ttl % 0x80) | 0x80);
    ttl = Math.floor(ttl / 0x80);
  }
  ttlBytes.push(ttl);
  // field 1 = Permission{field 2 = CONTRIBUTOR(3)}, field 2 = ttl_ms.
  return Buffer.from([0x0a, 0x02, 0x10, 0x03, 0x10, ...ttlBytes]);
}

/** Extrae el campo string 1 (token) de PermissionGrant protobuf. */
function parsePermissionGrantProto(bytes: Buffer): string | null {
  let offset = 0;
  while (offset < bytes.length) {
    const key = readProtoVarint(bytes, offset);
    if (!key) return null;
    offset = key.next;
    const field = Math.floor(key.value / 8);
    const wireType = key.value % 8;
    if (wireType === 2) {
      const length = readProtoVarint(bytes, offset);
      if (!length || length.value > bytes.length - length.next) return null;
      const end = length.next + length.value;
      const value = bytes.subarray(length.next, end).toString("utf8").trim();
      if (field === 1 && value) return value;
      offset = end;
    } else if (wireType === 0) {
      const value = readProtoVarint(bytes, offset);
      if (!value) return null;
      offset = value.next;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      return null;
    }
  }
  return null;
}

function nestedString(value: unknown, keys: Set<string>, depth = 0): string | null {
  if (!value || typeof value !== "object" || depth > 5) return null;
  for (const [key, child] of Object.entries(value)) {
    if (keys.has(key) && typeof child === "string" && child.trim()) return child.trim();
  }
  for (const child of Object.values(value)) {
    const found = nestedString(child, keys, depth + 1);
    if (found) return found;
  }
  return null;
}

function invitationUrlFromResponse(bytes: Buffer, playlistId: string): string | null {
  const text = bytes.toString("utf8").trim();
  try {
    const data = JSON.parse(text) as unknown;
    const url = nestedString(data, new Set(["inviteUrl", "invite_url", "url"]));
    if (url?.startsWith("https://open.spotify.com/playlist/")) return url;
    const inviteToken = nestedString(
      data,
      new Set(["token", "inviteToken", "invite_token", "permissionGrantToken", "permission_grant_token"]),
    );
    if (inviteToken) return buildCollaboratorInviteUrl(playlistId, inviteToken);
  } catch {
    // Spotify cambia entre respuestas JSON y protobuf según el cliente/token.
  }

  const protobufToken = parsePermissionGrantProto(bytes);
  if (protobufToken) return buildCollaboratorInviteUrl(playlistId, protobufToken);

  // Algunas versiones devuelven el token como texto plano.
  if (/^[A-Za-z0-9_-]{24,128}$/.test(text)) return buildCollaboratorInviteUrl(playlistId, text);
  return null;
}

function buildCollaboratorInviteUrl(playlistId: string, token: string): string {
  return `https://open.spotify.com/playlist/${encodeURIComponent(playlistId)}?pi=${encodeURIComponent(token)}`;
}

/**
 * Emite un enlace de invitación de colaborador. Spotify gestiona la edición
 * mediante grants temporales; las respuestas pueden llegar como JSON o protobuf.
 */
export async function createSpotifyPlaylistInvite(token: string, playlistId: string): Promise<string> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const endpoint = `${PLAYLIST_PERMISSION_API}/playlist/${encodeURIComponent(cleanId)}/permission-grant`;
  const jsonRes = await fetch(endpoint, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({
      permission: { permissionLevel: "CONTRIBUTOR" },
      ttlMs: COLLABORATOR_INVITE_TTL_MS,
    }),
    cache: "no-store",
  });
  const jsonBody = Buffer.from(await jsonRes.arrayBuffer());
  const jsonInviteUrl = jsonRes.ok ? invitationUrlFromResponse(jsonBody, cleanId) : null;
  if (jsonInviteUrl) return jsonInviteUrl;

  // Algunas sesiones web aceptan el mismo endpoint solo con su formato protobuf.
  // Reintenta si la respuesta JSON no trae token o el servidor rechaza ese formato.
  if (jsonRes.ok || jsonRes.status === 400 || jsonRes.status === 415) {
    const protoRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        ...headers(token),
        Accept: "application/x-protobuf",
        "Content-Type": "application/x-protobuf",
      },
      body: Uint8Array.from(collaboratorInviteOptionsProto()),
      cache: "no-store",
    });
    const protoBody = Buffer.from(await protoRes.arrayBuffer());
    const protoInviteUrl = protoRes.ok ? invitationUrlFromResponse(protoBody, cleanId) : null;
    if (protoInviteUrl) return protoInviteUrl;
    if (!jsonRes.ok && !protoRes.ok) {
      throw new Error(
        `Spotify rechazó crear la invitación (HTTP ${jsonRes.status}; protobuf HTTP ${protoRes.status}).`,
      );
    }
    throw new Error(
      `Spotify respondió sin un token de invitación (JSON HTTP ${jsonRes.status}; protobuf HTTP ${protoRes.status}).`,
    );
  }

  let detail = "";
  try {
    const data = JSON.parse(jsonBody.toString("utf8")) as { error?: { message?: string } };
    detail = data.error?.message ?? "";
  } catch {
    detail = jsonBody.toString("utf8").slice(0, 160);
  }
  throw new Error(`Spotify rechazó crear la invitación (HTTP ${jsonRes.status})${detail ? `: ${detail}` : ""}`);
}

export async function createSpotifyPlaylist(
  token: string,
  name: string,
  description = "",
  options?: { collaborative?: boolean },
): Promise<{ id: string; uri: string; inviteUrl?: string }> {
  const values: Record<string, unknown> = { name: name.trim() || "Mi Playlist" };
  if (description.trim()) values.description = description.trim();

  const res = await fetch(`${PLAYLIST_V2}/playlist`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify(attributesDelta(values)),
    cache: "no-store",
  });
  const buf = await res.arrayBuffer();
  if (!res.ok) {
    const detail = Buffer.from(buf).toString("utf8").slice(0, 200);
    throw new Error(`Spotify rechazó crear la playlist (HTTP ${res.status})${detail ? `: ${detail}` : ""}`);
  }
  const uri = parsePlaylistUri(buf);
  if (!uri) throw new Error("Spotify creó la playlist pero no devolvió su identificador.");

  // Hacerla visible en "Tu biblioteca" de Spotify inmediatamente.
  await addToRootlist(token, uri).catch(() => null);

  const id = uri.split(":").pop() as string;
  if (!options?.collaborative) return { id, uri };

  try {
    // Spotify ahora concede el permiso CONTRIBUTOR mediante un enlace `pi`
    // de siete días; pasar collaborative:true a playlist/v2 produce HTTP 400.
    const inviteUrl = await createSpotifyPlaylistInvite(token, id);
    return { id, uri, inviteUrl };
  } catch (error) {
    throw new Error(
      `La playlist se creó en Spotify, pero no se pudo generar el enlace colaborativo: ${(error as Error).message}`,
    );
  }
}

/**
 * Quita una playlist de la biblioteca del usuario (delta REM sobre el rootlist).
 * `removeFromLibrary` de GQL no la deslista, por eso el borrado parecía no surtir
 * efecto aunque respondiera 204.
 */
export async function removePlaylistFromLibrary(
  token: string,
  playlistUri: string,
): Promise<void> {
  const username = await getCanonicalUsername(token);
  if (!username) throw new Error("No se pudo resolver tu usuario de Spotify.");
  const res = await fetch(
    `${PLAYLIST_V2}/user/${encodeURIComponent(username)}/rootlist/changes`,
    {
      method: "POST",
      headers: headers(token),
      body: JSON.stringify({
        deltas: [
          {
            ops: [
              {
                kind: "REM",
                rem: { itemsAsKey: true, items: [{ uri: playlistUri }] },
              },
            ],
          },
        ],
      }),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    throw new Error(`Spotify rechazó quitar la playlist de tu biblioteca (HTTP ${res.status}).`);
  }
}

export async function updateSpotifyPlaylist(
  token: string,
  playlistId: string,
  name?: string,
  description?: string,
): Promise<void> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const values: Record<string, unknown> = {};
  if (name !== undefined) values.name = name;
  if (description !== undefined) values.description = description;
  if (Object.keys(values).length === 0) return;

  const res = await fetch(`${PLAYLIST_V2}/playlist/${cleanId}/changes`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({
      deltas: [attributesDelta(values)],
      wantResultingRevisions: false,
      wantSyncResult: false,
      nonces: [],
    }),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Spotify rechazó editar la playlist (HTTP ${res.status}).`);
  }
}

export async function addSpotifyPlaylistItems(
  token: string,
  playlistId: string,
  uris: string[],
): Promise<void> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const items = uris.filter((u) => /^spotify:(track|episode):/.test(u));
  if (!items.length) throw new Error("No hay canciones de Spotify válidas para añadir.");
  await gqlQuery(token, "addToPlaylist", {
    playlistUri: `spotify:playlist:${cleanId}`,
    playlistItemUris: items,
    newPosition: { moveType: "BOTTOM_OF_PLAYLIST", fromUid: null },
  });
}

/** Reemplaza el contenido remoto completo conservando el mismo ID de playlist. */
export async function replaceSpotifyPlaylistItems(
  token: string,
  playlistId: string,
  uris: string[],
): Promise<void> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const playlistUri = `spotify:playlist:${cleanId}`;
  const validItems = uris.filter((uri) => /^spotify:(track|episode):/.test(uri));
  if (validItems.length === 0) throw new Error("No hay canciones de Spotify válidas para renovar la playlist.");

  const uids: string[] = [];
  for (let offset = 0; offset < 10_000; offset += 100) {
    const page = await gqlQuery(token, "fetchPlaylist", {
      uri: playlistUri,
      offset,
      limit: 100,
      enableWatchFeedEntrypoint: false,
    });
    const entries = page?.data?.playlistV2?.content?.items ?? [];
    for (const entry of entries) {
      const wrapper = entry?.itemV2;
      const uri: string = wrapper?._uri ?? wrapper?.uri ?? wrapper?.data?.uri ?? "";
      const uid = entry?.uid ?? wrapper?.uid;
      if (uid && /^spotify:(track|episode):/.test(uri)) uids.push(uid);
    }
    if (entries.length < 100) break;
  }

  // Mutaciones pequeñas y en orden evitan exceder límites del endpoint interno.
  for (let index = 0; index < uids.length; index += 100) {
    await gqlQuery(token, "removeFromPlaylist", {
      playlistUri,
      uids: uids.slice(index, index + 100),
    });
  }
  for (let index = 0; index < validItems.length; index += 100) {
    await addSpotifyPlaylistItems(token, cleanId, validItems.slice(index, index + 100));
  }
}

/** Borra canciones buscando su `uid` dentro de la playlist (mutación GQL). */
export async function removeSpotifyPlaylistItems(
  token: string,
  playlistId: string,
  trackUris: string[],
): Promise<void> {
  const cleanId = playlistId.replace(/^spotify:playlist:/, "");
  const wanted = trackUris.filter((u) => u.startsWith("spotify:track:"));
  if (!wanted.length) return;
  const wantedIds = new Set(wanted.map((u) => u.split(":").pop()));

  // Búsqueda de uids: primero la página 0 (resuelve el caso común de
  // playlists pequeñas con una sola petición) y el resto por oleadas
  // paralelas en vez de las decenas de rondas secuenciales de antes.
  const uids: string[] = [];
   
  const scan = (res: any): number => {
    const items: any[] = res?.data?.playlistV2?.content?.items ?? [];
    for (const entry of items) {
      const wrapper = entry?.itemV2;
      const uri: string = wrapper?._uri ?? wrapper?.uri ?? wrapper?.data?.uri ?? "";
      const id = uri.split(":").pop();
      const uid = entry?.uid ?? wrapper?.uid;
      if (uid && id && wantedIds.has(id)) uids.push(uid);
    }
    return items.length;
  };
  const fetchPage = (offset: number) =>
    gqlQuery(token, "fetchPlaylist", {
      uri: `spotify:playlist:${cleanId}`,
      offset,
      limit: 100,
      enableWatchFeedEntrypoint: false,
    });
  const firstCount = scan(await fetchPage(0));
  if (firstCount === 100 && uids.length < wanted.length) {
    const CONCURRENCY = 6;
    let exhausted = false;
    for (let wave = 1; wave * 100 < 3000 && !exhausted; wave += CONCURRENCY) {
      const offsets = Array.from({ length: CONCURRENCY }, (_, k) => (wave + k) * 100).filter(
        (o) => o < 3000,
      );
      const pages = await Promise.all(offsets.map(fetchPage));
      for (const res of pages) {
        if (scan(res) < 100) exhausted = true;
      }
      if (uids.length >= wanted.length) break;
    }
  }

  if (!uids.length) throw new Error("Esas canciones no están en la playlist de Spotify.");
  await gqlQuery(token, "removeFromPlaylist", {
    playlistUri: `spotify:playlist:${cleanId}`,
    uids,
  });
}
