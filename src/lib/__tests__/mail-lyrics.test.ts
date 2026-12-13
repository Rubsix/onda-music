import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupMailLyrics, parseSyncedMailLyrics } from "@/lib/mail-lyrics";

describe("mail lyrics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses LRC timestamps, including multiple timestamps on one line", () => {
    expect(parseSyncedMailLyrics("[00:01.25][00:03.5]First line\n[01:02.345]Second line")).toEqual([
      { startMs: 1_250, words: "First line" },
      { startMs: 3_500, words: "First line" },
      { startMs: 62_345, words: "Second line" },
    ]);
  });

  it("only returns lyrics for an exact track and main-artist match", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            {
              trackName: "Different Song",
              artistName: "Artist",
              plainLyrics: "Wrong lyrics",
            },
            {
              trackName: "Known Song",
              artistName: "Artist",
              plainLyrics: "First line\nSecond line",
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    await expect(lookupMailLyrics("Known Song", "Artist", 200_000)).resolves.toEqual({
      synced: false,
      lines: [
        { startMs: null, words: "First line" },
        { startMs: null, words: "Second line" },
      ],
    });
  });
});
