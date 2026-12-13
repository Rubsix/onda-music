import { createHash, randomBytes } from "node:crypto";
import { getDb } from "@/db";
import { lookupMailLyrics, type MailLyrics } from "./mail-lyrics";
import { resolveAudiusPreviewUrl } from "./audius-preview";
import { resolveVideo } from "./youtube-server";
import { memoryMailRepo } from "./mail-repo-memory";
import { pgMailRepo } from "./mail-repo-pg";
import {
  MAIL_AUDIO_MAX_BYTES,
  MAIL_CLUE_MAX,
  MAIL_COLLECTION_TITLE_MAX,
  MAIL_EXCERPT_MAX_MS,
  MAIL_EXCERPT_MIN_MS,
  MAIL_MAX_TRACKS,
  MAIL_MESSAGE_MAX,
  MAIL_SCHEDULE_MAX_AHEAD_MS,
  MAIL_SCHEDULE_MIN_LEAD_MS,
  MAIL_TTL_MS,
  normalizeMailTheme,
  MAIL_VOICE_NOTE_MAX_BYTES,
  MAIL_VOICE_NOTE_MAX_DURATION_MS,
  normalizeMailCode,
  randomMailCode,
  type MailAudioAsset,
  type MailAudioMode,
  type MailEntry,
  type MailTheme,
  type MailTrack,
  type MailVoiceNoteAsset,
  type MailRepo,
} from "./mail-repo";

/**
 * Buzón de canciones: crear dedicatorias y abrirlas.
 *
 * Con DATABASE_URL vive en Postgres (funciona entre instancias de Vercel),
 * incluidos los archivos subidos; sin ella, en memoria (solo desarrollo).
 * Para YouTube, el receptor recibe el ID necesario para mostrar el iframe,
 * que puede revelar la información propia de YouTube; título/artista no se
 * envían como campos separados.
 */

let warnedMemory = false;

function getMailRepo(): MailRepo {
  if (getDb()) return pgMailRepo;
  if (!warnedMemory) {
    warnedMemory = true;
    console.warn(
      "[mail] Sin DATABASE_URL, el buzon de canciones es en memoria: los enlaces no sobreviven al reinicio de la instancia.",
    );
  }
  return memoryMailRepo;
}

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const SP_ID_RE = /^[A-Za-z0-9]{10,64}$/;
const ALLOWED_AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/i;

export function normalizeMailAudioUrl(value: string): string | null {
  if (value.length > 2_048) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      (url.port && url.port !== "443") ||
      url.username ||
      url.password ||
      url.hash ||
      !host.includes(".") ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.includes(":") ||
      /^\d+(?:\.\d+){3}$/.test(host) ||
      host === "youtube.com" || host.endsWith(".youtube.com") ||
      host === "youtu.be" || host.endsWith(".youtu.be") ||
      host === "youtube-nocookie.com" || host.endsWith(".youtube-nocookie.com")
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeMailCoverUrl(value: string): string | null {
  if (value.length > 2_048) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      (url.port && url.port !== "443") ||
      url.username ||
      url.password ||
      url.hash ||
      (host !== "i.scdn.co" && host !== "mosaic.scdn.co")
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeMailTrack(value: unknown): MailTrack | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<MailTrack>;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  if (!title) return null;
  const artist = typeof raw.artist === "string" ? raw.artist.trim().slice(0, 80) : "";
  const videoId = typeof raw.videoId === "string" && YT_ID_RE.test(raw.videoId) ? raw.videoId : null;
  const spTrackId = typeof raw.spTrackId === "string" && SP_ID_RE.test(raw.spTrackId) ? raw.spTrackId : null;
  if (!videoId && !spTrackId) return null;
  const duration = Number(raw.durationMs);
  const durationMs = Number.isFinite(duration) && duration > 0 && duration <= 24 * 60 * 60 * 1_000
    ? Math.floor(duration)
    : null;
  const coverUrl = typeof raw.coverUrl === "string" ? normalizeMailCoverUrl(raw.coverUrl) : null;
  return {
    spTrackId,
    videoId,
    title,
    artist: artist || "Desconocido",
    message: typeof raw.message === "string" ? raw.message.trim().slice(0, MAIL_MESSAGE_MAX) || null : null,
    durationMs,
    coverUrl,
    excerptStartMs: null,
    excerptEndMs: null,
  };
}

function normalizeMailTracks(value: unknown): MailTrack[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAIL_MAX_TRACKS) return null;
  const tracks = value.map(normalizeMailTrack);
  if (tracks.some((track) => track === null)) return null;
  const normalized = tracks as MailTrack[];
  const keys = normalized.map((track) => track.spTrackId ?? track.videoId ?? `${track.title}\u0000${track.artist}`);
  if (new Set(keys).size !== keys.length) return null;
  return normalized;
}

