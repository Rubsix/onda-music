import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { getSocialKv } from "@/lib/social-kv";
import {
  FRIEND_CODE_ALPHABET,
  FRIEND_CODE_LENGTH,
  MAX_FRIENDS,
  cleanChatText,
  cleanName,
  normalizeFriendCode,
  type ChatFriend,
  type ChatJam,
  type ChatMessage,
  type ChatTrack,
  type SocialInbox,
  type SocialProfile,
} from "@/lib/social-types";

/*
 * Chat entre amigos de ONDA. Cada persona tiene un perfil anónimo con un
 * código de amigo; el teléfono guarda una clave secreta y el servidor solo su
 * huella. No usa la sesión de Spotify. Claves en Redis:
 *   user:{id}       perfil (JSON)          code:{CODE}   id del perfil
 *   friends:{id}    amigos (conjunto)      req:{id}      solicitudes recibidas
 *   msgs:{a:b}      mensajes (lista)       read:{id}     hasta dónde leí cada chat
 */

const PREFIX = "onda:social:";
const MESSAGE_CAP = 300;
const MESSAGE_TTL_SECONDS = 120 * 24 * 3600;
const INBOX_TAIL = 60;

export class SocialError extends Error {
  constructor(public readonly reason: string, public readonly status = 400) { super(reason); }
}

interface StoredProfile extends SocialProfile { tokenHash: string; createdAt: number }

const key = {
  user: (id: string) => `${PREFIX}user:${id}`,
  code: (code: string) => `${PREFIX}code:${code}`,
  friends: (id: string) => `${PREFIX}friends:${id}`,
  requests: (id: string) => `${PREFIX}req:${id}`,
  sent: (id: string) => `${PREFIX}sent:${id}`,
  messages: (a: string, b: string) => `${PREFIX}msgs:${[a, b].sort().join(":")}`,
  read: (id: string) => `${PREFIX}read:${id}`,
  shared: (a: string, b: string) => `${PREFIX}shared:${[a, b].sort().join(":")}`,
  taste: (id: string) => `${PREFIX}taste:${id}`,
};

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const publicProfile = (profile: StoredProfile): SocialProfile => ({ id: profile.id, name: profile.name, code: profile.code });
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9]{16}$/.test(value);

function parseProfile(raw: string | null): StoredProfile | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StoredProfile;
    return isId(value.id) && typeof value.tokenHash === "string" ? value : null;
  } catch { return null; }
}

function parseMessage(raw: string): ChatMessage | null {
  try {
    const value = JSON.parse(raw) as ChatMessage;
    return value && typeof value.id === "string" && typeof value.at === "number" ? value : null;
  } catch { return null; }
}

async function loadProfile(id: string): Promise<StoredProfile | null> {
  return isId(id) ? parseProfile(await getSocialKv().get(key.user(id))) : null;
}

async function loadProfiles(ids: string[]): Promise<StoredProfile[]> {
  const valid = ids.filter(isId);
  const raws = await getSocialKv().mget(valid.map(key.user));
  return raws.map(parseProfile).filter((item): item is StoredProfile => item !== null);
}

/* ------------------------------- identidad -------------------------------- */

export async function registerProfile(rawName: unknown): Promise<{ me: SocialProfile; token: string }> {
  const name = cleanName(rawName);
  if (!name) throw new SocialError("name_required");
  const kv = getSocialKv();
  const id = randomBytes(10).toString("hex").slice(0, 16);
  let code = "";
  for (let attempt = 0; attempt < 8 && !code; attempt++) {
    const candidate = Array.from({ length: FRIEND_CODE_LENGTH }, () => FRIEND_CODE_ALPHABET[randomInt(FRIEND_CODE_ALPHABET.length)]).join("");
    if (await kv.setNx(key.code(candidate), id)) code = candidate;
  }
  if (!code) throw new SocialError("try_again", 503);
  const token = randomBytes(32).toString("base64url");
  const profile: StoredProfile = { id, name, code, tokenHash: hashToken(token), createdAt: Date.now() };
  await kv.set(key.user(id), JSON.stringify(profile));
  return { me: publicProfile(profile), token };
}

