import { Buffer } from "node:buffer";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  MAIL_TTL_MS,
  normalizeMailTheme,
  type MailAudioAsset,
  type MailEntry,
  type MailRepo,
  type MailTrack,
  type MailVoiceNoteAsset,
} from "./mail-repo";

/**
 * Backend Postgres para el buzón (Vercel multi-instancia). Los audios subidos
 * y notas de voz se guardan como BYTEA con límites pequeños.
 */
let ensured = false;

async function ensureTable(): Promise<void> {
  if (ensured) return;
  const db = getDb();
  if (!db) return;
  await db.execute(sql`CREATE TABLE IF NOT EXISTS song_mail (
    code TEXT PRIMARY KEY,
    sp_track_id TEXT,
    video_id TEXT,
    audio_mode TEXT NOT NULL DEFAULT 'youtube',
    audio_url TEXT,
    audio_data BYTEA,
    audio_content_type TEXT,
    audio_file_name TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    duration_ms BIGINT,
    message TEXT,
    excerpt_start_ms BIGINT,
    excerpt_end_ms BIGINT,
    cover_url TEXT,
    tracks JSONB,
    collection_title TEXT,
    theme TEXT NOT NULL DEFAULT 'classic',
    scheduled_at BIGINT,
    guess_clue TEXT,
    voice_note_data BYTEA,
    voice_note_content_type TEXT,
    voice_note_file_name TEXT,
    voice_note_duration_ms BIGINT,
    management_token_hash TEXT,
    revoked_at BIGINT,
    created_at BIGINT NOT NULL,
    last_opened_at BIGINT,
    open_count BIGINT NOT NULL DEFAULT 0
  )`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS excerpt_start_ms BIGINT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS excerpt_end_ms BIGINT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS tracks JSONB`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS collection_title TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic'`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS scheduled_at BIGINT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS guess_clue TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS audio_mode TEXT NOT NULL DEFAULT 'youtube'`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS audio_url TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS audio_data BYTEA`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS audio_content_type TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS audio_file_name TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS cover_url TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS voice_note_data BYTEA`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS voice_note_content_type TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS voice_note_file_name TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS voice_note_duration_ms BIGINT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS management_token_hash TEXT`);
  await db.execute(sql`ALTER TABLE song_mail ADD COLUMN IF NOT EXISTS revoked_at BIGINT`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS song_mail_created_at_idx ON song_mail(created_at)`);
  // Expired links and their BYTEA uploads must not accumulate forever.
  await db.execute(sql`DELETE FROM song_mail WHERE created_at < ${Date.now() - MAIL_TTL_MS}`);
  ensured = true;
}

interface MailSqlRow {
  code: string;
  sp_track_id: string | null;
  video_id: string | null;
  audio_mode: string | null;
  audio_url: string | null;
  audio_content_type: string | null;
  audio_file_name: string | null;
  title: string;
  artist: string;
  duration_ms: number | string | bigint | null;
  message: string | null;
  excerpt_start_ms: number | string | bigint | null;
  excerpt_end_ms: number | string | bigint | null;
  cover_url: string | null;
  tracks: unknown;
  collection_title: string | null;
  theme: string | null;
  scheduled_at: number | string | bigint | null;
  guess_clue: string | null;
  voice_note_content_type: string | null;
  voice_note_file_name: string | null;
  voice_note_duration_ms: number | string | bigint | null;
  management_token_hash: string | null;
  revoked_at: number | string | bigint | null;
  created_at: number | string | bigint;
  last_opened_at: number | string | bigint | null;
  open_count: number | string | bigint;
}

interface MailAudioSqlRow {
  audio_mode: string | null;
  audio_url: string | null;
  audio_data: Uint8Array | null;
  audio_content_type: string | null;
}

interface MailVoiceNoteSqlRow {
  voice_note_data: Uint8Array | null;
  voice_note_content_type: string | null;
  voice_note_duration_ms: number | string | bigint | null;
}

const MAIL_COLUMNS = sql.raw(
  "code, sp_track_id, video_id, audio_mode, audio_url, audio_content_type, audio_file_name, title, artist, duration_ms, message, excerpt_start_ms, excerpt_end_ms, cover_url, tracks, collection_title, theme, scheduled_at, guess_clue, voice_note_content_type, voice_note_file_name, voice_note_duration_ms, management_token_hash, revoked_at, created_at, last_opened_at, open_count",
);

function audioMode(value: string | null): MailEntry["audioMode"] {
  return value === "upload" || value === "url" ? value : "youtube";
}

function parseTracks(value: unknown): MailTrack[] | null {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!Array.isArray(raw)) return null;
  const tracks = raw.filter((item): item is MailTrack => {
    if (!item || typeof item !== "object") return false;
    const track = item as Partial<MailTrack>;
    return typeof track.title === "string" && typeof track.artist === "string";
  });
  return tracks.length > 0 ? tracks : null;
}

function fromRow(r: MailSqlRow): MailEntry {
  return {
    code: r.code,
    spTrackId: r.sp_track_id,
    videoId: r.video_id,
    audioMode: audioMode(r.audio_mode),
    audioUrl: r.audio_url,
    audioData: null,
    audioContentType: r.audio_content_type,
    audioFileName: r.audio_file_name,
    coverUrl: r.cover_url,
    voiceNoteData: null,
    voiceNoteContentType: r.voice_note_content_type,
    voiceNoteFileName: r.voice_note_file_name,
    voiceNoteDurationMs: r.voice_note_duration_ms == null ? null : Number(r.voice_note_duration_ms),
    managementTokenHash: r.management_token_hash,
    revokedAt: r.revoked_at == null ? null : Number(r.revoked_at),
    title: r.title,
    artist: r.artist,
    durationMs: r.duration_ms == null ? null : Number(r.duration_ms),
    message: r.message,
    excerptStartMs: r.excerpt_start_ms == null ? null : Number(r.excerpt_start_ms),
    excerptEndMs: r.excerpt_end_ms == null ? null : Number(r.excerpt_end_ms),
    tracks: parseTracks(r.tracks),
    collectionTitle: r.collection_title,
    theme: normalizeMailTheme(r.theme),
    scheduledAt: r.scheduled_at == null ? null : Number(r.scheduled_at),
    guessClue: r.guess_clue,
    createdAt: Number(r.created_at),
    lastOpenedAt: r.last_opened_at == null ? null : Number(r.last_opened_at),
    openCount: Number(r.open_count),
  };
}

export const pgMailRepo: MailRepo = {
  async insert(entry) {
    const db = getDb();
    if (!db) return false;
    await ensureTable();
    const audioData = entry.audioData ? Buffer.from(entry.audioData) : null;
    const voiceNoteData = entry.voiceNoteData ? Buffer.from(entry.voiceNoteData) : null;
    const result = await db.execute(sql`
      INSERT INTO song_mail
        (code, sp_track_id, video_id, audio_mode, audio_url, audio_data,
         audio_content_type, audio_file_name, title, artist, duration_ms, message,
         excerpt_start_ms, excerpt_end_ms, cover_url, tracks, collection_title, theme,
         scheduled_at, guess_clue, voice_note_data, voice_note_content_type,
         voice_note_file_name, voice_note_duration_ms, management_token_hash,
         revoked_at, created_at, last_opened_at, open_count)
      VALUES
        (${entry.code}, ${entry.spTrackId}, ${entry.videoId}, ${entry.audioMode ?? "youtube"},
         ${entry.audioUrl ?? null}, ${audioData}, ${entry.audioContentType ?? null},
         ${entry.audioFileName ?? null}, ${entry.title}, ${entry.artist}, ${entry.durationMs},
         ${entry.message}, ${entry.excerptStartMs}, ${entry.excerptEndMs}, ${entry.coverUrl ?? null},
         ${entry.tracks ? JSON.stringify(entry.tracks) : null}::jsonb, ${entry.collectionTitle ?? null},
         ${entry.theme ?? "classic"}, ${entry.scheduledAt ?? null}, ${entry.guessClue ?? null},
         ${voiceNoteData}, ${entry.voiceNoteContentType ?? null}, ${entry.voiceNoteFileName ?? null},
         ${entry.voiceNoteDurationMs ?? null}, ${entry.managementTokenHash ?? null}, ${entry.revokedAt ?? null},
         ${entry.createdAt}, ${entry.lastOpenedAt}, ${entry.openCount})
      ON CONFLICT (code) DO NOTHING
      RETURNING code`);
    return result.rows.length > 0;
  },

  async read(code) {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      SELECT ${MAIL_COLUMNS} FROM song_mail
      WHERE code=${code} AND revoked_at IS NULL AND created_at >= ${now - MAIL_TTL_MS}`);
    return result.rows[0] ? fromRow(result.rows[0] as unknown as MailSqlRow) : null;
  },

  async open(code) {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      UPDATE song_mail
      SET last_opened_at=${now}, open_count=open_count + 1
      WHERE code=${code} AND revoked_at IS NULL AND created_at >= ${now - MAIL_TTL_MS}
      RETURNING ${MAIL_COLUMNS}`);
    return result.rows[0] ? fromRow(result.rows[0] as unknown as MailSqlRow) : null;
  },

  async getAudio(code): Promise<MailAudioAsset | null> {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      SELECT audio_mode, audio_url, audio_data, audio_content_type FROM song_mail
      WHERE code=${code} AND revoked_at IS NULL AND created_at >= ${now - MAIL_TTL_MS}`);
    const row = result.rows[0] as unknown as MailAudioSqlRow | undefined;
    if (!row) return null;
    return {
      audioMode: audioMode(row.audio_mode) ?? "youtube",
      audioUrl: row.audio_url,
      audioData: row.audio_data ? new Uint8Array(row.audio_data) : null,
      audioContentType: row.audio_content_type,
    };
  },

  async getVoiceNote(code): Promise<MailVoiceNoteAsset | null> {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      SELECT voice_note_data, voice_note_content_type, voice_note_duration_ms FROM song_mail
      WHERE code=${code} AND revoked_at IS NULL AND created_at >= ${now - MAIL_TTL_MS}`);
    const row = result.rows[0] as unknown as MailVoiceNoteSqlRow | undefined;
    if (!row?.voice_note_data || !row.voice_note_content_type) return null;
    return {
      audioData: new Uint8Array(row.voice_note_data),
      contentType: row.voice_note_content_type,
      durationMs: row.voice_note_duration_ms == null ? null : Number(row.voice_note_duration_ms),
    };
  },

  async getForManagement(code, managementTokenHash) {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      SELECT ${MAIL_COLUMNS} FROM song_mail
      WHERE code=${code} AND management_token_hash=${managementTokenHash}
        AND created_at >= ${now - MAIL_TTL_MS}`);
    return result.rows[0] ? fromRow(result.rows[0] as unknown as MailSqlRow) : null;
  },

  async revoke(code, managementTokenHash, at) {
    const db = getDb();
    if (!db) return null;
    await ensureTable();
    const now = Date.now();
    const result = await db.execute(sql`
      UPDATE song_mail SET revoked_at=COALESCE(revoked_at, ${at})
      WHERE code=${code} AND management_token_hash=${managementTokenHash}
        AND created_at >= ${now - MAIL_TTL_MS}
      RETURNING ${MAIL_COLUMNS}`);
    return result.rows[0] ? fromRow(result.rows[0] as unknown as MailSqlRow) : null;
  },

  async setVideoId(code, videoId, trackIndex = 0) {
    const db = getDb();
    if (!db) return;
    await ensureTable();
    if (trackIndex <= 0) {
      await db.execute(sql`UPDATE song_mail
        SET video_id=${videoId},
            tracks=CASE WHEN tracks IS NULL THEN NULL
              ELSE jsonb_set(tracks, ARRAY['0','videoId'], to_jsonb(${videoId}::text), true) END
        WHERE code=${code} AND revoked_at IS NULL`);
      return;
    }
    await db.execute(sql`UPDATE song_mail
      SET tracks=jsonb_set(tracks, ARRAY[${String(trackIndex)}::text,'videoId'], to_jsonb(${videoId}::text), true)
      WHERE code=${code} AND revoked_at IS NULL AND tracks IS NOT NULL`);
  },
};
