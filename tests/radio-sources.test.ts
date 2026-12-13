import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mergeRadioSources, songIdentity } from "@/lib/radio-sources";
import type { Track } from "@/lib/types";

const sp = (id: string, title: string, artist: string): Track => ({
  key: id, spotifyId: id, uri: `spotify:track:${id}`, title, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 1, explicit: false,
});
const yt = (id: string, title: string, artist: string): Track => ({
  key: `yt:${id}`, spotifyId: null, uri: null, videoId: id, source: "youtube", title, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 1, explicit: false,
});

describe("fuentes de recomendaciones", () => {
  const spotify = [sp("a", "Tengo Ganas", "Bad Bunny"), sp("b", "Otra", "X"), sp("c", "Tercera", "Y")];
  const youtube = [yt("v1", "Tengo Ganas (Video Oficial)", "Bad Bunny - Topic"), yt("v2", "Solo en YouTube", "Z"), yt("v3", "Remix raro", "W")];

  it("con el Modo YouTube apagado solo recomienda Spotify", () => {
    const out = mergeRadioSources(spotify, youtube, false);
    expect(out.map((t) => t.key)).toEqual(["a", "b", "c"]);
    expect(out.every((t) => t.source !== "youtube")).toBe(true);
    // Aunque algo de YouTube se cuele en la lista de Spotify, se descarta.
    expect(mergeRadioSources([...spotify, yt("v9", "Cuela", "Q")], [], false)).toHaveLength(3);
  });

  it("con el modo encendido intercala ambos sin repetir la misma canción", () => {
    const out = mergeRadioSources(spotify, youtube, true);
    expect(out.map((t) => t.key)).toEqual(["a", "b", "yt:v2", "c", "yt:v3"]);
    expect(songIdentity(youtube[0])).toBe(songIdentity(spotify[0]));
  });

  it("los reproductores y el servicio nativo respetan el modo", () => {
    for (const file of ["src/hooks/player.tsx", "src/hooks/native-player.tsx"]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("mergeRadioSources(spotifyTracks, youtubeTracks, youtubeMode)");
      expect(source).toMatch(/if \(!youtubeMode\) return \[\];/);
    }
    const service = readFileSync("android/app/src/main/java/app/onda/music/OndaPlaybackService.java", "utf8");
    expect(service).toContain("RadioSources.merge(");
    expect(service).toContain("if (youtubeMode) {");
    expect(readFileSync("src/hooks/native-player.tsx", "utf8")).toContain("Onda.setYouTubeMode({ enabled: youtubeMode })");
  });
});