/** Comprueba la clave del teléfono y devuelve su perfil. */
export async function authenticate(id: unknown, token: unknown): Promise<StoredProfile> {
  if (!isId(id) || typeof token !== "string" || token.length < 20 || token.length > 100) throw new SocialError("unauthorized", 401);
  const profile = await loadProfile(id);
  if (!profile) throw new SocialError("unauthorized", 401);
  const expected = Buffer.from(profile.tokenHash, "hex");
  const actual = Buffer.from(hashToken(token), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new SocialError("unauthorized", 401);
  return profile;
}

export async function renameProfile(me: StoredProfile, rawName: unknown): Promise<SocialProfile> {
  const name = cleanName(rawName);
  if (!name) throw new SocialError("name_required");
  const next = { ...me, name };
  await getSocialKv().set(key.user(me.id), JSON.stringify(next));
  return publicProfile(next);
}

/* --------------------------------- amigos --------------------------------- */

export type AddFriendResult = "requested" | "friends" | "already_friends";

export async function addFriendByCode(me: StoredProfile, rawCode: unknown): Promise<{ status: AddFriendResult; friend: SocialProfile }> {
  const code = normalizeFriendCode(typeof rawCode === "string" ? rawCode : "");
  if (!code) throw new SocialError("bad_code");
  const kv = getSocialKv();
  const otherId = await kv.get(key.code(code));
  const other = otherId ? await loadProfile(otherId) : null;
  if (!other) throw new SocialError("not_found", 404);
  if (other.id === me.id) throw new SocialError("self");
  if (await kv.sismember(key.friends(me.id), other.id)) return { status: "already_friends", friend: publicProfile(other) };
  if ((await kv.smembers(key.friends(me.id))).length >= MAX_FRIENDS) throw new SocialError("too_many_friends");
  // Si el otro ya me lo había pedido, quedamos como amigos sin más pasos.
  if (await kv.sismember(key.requests(me.id), other.id)) {
    await makeFriends(me.id, other.id);
    return { status: "friends", friend: publicProfile(other) };
  }
  await kv.sadd(key.requests(other.id), me.id);
  await kv.sadd(key.sent(me.id), other.id);
  return { status: "requested", friend: publicProfile(other) };
}

async function makeFriends(a: string, b: string): Promise<void> {
  const kv = getSocialKv();
  await kv.sadd(key.friends(a), b);
  await kv.sadd(key.friends(b), a);
  await kv.srem(key.requests(a), b);
  await kv.srem(key.requests(b), a);
  await kv.srem(key.sent(a), b);
  await kv.srem(key.sent(b), a);
}

export async function respondToRequest(me: StoredProfile, otherId: unknown, accept: boolean): Promise<void> {
  if (!isId(otherId)) throw new SocialError("bad_friend");
  const kv = getSocialKv();
  if (!(await kv.sismember(key.requests(me.id), otherId))) throw new SocialError("no_request", 404);
  if (accept) { await makeFriends(me.id, otherId); return; }
  await kv.srem(key.requests(me.id), otherId);
  await kv.srem(key.sent(otherId), me.id);
}

/** Quita la amistad (o cancela una solicitud enviada) en los dos lados. */
export async function removeFriend(me: StoredProfile, otherId: unknown): Promise<void> {
  if (!isId(otherId)) throw new SocialError("bad_friend");
  const kv = getSocialKv();
  await kv.srem(key.friends(me.id), otherId);
  await kv.srem(key.friends(otherId), me.id);
  await kv.srem(key.sent(me.id), otherId);
  await kv.srem(key.requests(otherId), me.id);
}

async function requireFriend(me: StoredProfile, otherId: unknown): Promise<string> {
  if (!isId(otherId) || !(await getSocialKv().sismember(key.friends(me.id), otherId))) throw new SocialError("not_friends", 403);
  return otherId;
}

/* -------------------------------- mensajes -------------------------------- */

function cleanTrack(raw: unknown): ChatTrack | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const str = (input: unknown, max: number) => (typeof input === "string" ? cleanChatText(input, max).replace(/\n/g, " ") : "");
  const title = str(value.title, 200);
  const spotifyId = typeof value.spotifyId === "string" && /^[A-Za-z0-9]{10,40}$/.test(value.spotifyId) ? value.spotifyId : null;
  const videoId = typeof value.videoId === "string" && /^[A-Za-z0-9_-]{11}$/.test(value.videoId) ? value.videoId : null;
  if (!title || (!spotifyId && !videoId)) return null;
  const image = typeof value.image === "string" && /^https:\/\/[^\s"'<>]{4,500}$/.test(value.image) ? value.image : null;
  const durationMs = typeof value.durationMs === "number" && Number.isFinite(value.durationMs) ? Math.max(0, Math.min(Math.round(value.durationMs), 4 * 3600_000)) : 0;
  return { key: spotifyId ?? `yt:${videoId}`, spotifyId, videoId, title, artist: str(value.artist, 200), image, durationMs };
}

function cleanJam(raw: unknown): ChatJam | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const code = typeof value.code === "string" ? value.code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) : "";
  if (code.length < 4) return null;
  const title = typeof value.title === "string" ? cleanChatText(value.title, 200).replace(/\n/g, " ") || null : null;
  return { code, hostName: cleanName(value.hostName) || "Tu amigo", title };
}