export interface CreateMailInput {
  spTrackId?: string | null;
  videoId?: string | null;
  title: string;
  artist: string;
  durationMs?: number | null;
  message?: string | null;
  tracks?: MailTrack[] | null;
  collectionTitle?: string | null;
  theme?: unknown;
  scheduledAt?: number | null;
  guessClue?: string | null;
  excerptStartMs?: number | null;
  excerptEndMs?: number | null;
  audioMode?: MailAudioMode;
  audioUrl?: string | null;
  audioData?: Uint8Array | null;
  audioContentType?: string | null;
  audioFileName?: string | null;
  coverUrl?: string | null;
  voiceNoteData?: Uint8Array | null;
  voiceNoteContentType?: string | null;
  voiceNoteFileName?: string | null;
  voiceNoteDurationMs?: number | null;
}

export async function createMail(
  input: CreateMailInput,
): Promise<
  | { ok: true; code: string; managementToken: string; createdAt: number; expiresAt: number }
  | { ok: false; reason: string }
> {
  const audioMode = input.audioMode ?? "youtube";
  if (audioMode !== "youtube" && audioMode !== "upload" && audioMode !== "url") {
    return { ok: false, reason: "bad_audio_source" };
  }
  const tracks = input.tracks == null ? null : normalizeMailTracks(input.tracks);
  if (input.tracks != null && !tracks) return { ok: false, reason: "bad_mixtape" };
  if (tracks && audioMode !== "youtube") return { ok: false, reason: "bad_mixtape" };

  let scheduledAt: number | null = null;
  if (input.scheduledAt != null) {
    const value = Number(input.scheduledAt);
    const now = Date.now();
    if (
      !Number.isFinite(value) ||
      value < now + MAIL_SCHEDULE_MIN_LEAD_MS ||
      value > now + MAIL_SCHEDULE_MAX_AHEAD_MS
    ) return { ok: false, reason: "bad_schedule" };
    scheduledAt = Math.floor(value);
  }

  const firstTrack = tracks?.[0] ?? null;
  const title = firstTrack?.title ?? ((input.title ?? "").trim().slice(0, 120) || (audioMode === "youtube" ? "" : "Audio personalizado"));
  if (!title) return { ok: false, reason: "bad_track" };
  const artist = firstTrack?.artist ?? ((input.artist ?? "").trim().slice(0, 80) || "Desconocido");
  const videoId = audioMode === "youtube"
    ? firstTrack?.videoId ?? (input.videoId && YT_ID_RE.test(input.videoId) ? input.videoId : null)
    : null;
  const spTrackId = audioMode === "youtube"
    ? firstTrack?.spTrackId ?? (input.spTrackId && SP_ID_RE.test(input.spTrackId) ? input.spTrackId : null)
    : null;
  if (audioMode === "youtube" && !videoId && !spTrackId) return { ok: false, reason: "bad_track" };

  let audioUrl: string | null = null;
  let audioData: Uint8Array | null = null;
  let audioContentType: string | null = null;
  let audioFileName: string | null = null;
  if (audioMode === "upload") {
    if (!input.audioData || input.audioData.byteLength === 0 || input.audioData.byteLength > MAIL_AUDIO_MAX_BYTES) {
      return { ok: false, reason: "bad_audio_file" };
    }
    audioContentType = (input.audioContentType ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIME_RE.test(audioContentType)) return { ok: false, reason: "bad_audio_file" };
    audioData = new Uint8Array(input.audioData);
    audioFileName = (input.audioFileName ?? "audio").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120);
  } else if (audioMode === "url") {
    audioUrl = input.audioUrl ? normalizeMailAudioUrl(input.audioUrl) : null;
    if (!audioUrl) return { ok: false, reason: "bad_audio_url" };
  }

  let voiceNoteData: Uint8Array | null = null;
  let voiceNoteContentType: string | null = null;
  let voiceNoteFileName: string | null = null;
  let voiceNoteDurationMs: number | null = null;
  if (input.voiceNoteData) {
    if (
      audioMode !== "youtube" ||
      tracks !== null ||
      input.voiceNoteData.byteLength === 0 ||
      input.voiceNoteData.byteLength > MAIL_VOICE_NOTE_MAX_BYTES
    ) return { ok: false, reason: "bad_voice_note" };
    voiceNoteContentType = (input.voiceNoteContentType ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIME_RE.test(voiceNoteContentType)) return { ok: false, reason: "bad_voice_note" };
    voiceNoteData = new Uint8Array(input.voiceNoteData);
    voiceNoteFileName = (input.voiceNoteFileName ?? "nota-de-voz").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120);
    const voiceDuration = Number(input.voiceNoteDurationMs);
    if (Number.isFinite(voiceDuration) && voiceDuration > 0) {
      voiceNoteDurationMs = Math.min(Math.floor(voiceDuration), MAIL_VOICE_NOTE_MAX_DURATION_MS);
    }
  }

  const coverUrl = firstTrack?.coverUrl ?? (input.coverUrl ? normalizeMailCoverUrl(input.coverUrl) : null);
  const message = (input.message ?? "").trim().slice(0, MAIL_MESSAGE_MAX) || null;
  const durationValue = Number(firstTrack?.durationMs ?? input.durationMs);
  const durationMs = Number.isFinite(durationValue) && durationValue > 0
    ? Math.floor(durationValue)
    : null;
  const collectionTitle = tracks
    ? (input.collectionTitle ?? "").trim().slice(0, MAIL_COLLECTION_TITLE_MAX) || "Nuestra mini-mixtape"
    : null;
  const theme = normalizeMailTheme(input.theme);
  const guessClue = (input.guessClue ?? "").trim().slice(0, MAIL_CLUE_MAX) || null;

  let excerptStartMs: number | null = null;
  let excerptEndMs: number | null = null;
  const hasExcerpt = input.excerptStartMs != null || input.excerptEndMs != null;
  if (hasExcerpt && (audioMode !== "youtube" || tracks !== null)) return { ok: false, reason: "bad_excerpt" };
  if (hasExcerpt) {
    if (input.excerptStartMs == null || input.excerptEndMs == null) {
      return { ok: false, reason: "bad_excerpt" };
    }
    const start = Number(input.excerptStartMs);
    const end = Number(input.excerptEndMs);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      durationMs === null ||
      start < 0 ||
      end > durationMs ||
      end - start < MAIL_EXCERPT_MIN_MS ||
      end - start > MAIL_EXCERPT_MAX_MS
    ) {
      return { ok: false, reason: "bad_excerpt" };
    }
    excerptStartMs = Math.floor(start);
    excerptEndMs = Math.floor(end);
  }

  const repo = getMailRepo();
  const managementToken = randomBytes(32).toString("base64url");
  const managementTokenHash = createHash("sha256").update(managementToken).digest("hex");
  const createdAt = Date.now();
  for (let i = 0; i < 10; i++) {
    const entry: MailEntry = {
      code: randomMailCode(),
      spTrackId,
      videoId,
      audioMode,
      audioUrl,
      audioData,
      audioContentType,
      audioFileName,
      coverUrl,
      voiceNoteData,
      voiceNoteContentType,
      voiceNoteFileName,
      voiceNoteDurationMs,
      managementTokenHash,
      revokedAt: null,
      title,
      artist,
      durationMs,
      message,
      excerptStartMs,
      excerptEndMs,
      tracks,
      collectionTitle,
      theme,
      scheduledAt,
      guessClue,
      createdAt,
      lastOpenedAt: null,
      openCount: 0,
    };
    if (await repo.insert(entry)) {
      return { ok: true, code: entry.code, managementToken, createdAt, expiresAt: createdAt + MAIL_TTL_MS };
    }
  }
  return { ok: false, reason: "collision" };
}

