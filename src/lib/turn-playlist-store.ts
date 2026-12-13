import { randomBytes, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { Track } from "@/lib/types";

const ROOM_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_PARTICIPANTS = 20;
const MAX_ENTRIES = 300;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export interface TurnPlaylistParticipant {
  token: string;
  name: string;
  joinedAt: number;
  isHost: boolean;
}

export interface TurnPlaylistEntry {
  id: string;
  track: Track;
  byName: string;
  addedAt: number;
  round: number;
}

interface StoredTurnPlaylistEntry extends TurnPlaylistEntry {
  participantToken: string;
}

export interface TurnPlaylistRoom {
  code: string;
  title: string;
  hostToken: string;
  status: "active" | "ended";
  createdAt: number;
  updatedAt: number;
  participants: TurnPlaylistParticipant[];
  currentTurnToken: string;
  round: number;
  entries: StoredTurnPlaylistEntry[];
}

export interface TurnPlaylistPublicState {
  code: string;
  title: string;
  hostName: string;
  status: "active";
  createdAt: number;
  updatedAt: number;
  participants: { name: string; isHost: boolean; isMe: boolean; isCurrentTurn: boolean }[];
  entries: TurnPlaylistEntry[];
  currentTurnName: string;
  currentRound: number;
  isHost: boolean;
  isMyTurn: boolean;
  waitingForPlayers: boolean;
}

export type TurnPlaylistResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; reason: string };

const memoryRooms = new Map<string, TurnPlaylistRoom>();
let tableReady = false;
let warnedMemory = false;

export function normalizeTurnPlaylistCode(raw: string): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

function randomRoomCode(): string {
  return Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
}

function randomToken(): string {
  return randomBytes(24).toString("base64url");
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "Invitado";
  return value.trim().replace(/\s+/g, " ").slice(0, 40) || "Invitado";
}

function cleanTitle(value: unknown): string {
  if (typeof value !== "string") return "Pasa el control";
  return value.trim().replace(/\s+/g, " ").slice(0, 60) || "Pasa el control";
}

function cleanTrack(value: unknown): Track | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  const spotifyId = typeof raw.spotifyId === "string" ? raw.spotifyId.trim().slice(0, 64) : "";
  if (!title || !spotifyId) return null;

  const artists = (Array.isArray(raw.artists) ? raw.artists : [])
    .filter((artist): artist is Record<string, unknown> => Boolean(artist) && typeof artist === "object")
    .map((artist) => ({
      id: typeof artist.id === "string" ? artist.id.slice(0, 64) : null,
      name: typeof artist.name === "string" ? artist.name.trim().slice(0, 80) : "",
    }))
    .filter((artist) => artist.name)
    .slice(0, 5);
  if (artists.length === 0) artists.push({ id: null, name: "Artista desconocido" });

  const albumRaw = raw.album && typeof raw.album === "object" ? raw.album as Record<string, unknown> : null;
  const albumName = typeof albumRaw?.name === "string" ? albumRaw.name.trim().slice(0, 120) : "";
  const album = albumName
    ? { id: typeof albumRaw?.id === "string" ? albumRaw.id.slice(0, 64) : null, name: albumName }
    : null;
  const imageValue = typeof raw.image === "string" ? raw.image.trim().slice(0, 500) : "";
  const image = imageValue.startsWith("https://") ? imageValue : "";

  return {
    key: spotifyId,
    spotifyId,
    uri: `spotify:track:${spotifyId}`,
    title,
    artists,
    album,
    image: image || null,
    durationMs: Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.floor(Number(raw.durationMs) || 0))),
    explicit: Boolean(raw.explicit),
  };
}

function roomIsExpired(room: TurnPlaylistRoom, now: number): boolean {
  return now - room.updatedAt > ROOM_TTL_MS;
}

function publicState(room: TurnPlaylistRoom, participantToken: string): TurnPlaylistPublicState {
  const current = room.participants.find((participant) => participant.token === room.currentTurnToken);
  return {
    code: room.code,
    title: room.title,
    hostName: room.participants.find((participant) => participant.isHost)?.name ?? "Anfitrión",
    status: "active",
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    participants: room.participants.map((participant) => ({
      name: participant.name,
      isHost: participant.isHost,
      isMe: participant.token === participantToken,
      isCurrentTurn: participant.token === room.currentTurnToken,
    })),
    entries: room.entries.map(({ participantToken: _participantToken, ...entry }) => entry),
    currentTurnName: current?.name ?? "",
    currentRound: room.round,
    isHost: participantToken === room.hostToken,
    isMyTurn: participantToken === room.currentTurnToken,
    waitingForPlayers: room.participants.length < 2,
  };
}

