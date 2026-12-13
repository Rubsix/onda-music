export const MAIL_PREVIEW_LIMIT_SECONDS = 30;

export type MailExcerpt = { startMs: number; endMs: number } | null;
export type MailPlaybackWindow = { start: number; end: number };

/**
 * Keep mailbox playback short even when its direct-audio fallback is used.
 * A sender-selected excerpt still takes precedence for direct playback; an
 * Audius preview always starts at zero and is capped at 30 seconds.
 */
export function getMailPlaybackWindow(
  durationSeconds: number,
  excerpt: MailExcerpt,
  audiusPreview: boolean,
): MailPlaybackWindow {
  if (!audiusPreview && excerpt) {
    return { start: excerpt.startMs / 1_000, end: excerpt.endMs / 1_000 };
  }

  const duration = Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : MAIL_PREVIEW_LIMIT_SECONDS;
  return {
    start: 0,
    end: Math.min(duration, MAIL_PREVIEW_LIMIT_SECONDS),
  };
}