export interface ResolvedMailTrack extends MailTrack {
  audiusPreviewAvailable: boolean;
  lyrics: MailLyrics | null;
  available: boolean;
}

export type OpenMailResult =
  | {
      ok: true;
      videoId: string | null;
      audioMode: MailAudioMode;
      audiusPreviewAvailable: boolean;
      message: string | null;
      excerpt: { startMs: number; endMs: number } | null;
      lyrics: MailLyrics | null;
      coverUrl?: string | null;
      voiceNoteAvailable?: boolean;
      voiceNoteDurationMs?: number | null;
      theme?: MailTheme;
      tracks?: ResolvedMailTrack[];
      collectionTitle?: string;
      activeTrackIndex?: number;
    }
  | { ok: true; gate: "guess"; clue: string; theme: MailTheme }
  | { ok: false; reason: "not_found" | "expired" | "resolve_failed" }
  | { ok: false; reason: "scheduled"; availableAt: number; theme: MailTheme }
  | { ok: false; reason: "wrong_guess"; clue: string };

export interface MailPreviewLookup {
  title: string;
  artist: string;
  durationMs: number | null;
  videoId: string | null;
  audioMode: MailAudioMode;
}

function recipientAssetsUnlocked(entry: MailEntry, now = Date.now()): boolean {
  return !(entry.scheduledAt && now < entry.scheduledAt) && !(entry.guessClue && entry.openCount < 1);
}