async function ensureTable(): Promise<void> {
  if (tableReady) return;
  const db = getDb();
  if (!db) return;
  await db.execute(sql`CREATE TABLE IF NOT EXISTS onda_turn_playlists (
    code TEXT PRIMARY KEY,
    state JSONB NOT NULL,
    updated_at BIGINT NOT NULL
  )`);
  tableReady = true;
}

function parseRoom(value: unknown): TurnPlaylistRoom | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== "object") return null;
  const room = raw as Partial<TurnPlaylistRoom>;
  if (
    typeof room.code !== "string" ||
    typeof room.title !== "string" ||
    typeof room.hostToken !== "string" ||
    (room.status !== "active" && room.status !== "ended") ||
    typeof room.createdAt !== "number" ||
    typeof room.updatedAt !== "number" ||
    !Array.isArray(room.participants) ||
    typeof room.currentTurnToken !== "string" ||
    typeof room.round !== "number" ||
    !Array.isArray(room.entries)
  ) return null;
  return room as TurnPlaylistRoom;
}

/** Sólo para Vercel se exige Postgres: en desarrollo se puede usar memoria. */
export function isTurnPlaylistAvailable(): boolean {
  return Boolean(getDb()) || process.env.NODE_ENV !== "production";
}

async function transact<T>(
  code: string,
  mutate: (room: TurnPlaylistRoom | null, now: number) => T,
): Promise<T> {
  const normalized = normalizeTurnPlaylistCode(code);
  const db = getDb();
  if (!db) {
    if (!warnedMemory) {
      warnedMemory = true;
      console.warn("[turn-playlist] Sin DATABASE_URL, las playlists por turnos funcionan solo en esta instancia.");
    }
    const now = Date.now();
    for (const [key, room] of memoryRooms) {
      if (roomIsExpired(room, now)) memoryRooms.delete(key);
    }
    const room = memoryRooms.get(normalized) ?? null;
    const before = room ? JSON.stringify(room) : "";
    const result = mutate(room, now);
    if (room && JSON.stringify(room) !== before) memoryRooms.set(normalized, room);
    return result;
  }

  await ensureTable();
  return db.transaction(async (tx) => {
    const now = Date.now();
    await tx.execute(sql`DELETE FROM onda_turn_playlists WHERE updated_at < ${now - ROOM_TTL_MS}`);
    const selected = await tx.execute(sql`SELECT state FROM onda_turn_playlists WHERE code=${normalized} FOR UPDATE`);
    const room = parseRoom(selected.rows[0]?.state);
    const before = room ? JSON.stringify(room) : "";
    const result = mutate(room, now);
    if (room && JSON.stringify(room) !== before) {
      await tx.execute(sql`UPDATE onda_turn_playlists SET state=${JSON.stringify(room)}::jsonb, updated_at=${room.updatedAt} WHERE code=${normalized}`);
    }
    return result;
  });
}

async function insertRoom(room: TurnPlaylistRoom): Promise<boolean> {
  const db = getDb();
  if (!db) {
    if (memoryRooms.has(room.code)) return false;
    memoryRooms.set(room.code, room);
    return true;
  }
  await ensureTable();
  const result = await db.execute(sql`
    INSERT INTO onda_turn_playlists (code, state, updated_at)
    VALUES (${room.code}, ${JSON.stringify(room)}::jsonb, ${room.updatedAt})
    ON CONFLICT (code) DO NOTHING
    RETURNING code
  `);
  return result.rows.length > 0;
}

export async function createTurnPlaylist(rawTitle: string, rawHostName: string): Promise<TurnPlaylistResult<{
  code: string;
  token: string;
  state: TurnPlaylistPublicState;
}>> {
  const title = cleanTitle(rawTitle);
  const hostName = cleanName(rawHostName);
  for (let attempt = 0; attempt < 10; attempt++) {
    const now = Date.now();
    const hostToken = randomToken();
    const code = randomRoomCode();
    const room: TurnPlaylistRoom = {
      code,
      title,
      hostToken,
      status: "active",
      createdAt: now,
      updatedAt: now,
      participants: [{ token: hostToken, name: hostName, joinedAt: now, isHost: true }],
      currentTurnToken: hostToken,
      round: 1,
      entries: [],
    };
    if (await insertRoom(room)) {
      return { ok: true, code, token: hostToken, state: publicState(room, hostToken) };
    }
  }
  return { ok: false, reason: "code_collision" };
}