export async function sendMessage(me: StoredProfile, otherId: unknown, input: { kind?: unknown; text?: unknown; track?: unknown; jam?: unknown }): Promise<ChatMessage> {
  const friendId = await requireFriend(me, otherId);
  const kind = input.kind === "track" || input.kind === "jam" ? input.kind : "text";
  const message: ChatMessage = { id: randomBytes(9).toString("base64url"), from: me.id, at: Date.now(), kind, text: cleanChatText(input.text) };
  if (kind === "text" && !message.text) throw new SocialError("empty");
  if (kind === "track") {
    const track = cleanTrack(input.track);
    if (!track) throw new SocialError("bad_track");
    message.track = track;
  }
  if (kind === "jam") {
    const jam = cleanJam(input.jam);
    if (!jam) throw new SocialError("bad_jam");
    message.jam = jam;
  }
  const kv = getSocialKv();
  await kv.append(key.messages(me.id, friendId), JSON.stringify(message), MESSAGE_CAP, MESSAGE_TTL_SECONDS);
  await kv.hset(key.read(me.id), friendId, String(message.at));
  return message;
}

/* --------------------- playlist en común (Laboratorio) --------------------- */

export const SHARED_PLAYLIST_CAP = 100;
export interface SharedPlaylistItem extends ChatTrack { addedBy: string; at: number }

function parseShared(raw: string | null): SharedPlaylistItem[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? value.filter((item): item is SharedPlaylistItem => Boolean(item) && typeof item.key === "string" && typeof item.title === "string") : [];
  } catch { return []; }
}

/** La playlist que comparto con un amigo: los dos la ven y la editan. */
export async function getSharedPlaylist(me: StoredProfile, otherId: unknown): Promise<SharedPlaylistItem[]> {
  const friendId = await requireFriend(me, otherId);
  return parseShared(await getSocialKv().get(key.shared(me.id, friendId)));
}

export async function editSharedPlaylist(me: StoredProfile, otherId: unknown, change: { add?: unknown; remove?: unknown }): Promise<SharedPlaylistItem[]> {
  const friendId = await requireFriend(me, otherId);
  const kv = getSocialKv();
  const storeKey = key.shared(me.id, friendId);
  let items = parseShared(await kv.get(storeKey));
  if (change.add !== undefined) {
    const track = cleanTrack(change.add);
    if (!track) throw new SocialError("bad_track");
    if (!items.some((item) => item.key === track.key)) {
      if (items.length >= SHARED_PLAYLIST_CAP) throw new SocialError("playlist_full");
      items = [...items, { ...track, addedBy: me.id, at: Date.now() }];
    }
  }
  if (typeof change.remove === "string") items = items.filter((item) => item.key !== change.remove);
  await kv.set(storeKey, JSON.stringify(items));
  return items;
}

/* ---------------------- playlist fusión (Laboratorio) ---------------------- */

export const TASTE_TRACK_CAP = 50;
export const TASTE_ARTIST_CAP = 20;
export interface StoredTaste { tracks: ChatTrack[]; artists: string[]; updatedAt: number }

