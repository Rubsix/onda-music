import { describe, expect, it } from "vitest";
import { getMailPlaybackWindow, MAIL_PREVIEW_LIMIT_SECONDS } from "@/lib/mail-playback";

describe("mail playback preview window", () => {
  it("caps the direct-audio fallback at 30 seconds when no excerpt was selected", () => {
    expect(getMailPlaybackWindow(214, null, false)).toEqual({ start: 0, end: 30 });
    expect(getMailPlaybackWindow(0, null, false)).toEqual({ start: 0, end: MAIL_PREVIEW_LIMIT_SECONDS });
  });

  it("shortens the preview when the recording itself is shorter than 30 seconds", () => {
    expect(getMailPlaybackWindow(18.4, null, false)).toEqual({ start: 0, end: 18.4 });
  });

  it("keeps the sender-selected excerpt for direct playback", () => {
    expect(getMailPlaybackWindow(214, { startMs: 35_000, endMs: 70_000 }, false)).toEqual({
      start: 35,
      end: 70,
    });
  });

  it("uses a 30-second Audius sample even if the sender selected an excerpt", () => {
    expect(getMailPlaybackWindow(214, { startMs: 35_000, endMs: 70_000 }, true)).toEqual({
      start: 0,
      end: 30,
    });
  });
});