export async function joinTurnPlaylist(
  rawCode: string,
  rawName: string,
): Promise<TurnPlaylistResult<{ token: string; state: TurnPlaylistPublicState }>> {
  const code = normalizeTurnPlaylistCode(rawCode);
  return transact(code, (room, now) => {
    if (!room) return { ok: false, reason: "not_found" };
    if (room.status !== "active") return { ok: false, reason: "ended" };
    if (roomIsExpired(room, now)) return { ok: false, reason: "expired" };
    if (room.participants.length >= MAX_PARTICIPANTS) return { ok: false, reason: "room_full" };
    const token = randomToken();
    room.participants.push({ token, name: cleanName(rawName), joinedAt: now, isHost: false });
    room.updatedAt = now;
    return { ok: true, token, state: publicState(room, token) };
  });
}

export async function getTurnPlaylistState(
  rawCode: string,
  token: string,
): Promise<TurnPlaylistResult<{ state: TurnPlaylistPublicState }>> {
  const code = normalizeTurnPlaylistCode(rawCode);
  return transact(code, (room, now) => {
    if (!room) return { ok: false, reason: "not_found" };
    if (room.status !== "active") return { ok: false, reason: "ended" };
    if (roomIsExpired(room, now)) return { ok: false, reason: "expired" };
    if (!room.participants.some((participant) => participant.token === token)) {
      return { ok: false, reason: "unknown_participant" };
    }
    return { ok: true, state: publicState(room, token) };
  });
}

export async function addTurnPlaylistSong(
  rawCode: string,
  token: string,
  rawTrack: unknown,
): Promise<TurnPlaylistResult<{ state: TurnPlaylistPublicState }>> {
  const code = normalizeTurnPlaylistCode(rawCode);
  return transact(code, (room, now) => {
    if (!room) return { ok: false, reason: "not_found" };
    if (room.status !== "active") return { ok: false, reason: "ended" };
    if (roomIsExpired(room, now)) return { ok: false, reason: "expired" };
    const participant = room.participants.find((entry) => entry.token === token);
    if (!participant) return { ok: false, reason: "unknown_participant" };
    if (room.participants.length < 2) return { ok: false, reason: "waiting_for_players" };
    if (room.currentTurnToken !== token) return { ok: false, reason: "not_your_turn" };
    if (room.entries.length >= MAX_ENTRIES) return { ok: false, reason: "playlist_full" };

    const track = cleanTrack(rawTrack);
    if (!track) return { ok: false, reason: "invalid_track" };
    if (room.entries.some((entry) => entry.track.spotifyId === track.spotifyId)) {
      return { ok: false, reason: "duplicate_track" };
    }

    room.entries.push({
      id: randomToken(),
      track,
      byName: participant.name,
      addedAt: now,
      round: room.round,
      participantToken: participant.token,
    });
    const currentIndex = room.participants.findIndex((entry) => entry.token === token);
    const nextIndex = (currentIndex + 1) % room.participants.length;
    room.currentTurnToken = room.participants[nextIndex].token;
    if (nextIndex === 0) room.round++;
    room.updatedAt = now;
    return { ok: true, state: publicState(room, token) };
  });
}

export async function leaveTurnPlaylist(
  rawCode: string,
  token: string,
): Promise<TurnPlaylistResult<{ ended?: boolean }>> {
  const code = normalizeTurnPlaylistCode(rawCode);
  return transact(code, (room, now) => {
    if (!room) return { ok: false, reason: "not_found" };
    if (room.status !== "active") return { ok: false, reason: "ended" };
    const index = room.participants.findIndex((participant) => participant.token === token);
    if (index < 0) return { ok: false, reason: "unknown_participant" };
    if (token === room.hostToken) {
      room.status = "ended";
      room.updatedAt = now;
      return { ok: true, ended: true };
    }

    const wasTurn = room.currentTurnToken === token;
    room.participants.splice(index, 1);
    if (wasTurn) {
      if (room.participants.length === 0) {
        room.status = "ended";
      } else {
        const count = room.participants.length;
        const nextUnplayed = Array.from({ length: count }, (_, offset) => room.participants[(index + offset) % count])
          .find((participant) => !room.entries.some((entry) => entry.round === room.round && entry.participantToken === participant.token));
        if (nextUnplayed) {
          room.currentTurnToken = nextUnplayed.token;
        } else {
          room.round++;
          room.currentTurnToken = room.participants[0].token;
        }
      }
    }
    room.updatedAt = now;
    return { ok: true, ended: room.status === "ended" };
  });
}

export async function endTurnPlaylist(
  rawCode: string,
  hostToken: string,
): Promise<TurnPlaylistResult> {
  const code = normalizeTurnPlaylistCode(rawCode);
  return transact(code, (room, now) => {
    if (!room) return { ok: false, reason: "not_found" };
    if (room.status !== "active") return { ok: false, reason: "ended" };
    if (room.hostToken !== hostToken) return { ok: false, reason: "not_host" };
    room.status = "ended";
    room.updatedAt = now;
    return { ok: true };
  });
}
