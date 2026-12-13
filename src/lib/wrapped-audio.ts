"use client";

import { apiFetch, apiUrl } from "@/lib/backend";
import { fetchLyrics, getCachedLyrics } from "@/lib/lyrics";
import type { LyricsResponse } from "@/lib/lyrics-types";
import { invalidateStreamUrl, peekStreamUrl, resolveStreamUrl } from "@/lib/stream-race";
import type { Track } from "@/lib/types";

const videoInflight = new Map<string, Promise<string | null>>();
const highlightInflight = new Map<string, Promise<WrappedPreviewRange | null>>();
const YOUTUBE_ID = /^[\w-]{11}$/;
const WRAPPED_PREVIEW_DURATION_MS = 30_000;
const WRAPPED_PREVIEW_START_RATIO = 0.3;
const WRAPPED_CHORUS_LEAD_IN_MS = 4_000;
const WRAPPED_CHORUS_MIN_REPEAT_GAP_MS = 12_000;
const WRAPPED_CHORUS_MAX_LINE_GAP_MS = 9_000;
const WRAPPED_CHORUS_MAX_SPAN_MS = 18_000;

export interface WrappedPreviewRange {
  startMs: number;
  endMs: number;
}

/**
 * Duration-based fallback when synchronized lyrics do not reveal a repeated
 * chorus phrase; this is an estimate, not an official catalog highlight.
 */
export function getWrappedPreviewRange(track: Pick<Track, "durationMs">): WrappedPreviewRange {
  const durationMs = Number.isFinite(track.durationMs) ? Math.max(0, Math.floor(track.durationMs)) : 0;
  if (durationMs === 0) return { startMs: 0, endMs: 0 };

  const excerptDurationMs = Math.min(WRAPPED_PREVIEW_DURATION_MS, durationMs);
  const estimatedHighlightMs = Math.round(durationMs * WRAPPED_PREVIEW_START_RATIO);
  const startMs = Math.min(estimatedHighlightMs, durationMs - excerptDurationMs);
  return { startMs, endMs: startMs + excerptDurationMs };
}

function normalizeHighlightLyric(words: string): string {
  const normalized = words
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return /^(?:chorus|coro|estribillo|verse|verso|bridge|puente|intro|outro|instrumental|interlude|interludio|pre chorus|pre coro|post chorus|refrain|hook)(?:\s+\d+)?$/.test(normalized)
    ? ""
    : normalized;
}

function separatedLyricOccurrences(starts: number[]): number[] {
  const occurrences: number[] = [];
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (occurrences.length === 0 || start - occurrences[occurrences.length - 1] >= WRAPPED_CHORUS_MIN_REPEAT_GAP_MS) {
      occurrences.push(start);
    }
  }
  return occurrences;
}

/**
 * Uses repeated, synchronized lyric phrases as a chorus proxy. It cannot
 * identify an instrumental drop or prove which section is most energetic, so
 * callers should keep the duration-based range as a fallback.
 */
export function getWrappedLyricalHighlightRange(
  track: Pick<Track, "durationMs">,
  lyrics: Pick<LyricsResponse, "synced" | "lines"> | null | undefined,
): WrappedPreviewRange | null {
  const durationMs = Number.isFinite(track.durationMs) ? Math.max(0, Math.floor(track.durationMs)) : 0;
  if (durationMs <= 0 || !lyrics?.synced || !Array.isArray(lyrics.lines)) return null;

  const sortedLines = lyrics.lines
    .filter((line) => Number.isFinite(line.startMs) && line.startMs >= 0 && line.startMs < durationMs && typeof line.words === "string")
    .map((line) => ({ startMs: Math.floor(line.startMs), words: normalizeHighlightLyric(line.words) }))
    .filter((line) => line.words.length > 0)
    .sort((a, b) => a.startMs - b.startMs);
  const lines = sortedLines.filter((line, index) =>
    index === 0 || line.startMs !== sortedLines[index - 1].startMs || line.words !== sortedLines[index - 1].words,
  );
  if (lines.length < 4) return null;

  const sequences = new Map<string, { starts: number[]; lineCount: number; characterCount: number }>();
  for (let start = 0; start < lines.length; start++) {
    for (let lineCount = 2; lineCount <= 4 && start + lineCount <= lines.length; lineCount++) {
      const phrase = lines.slice(start, start + lineCount);
      if (phrase[phrase.length - 1].startMs - phrase[0].startMs > WRAPPED_CHORUS_MAX_SPAN_MS) break;
      if (phrase.slice(1).some((line, index) => line.startMs - phrase[index].startMs > WRAPPED_CHORUS_MAX_LINE_GAP_MS)) break;

      const key = phrase.map((line) => line.words).join("\u241f");
      const characterCount = phrase.reduce((total, line) => total + line.words.replace(/\s/g, "").length, 0);
      if (characterCount < 14) continue;
      const sequence = sequences.get(key) ?? { starts: [], lineCount, characterCount };
      sequence.starts.push(phrase[0].startMs);
      sequences.set(key, sequence);
    }
  }

  const targetChorusMs = durationMs * 0.32;
  let best: { startMs: number; score: number } | null = null;
  for (const sequence of sequences.values()) {
    const occurrences = separatedLyricOccurrences(sequence.starts);
    if (occurrences.length < 2) continue;
    const selectedStartMs = occurrences.reduce((closest, startMs) =>
      Math.abs(startMs - targetChorusMs) < Math.abs(closest - targetChorusMs) ? startMs : closest,
    );
    const distancePenalty = Math.abs(selectedStartMs - targetChorusMs) / durationMs * 20;
    const score = occurrences.length * 100 + sequence.lineCount * 10 + Math.min(sequence.characterCount, 80) / 8 - distancePenalty;
    if (!best || score > best.score) best = { startMs: selectedStartMs, score };
  }
  if (!best) return null;

  const excerptDurationMs = Math.min(WRAPPED_PREVIEW_DURATION_MS, durationMs);
  const startMs = Math.max(0, Math.min(best.startMs - WRAPPED_CHORUS_LEAD_IN_MS, durationMs - excerptDurationMs));
  return { startMs, endMs: startMs + excerptDurationMs };
}