function parseTaste(raw: string | null): StoredTaste | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StoredTaste;
    return value && Array.isArray(value.tracks) && Array.isArray(value.artists) ? value : null;
  } catch { return null; }
}

/** Publica (o reemplaza) la muestra de gustos que verán mis amigos. Solo si el usuario la activa. */
export async function publishTaste(me: StoredProfile, input: { tracks?: unknown; artists?: unknown }): Promise<StoredTaste> {
  const tracks = (Array.isArray(input.tracks) ? input.tracks : []).slice(0, TASTE_TRACK_CAP * 2).map(cleanTrack).filter((track): track is ChatTrack => track !== null);
  const unique = tracks.filter((track, index) => tracks.findIndex((other) => other.key === track.key) === index).slice(0, TASTE_TRACK_CAP);
  if (!unique.length) throw new SocialError("empty_taste");
  const artists = (Array.isArray(input.artists) ? input.artists : [])
    .filter((name): name is string => typeof name === "string")
    .map((name) => cleanChatText(name, 100).replace(/\n/g, " "))
    .filter(Boolean)
    .slice(0, TASTE_ARTIST_CAP);
  const taste: StoredTaste = { tracks: unique, artists, updatedAt: Date.now() };
  await getSocialKv().set(key.taste(me.id), JSON.stringify(taste));
  return taste;
}

export async function clearTaste(me: StoredProfile): Promise<void> {
  await getSocialKv().del(key.taste(me.id));
}

/** Mi muestra y la de un amigo (null si alguno no la comparte). */
export async function getFusion(me: StoredProfile, otherId: unknown): Promise<{ mine: StoredTaste | null; theirs: StoredTaste | null }> {
  const friendId = await requireFriend(me, otherId);
  const [mine, theirs] = await getSocialKv().mget([key.taste(me.id), key.taste(friendId)]);
  return { mine: parseTaste(mine), theirs: parseTaste(theirs) };
}

/** Mensajes de una conversación (los nuevos desde `since`) y la marca como leída. */
export async function readConversation(me: StoredProfile, otherId: unknown, since: unknown): Promise<{ messages: ChatMessage[]; readAt: number }> {
  const friendId = await requireFriend(me, otherId);
  const kv = getSocialKv();
  const after = typeof since === "number" && Number.isFinite(since) ? since : 0;
  const [raw] = await kv.tails([key.messages(me.id, friendId)], MESSAGE_CAP);
  const messages = (raw ?? []).map(parseMessage).filter((item): item is ChatMessage => item !== null && item.at > after);
  const last = messages.at(-1);
  if (last) await kv.hset(key.read(me.id), friendId, String(last.at));
  const theirs = await kv.hgetall(key.read(friendId));
  return { messages, readAt: Number(theirs[me.id] ?? 0) || 0 };
}

export async function getInbox(me: StoredProfile): Promise<SocialInbox> {
  const kv = getSocialKv();
  const [friendIds, requestIds, sentIds, reads] = await Promise.all([
    kv.smembers(key.friends(me.id)), kv.smembers(key.requests(me.id)), kv.smembers(key.sent(me.id)), kv.hgetall(key.read(me.id)),
  ]);
  const [friends, requests, sent] = await Promise.all([loadProfiles(friendIds), loadProfiles(requestIds), loadProfiles(sentIds)]);
  const tails = await kv.tails(friends.map((friend) => key.messages(me.id, friend.id)), INBOX_TAIL);
  const theirReads = await Promise.all(friends.map((friend) => kv.hgetall(key.read(friend.id))));
  const items: ChatFriend[] = friends.map((friend, index) => {
    const messages = (tails[index] ?? []).map(parseMessage).filter((item): item is ChatMessage => item !== null);
    const readAt = Number(reads[friend.id] ?? 0) || 0;
    return {
      ...publicProfile(friend),
      last: messages.at(-1) ?? null,
      unread: messages.filter((message) => message.from !== me.id && message.at > readAt).length,
      readAt: Number(theirReads[index]?.[me.id] ?? 0) || 0,
    };
  });
  items.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0) || a.name.localeCompare(b.name, "es"));
  return { me: publicProfile(me), friends: items, requests: requests.map(publicProfile), sent: sent.map(publicProfile) };
}
