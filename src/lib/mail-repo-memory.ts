import { MAIL_CAP, MAIL_TTL_MS, type MailEntry, type MailRepo } from "./mail-repo";

/**
 * Backend en memoria para el buzon (dev local / sin DATABASE_URL).
 * Mismo contrato que el backend Postgres.
 */

const entries = new Map<string, MailEntry>();

function prune(now: number): void {
  if (entries.size < MAIL_CAP + 1) {
    for (const [code, entry] of entries) {
      if (now - entry.createdAt > MAIL_TTL_MS) entries.delete(code);
    }
    return;
  }
  // Sobrepasado el tope: descarta las más antiguas primero.
  const sorted = [...entries.values()].sort((a, b) => a.createdAt - b.createdAt);
  for (const entry of sorted) {
    if (entries.size <= MAIL_CAP) break;
    entries.delete(entry.code);
  }
}

function isUsable(entry: MailEntry | undefined, now: number): entry is MailEntry {
  return Boolean(entry && !entry.revokedAt && now - entry.createdAt <= MAIL_TTL_MS);
}

function copyEntry(entry: MailEntry, includeAssets = true): MailEntry {
  return {
    ...entry,
    tracks: entry.tracks ? entry.tracks.map((track) => ({ ...track })) : entry.tracks,
    audioData: includeAssets && entry.audioData ? new Uint8Array(entry.audioData) : null,
    voiceNoteData: includeAssets && entry.voiceNoteData ? new Uint8Array(entry.voiceNoteData) : null,
  };
}

export const memoryMailRepo: MailRepo = {
  async insert(entry) {
    const now = Date.now();
    prune(now);
    if (entries.has(entry.code)) return false;
    entries.set(entry.code, copyEntry(entry));
    return true;
  },

  async read(code) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    return isUsable(entry, now) ? copyEntry(entry) : null;
  },

  async open(code) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    if (!isUsable(entry, now)) return null;
    entry.lastOpenedAt = now;
    entry.openCount += 1;
    return copyEntry(entry);
  },

  async getAudio(code) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    if (!isUsable(entry, now)) return null;
    return {
      audioMode: entry.audioMode ?? "youtube",
      audioUrl: entry.audioUrl ?? null,
      audioData: entry.audioData ? new Uint8Array(entry.audioData) : null,
      audioContentType: entry.audioContentType ?? null,
    };
  },

  async getVoiceNote(code) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    if (!isUsable(entry, now) || !entry.voiceNoteData || !entry.voiceNoteContentType) return null;
    return {
      audioData: new Uint8Array(entry.voiceNoteData),
      contentType: entry.voiceNoteContentType,
      durationMs: entry.voiceNoteDurationMs ?? null,
    };
  },

  async getForManagement(code, managementTokenHash) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    if (!entry || now - entry.createdAt > MAIL_TTL_MS || entry.managementTokenHash !== managementTokenHash) return null;
    return copyEntry(entry, false);
  },

  async revoke(code, managementTokenHash, at) {
    const now = Date.now();
    prune(now);
    const entry = entries.get(code);
    if (!entry || now - entry.createdAt > MAIL_TTL_MS || entry.managementTokenHash !== managementTokenHash) return null;
    entry.revokedAt ??= at;
    return copyEntry(entry, false);
  },


  async setVideoId(code, videoId, trackIndex = 0) {
    const entry = entries.get(code);
    if (!entry || entry.revokedAt) return;
    if (trackIndex <= 0) entry.videoId = videoId;
    if (entry.tracks?.[trackIndex]) entry.tracks[trackIndex].videoId = videoId;
  },
};