/** Synchronously returns a lyric-based highlight when synced lyrics are cached. */
export function getCachedWrappedHighlightRange(track: Track): WrappedPreviewRange | null {
  if (!track?.key) return null;
  return getWrappedLyricalHighlightRange(track, getCachedLyrics(track.key));
}

/** Fetches synced lyrics once per track and resolves a likely chorus window. */
export function resolveWrappedHighlightRange(track: Track): Promise<WrappedPreviewRange | null> {
  if (!track?.key) return Promise.resolve(null);
  const cached = getCachedWrappedHighlightRange(track);
  if (cached) return Promise.resolve(cached);
  const existing = highlightInflight.get(track.key);
  if (existing) return existing;

  const request = fetchLyrics(track)
    .then((lyrics) => getWrappedLyricalHighlightRange(track, lyrics))
    .catch(() => null)
    .finally(() => {
      if (highlightInflight.get(track.key) === request) highlightInflight.delete(track.key);
    });
  highlightInflight.set(track.key, request);
  return request;
}

function cachedVideoId(track: Track): string | null {
  try {
    const cached = localStorage.getItem(`onda.v2.${track.key}`);
    if (cached && YOUTUBE_ID.test(cached)) return cached;
  } catch {
    // Continue with the ID supplied by the track.
  }
  return track.videoId && YOUTUBE_ID.test(track.videoId) ? track.videoId : null;
}

async function resolveVideoId(track: Track, retry = false): Promise<string | null> {
  const cached = cachedVideoId(track);
  if (cached && !retry) return cached;
  const existing = videoInflight.get(track.key);
  if (existing && !retry) return existing;

  const params = new URLSearchParams({
    t: track.title,
    a: track.artists[0]?.name ?? "",
    al: track.album?.name ?? "",
    d: String(track.durationMs),
    ...(retry ? { retry: "1", ...(cached ? { exclude: cached } : {}) } : {}),
  });
  const request = apiFetch(
    `/api/yt/resolve?${params}`,
    typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(15_000) } : undefined,
  )
    .then(async (response) => {
      if (!response.ok) return null;
      const body = await response.json().catch(() => ({})) as { videoId?: unknown };
      if (typeof body.videoId !== "string" || !YOUTUBE_ID.test(body.videoId) || (retry && body.videoId === cached)) return null;
      try {
        localStorage.setItem(`onda.v2.${track.key}`, body.videoId);
      } catch {
        // Resolution remains useful for this session if persistence is disabled.
      }
      return body.videoId;
    })
    .catch(() => null)
    .finally(() => {
      if (videoInflight.get(track.key) === request) videoInflight.delete(track.key);
    });
  videoInflight.set(track.key, request);
  return request;
}

/**
 * Reuse a recent stream synchronously so a click can start audio inside the
 * browser's user-activation window. `null` means it still needs resolving.
 */
export function getCachedWrappedAudioUrl(track: Track): string | null {
  if (!track?.key) return null;
  const videoId = cachedVideoId(track);
  return videoId ? peekStreamUrl(videoId) : null;
}

/** Build a same-backend URL for the server-side Wrapped audio proxy fallback. */
export function getWrappedAudioProxyUrl(track: Track, options: { retry?: boolean } = {}): string | null {
  if (!track?.key || !track.title) return null;
  const params = new URLSearchParams({
    t: track.title,
    a: track.artists[0]?.name ?? "",
    al: track.album?.name ?? "",
    d: String(track.durationMs),
  });
  const videoId = cachedVideoId(track);
  if (options.retry) {
    params.set("retry", "1");
    if (videoId) params.set("exclude", videoId);
  } else if (videoId) {
    params.set("videoId", videoId);
  }
  try {
    return apiUrl(`/api/wrapped/audio?${params.toString()}`);
  } catch {
    return null;
  }
}

/** Resolve a direct stream for Wrapped's private audio queue only. */
export async function resolveWrappedAudioUrl(
  track: Track,
  options: { refresh?: boolean; retryVideo?: boolean } = {},
): Promise<string | null> {
  if (!track?.key || !track.title) return null;
  const videoId = await resolveVideoId(track, options.retryVideo);
  if (!videoId) return null;
  const force = Boolean(options.refresh || options.retryVideo);
  if (force) invalidateStreamUrl(videoId);
  return resolveStreamUrl(videoId, force ? { force: true } : undefined);
}