/** Resolve the player source for a selected track without blocking on lyrics. */
export async function resolveMailTrackForRecipient(
  rawCode: string,
  trackIndex: number,
  retry = false,
): Promise<ResolvedMailTrack | null> {
  const code = normalizeMailCode(rawCode);
  if (!code || !Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= MAIL_MAX_TRACKS) return null;
  const repo = getMailRepo();
  const entry = await repo.read(code);
  if (!entry || !recipientAssetsUnlocked(entry)) return null;
  const track = entry.tracks?.[trackIndex];
  if (!track) return null;

  const existingVideoId = track.videoId ?? (trackIndex === 0 ? entry.videoId : null);
  let videoId = retry ? null : existingVideoId;
  if (retry || !videoId) {
    const resolution = retry
      ? existingVideoId
        ? resolveVideo(track.title, track.artist, track.durationMs ?? 0, true, existingVideoId)
        : resolveVideo(track.title, track.artist, track.durationMs ?? 0, true)
      : resolveVideo(track.title, track.artist, track.durationMs ?? 0, false);
    videoId = await resolution.catch(() => null);
    if (videoId && videoId !== existingVideoId) await repo.setVideoId(entry.code, videoId, trackIndex);
  }
  return {
    ...track,
    videoId,
    audiusPreviewAvailable: false,
    lyrics: null,
    // The direct-audio route remains available even when the optional lookup misses.
    available: Boolean(videoId || track.spTrackId),
  };
}

/** Resolve lyrics only after the recipient chooses a track, so they cannot delay its player. */
export async function getMailTrackLyrics(
  rawCode: string,
  trackIndex: number,
): Promise<{ lyrics: MailLyrics | null } | null> {
  const code = normalizeMailCode(rawCode);
  if (!code || !Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= MAIL_MAX_TRACKS) return null;
  const entry = await getMailRepo().read(code);
  if (!entry || !recipientAssetsUnlocked(entry)) return null;
  const track = entry.tracks?.[trackIndex];
  if (!track) return null;
  const lyrics = await lookupMailLyrics(track.title, track.artist, track.durationMs).catch(() => null);
  return { lyrics };
}

