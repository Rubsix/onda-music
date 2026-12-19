import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("playlist modes wait for the complete paginated source", () => {
  it("keeps the active player queue visible but disables source modes while Spotify is loading", () => {
    const view = read("src/components/views/PlaylistView.tsx");
    expect(view).toContain('isCtx && player.shuffleMode !== "off" && player.queue.length > 0;');
    expect(view).toContain("const base = showingQueue ? player.queue : tracks;");
    expect(view).toContain("loading={!isLocal && !itemsDone}");

    const controls = read("src/components/ui.tsx");
    expect(controls).toContain("registerModeSource(contextId, tracks, !loading)");
    expect(controls).toContain("if (loading) return;");
    expect(controls).toContain("disabled={loading}");
    expect(controls).toContain("Cargando todas las canciones antes de aplicar el modo…");
  });

  it("also protects paginated likes without removing its bulk-download control", () => {
    const view = read("src/components/views/LikedView.tsx");
    expect(view).toContain('loading={!likedDone}');
    expect(view).toContain("<DownloadButton tracks={allTracks} disabled={!likedDone} compact />");
  });
});
