import { describe, expect, it } from "vitest";
import { dedupeYouTubeTracks, isYouTubeOnlyTrack } from "@/lib/youtube-search";
import type { Track } from "@/lib/types";

function track(key: string, title: string, artist: string, videoId?: string): Track {
  return {
    key,
    spotifyId: videoId ? null : key,
    uri: videoId ? null : `spotify:track:${key}`,
    title,
    artists: [{ id: null, name: artist }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
    ...(videoId ? { videoId, source: "youtube" as const } : {}),
  };
}

describe("dedupeYouTubeTracks", () => {
  it("deduplica el mismo tema entre canales y formatos de YouTube", () => {
    const youtube = [
      track("yt-vevo", "Morat - Cuesta Abajo (Video Oficial)", "Morat VEVO", "video-cuesta"),
      track("yt-topic", "Cuesta abajo", "Morat Topic", "topic-cuesta"),
    ];

    expect(dedupeYouTubeTracks(youtube).map((item) => item.videoId)).toEqual(["video-cuesta"]);
  });

  it("no elimina una canción homónima de otro artista", () => {
    const youtube = track("yt", "Cuesta abajo", "Otro artista", "video-otro");
    expect(dedupeYouTubeTracks([youtube])).toEqual([youtube]);
  });

  it("omite videos sin identificador y duplicados dentro de los resultados de YouTube", () => {
    const youtube = [
      track("yt-first", "Una canción", "Artista", "same-video"),
      track("yt-second", "Artista - Una canción (Lyrics)", "Artista Topic", "another-video"),
      track("yt-no-id", "Otra canción", "Artista"),
    ];

    expect(dedupeYouTubeTracks(youtube).map((item) => item.videoId)).toEqual(["same-video"]);
  });
});

describe("isYouTubeOnlyTrack", () => {
  it("identifica pistas YouTube sin URI y no confunde pistas Spotify con video en caché", () => {
    expect(isYouTubeOnlyTrack(track("yt", "Cuesta abajo", "Morat", "video-id"))).toBe(true);
    expect(isYouTubeOnlyTrack({ ...track("sp", "Morat", "Morat"), videoId: "cached-video" })).toBe(false);
    expect(isYouTubeOnlyTrack({ ...track("old-yt", "Cuesta abajo", "Morat", "video-id"), source: undefined })).toBe(true);
  });
});