function normalizedGuess(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

function guessMatches(entry: MailEntry, value: string): boolean {
  const track = entry.tracks?.[0];
  const guess = normalizedGuess(value);
  if (!guess) return false;
  return [track?.title ?? entry.title, track?.artist ?? entry.artist]
    .some((answer) => normalizedGuess(answer) === guess);
}

/**
 * Datos solo para resolución server-side de una preview. Los metadatos no se
 * devuelven al navegador y no se filtran mientras el regalo está programado
 * o a la espera de una adivinanza correcta.
 */
export async function getMailPreviewLookup(rawCode: string, trackIndex = 0): Promise<MailPreviewLookup | null> {
  const code = normalizeMailCode(rawCode);
  if (!code || !Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= MAIL_MAX_TRACKS) return null;
  const entry = await getMailRepo().read(code);
  if (!entry || !recipientAssetsUnlocked(entry)) return null;
  const track = entry.tracks?.[trackIndex];
  if (trackIndex > 0 && !track) return null;
  return {
    title: track?.title ?? entry.title,
    artist: track?.artist ?? entry.artist,
    durationMs: track?.durationMs ?? entry.durationMs,
    videoId: trackIndex === 0 ? track?.videoId ?? entry.videoId : track?.videoId ?? null,
    audioMode: trackIndex === 0 ? entry.audioMode ?? "youtube" : "youtube",
  };
}

/** Returns only the selected custom audio asset, without mutating open statistics. */
export async function getMailAudioAsset(rawCode: string): Promise<MailAudioAsset | null> {
  const code = normalizeMailCode(rawCode);
  if (!code) return null;
  const repo = getMailRepo();
  const entry = await repo.read(code);
  if (!entry || !recipientAssetsUnlocked(entry)) return null;
  return repo.getAudio(code);
}

export async function getMailVoiceNoteAsset(rawCode: string): Promise<MailVoiceNoteAsset | null> {
  const code = normalizeMailCode(rawCode);
  if (!code) return null;
  const repo = getMailRepo();
  const entry = await repo.read(code);
  if (!entry || !recipientAssetsUnlocked(entry)) return null;
  return repo.getVoiceNote(code);
}

export interface MailManagementSnapshot {
  code: string;
  createdAt: number;
  expiresAt: number;
  lastOpenedAt: number | null;
  openCount: number;
  revokedAt: number | null;
  scheduledAt: number | null;
  collectionTitle: string | null;
  trackCount: number;
  theme: MailTheme;
}

function managementTokenDigest(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  return createHash("sha256").update(value).digest("hex");
}

function managementSnapshot(entry: MailEntry): MailManagementSnapshot {
  return {
    code: entry.code,
    createdAt: entry.createdAt,
    expiresAt: entry.createdAt + MAIL_TTL_MS,
    lastOpenedAt: entry.lastOpenedAt,
    openCount: entry.openCount,
    revokedAt: entry.revokedAt ?? null,
    scheduledAt: entry.scheduledAt ?? null,
    collectionTitle: entry.collectionTitle ?? null,
    trackCount: Math.max(1, entry.tracks?.length ?? 1),
    theme: entry.theme ?? "classic",
  };
}

/** Management credentials are bearer secrets and never appear in recipient responses. */
export async function getMailManagement(
  rawCode: string,
  token: string,
): Promise<MailManagementSnapshot | null> {
  const code = normalizeMailCode(rawCode);
  const digest = managementTokenDigest(token);
  if (!code || !digest) return null;
  const entry = await getMailRepo().getForManagement(code, digest);
  return entry ? managementSnapshot(entry) : null;
}

export async function revokeMail(
  rawCode: string,
  token: string,
): Promise<MailManagementSnapshot | null> {
  const code = normalizeMailCode(rawCode);
  const digest = managementTokenDigest(token);
  if (!code || !digest) return null;
  const entry = await getMailRepo().revoke(code, digest, Date.now());
  return entry ? managementSnapshot(entry) : null;
}

async function resolveMailTrack(
  entry: MailEntry,
  track: MailTrack,
  trackIndex: number,
  repo: MailRepo,
): Promise<ResolvedMailTrack> {
  let videoId = track.videoId ?? (trackIndex === 0 ? entry.videoId : null);
  const previewPromise = videoId
    ? Promise.resolve(null)
    : resolveAudiusPreviewUrl(track.title, track.artist, track.durationMs).catch(() => null);
  const lyricsPromise = lookupMailLyrics(track.title, track.artist, track.durationMs).catch(() => null);
  if (!videoId) {
    videoId = await resolveVideo(track.title, track.artist, track.durationMs ?? 0).catch(() => null);
    if (videoId) await repo.setVideoId(entry.code, videoId, trackIndex);
  }
  const [previewUrl, lyrics] = await Promise.all([previewPromise, lyricsPromise]);
  return {
    ...track,
    videoId,
    audiusPreviewAvailable: Boolean(previewUrl),
    lyrics,
    available: Boolean(videoId || previewUrl),
  };
}

/**
 * Open only after any scheduled date and surprise gate. Playlist track metadata
 * is returned only after that gate; the first track is prepared now and later
 * tracks resolve lazily through the private recipient route when selected.
 */
export async function openMail(
  rawCode: string,
  options: { guess?: string; skipGuess?: boolean } = {},
): Promise<OpenMailResult> {
  const code = normalizeMailCode(rawCode);
  if (!code) return { ok: false, reason: "not_found" };
  const repo = getMailRepo();
  const pending = await repo.read(code);
  if (!pending) return { ok: false, reason: "not_found" };
  const theme = pending.theme ?? "classic";
  if (pending.scheduledAt && Date.now() < pending.scheduledAt) {
    return { ok: false, reason: "scheduled", availableAt: pending.scheduledAt, theme };
  }
  if (pending.guessClue && !options.skipGuess) {
    if (options.guess == null || options.guess.trim() === "") {
      return { ok: true, gate: "guess", clue: pending.guessClue, theme };
    }
    if (!guessMatches(pending, options.guess)) {
      return { ok: false, reason: "wrong_guess", clue: pending.guessClue };
    }
  }

  const entry = await repo.open(code);
  if (!entry) return { ok: false, reason: "not_found" };
  const audioMode = entry.audioMode ?? "youtube";
  const voiceNoteAvailable = Boolean(entry.voiceNoteContentType && entry.voiceNoteFileName);
  const voiceNoteDurationMs = entry.voiceNoteDurationMs ?? null;
  const themeData = theme === "classic" ? {} : { theme };
  if (audioMode !== "youtube") {
    return {
      ok: true,
      videoId: null,
      audioMode,
      audiusPreviewAvailable: false,
      message: entry.message,
      excerpt: null,
      lyrics: null,
      ...(entry.coverUrl ? { coverUrl: entry.coverUrl } : {}),
      ...(voiceNoteAvailable ? { voiceNoteAvailable: true, voiceNoteDurationMs } : {}),
      ...themeData,
    };
  }

  if (entry.tracks && entry.tracks.length > 1) {
    // Resolve only the first track before returning. Resolving up to five songs
    // in parallel can overload upstream search providers and leave the whole
    // gift spinning. Remaining tracks stay selectable and resolve on demand.
    const tracks: ResolvedMailTrack[] = entry.tracks.map((track) => ({
      ...track,
      audiusPreviewAvailable: false,
      lyrics: null,
      available: Boolean(track.videoId || track.spTrackId),
    }));
    const activeTrackIndex = tracks.findIndex((track) => track.available);
    if (activeTrackIndex < 0) return { ok: false, reason: "resolve_failed" };
    const resolvedFirst = await resolveMailTrack(entry, entry.tracks[activeTrackIndex], activeTrackIndex, repo);
    tracks[activeTrackIndex] = {
      ...resolvedFirst,
      available: tracks[activeTrackIndex].available || resolvedFirst.available,
    };
    const first = tracks[activeTrackIndex];
    return {
      ok: true,
      videoId: first.videoId,
      audioMode: "youtube",
      audiusPreviewAvailable: first.audiusPreviewAvailable,
      message: entry.message,
      excerpt: null,
      lyrics: first.lyrics,
      ...(first.coverUrl ? { coverUrl: first.coverUrl } : {}),
      tracks,
      collectionTitle: entry.collectionTitle ?? "Nuestra mini-mixtape",
      activeTrackIndex,
      ...themeData,
    };
  }

  const singleTrack: MailTrack = {
    spTrackId: entry.spTrackId,
    videoId: entry.videoId,
    title: entry.title,
    artist: entry.artist,
    message: null,
    durationMs: entry.durationMs,
    coverUrl: entry.coverUrl ?? null,
    excerptStartMs: entry.excerptStartMs,
    excerptEndMs: entry.excerptEndMs,
  };
  const resolved = await resolveMailTrack(entry, singleTrack, 0, repo);
  if (!resolved.available) return { ok: false, reason: "resolve_failed" };
  return {
    ok: true,
    videoId: resolved.videoId,
    audioMode: "youtube",
    audiusPreviewAvailable: resolved.audiusPreviewAvailable,
    message: entry.message,
    excerpt:
      entry.excerptStartMs !== null && entry.excerptEndMs !== null
        ? { startMs: entry.excerptStartMs, endMs: entry.excerptEndMs }
        : null,
    lyrics: resolved.lyrics,
    ...(entry.coverUrl ? { coverUrl: entry.coverUrl } : {}),
    ...(voiceNoteAvailable ? { voiceNoteAvailable: true, voiceNoteDurationMs } : {}),
    ...themeData,
  };
}
