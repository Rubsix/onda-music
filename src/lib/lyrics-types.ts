export interface LyricsResponse {
  synced: boolean;
  lines: { startMs: number; words: string }[];
  provider?: "Spotify" | "LRCLIB";
  instrumental?: boolean;
}
/** LRC puede contener varios timestamps por línea y un offset global. */
export function parseLrc(lrc: string): LyricsResponse["lines"] {
  const offset = Number(lrc.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0);
  const lines: LyricsResponse["lines"] = [];
  for (const line of lrc.split(/\r?\n/)) {
    const stamps = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const words = line.replace(/\[[^\]]*\]/g, "").trim();
    if (!words) continue;
    for (const stamp of stamps) {
      if (Number(stamp[2]) >= 60) continue;
      const fraction = Number((stamp[3] || "0").padEnd(3, "0"));
      lines.push({ startMs: Math.max(0, (Number(stamp[1]) * 60 + Number(stamp[2])) * 1000 + fraction + offset), words });
    }
  }
  return lines.sort((a, b) => a.startMs - b.startMs);
}
