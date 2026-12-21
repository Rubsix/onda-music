import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseDjRequest } from "@/lib/dj-nlu";

const ask = (prompt: string) => parseDjRequest(prompt) as Record<string, unknown>;

describe("DJ Livi entiende lo que se le pide", () => {
  it("una playlist con nombre sin comillas busca las canciones pedidas, no guarda la cola", () => {
    expect(ask("crea una playlist llamada Viaje con canciones de carretera")).toMatchObject({
      kind: "playlist_create", name: "Viaje", prompt: "carretera",
    });
    expect(ask("hazme una playlist de rock llamada Domingo")).toMatchObject({
      kind: "playlist_create", name: "Domingo", prompt: "rock",
    });
    expect(ask("guarda esta sesión como Favoritas")).toMatchObject({ kind: "playlist_save", name: "Favoritas" });
  });

  it("lo que va después de «pero» manda sobre la radio de la canción que suena", () => {
    expect(ask("ponme canciones como esta pero de los 90")).toMatchObject({ kind: "decade", decades: ["90s"], quantity: 24 });
    expect(ask("ponme algo parecido pero más tranquilo")).toMatchObject({ kind: "mood", mood: "focus" });
    expect(ask("ponme algo parecido")).toMatchObject({ kind: "similar", songQuery: null, quantity: 20 });
    expect(ask("ponme más canciones así")).toMatchObject({ kind: "similar" });
  });

  it("la ocasión no se cuenta como una sola canción", () => {
    expect(ask("música para una fiesta")).toMatchObject({ kind: "mood", mood: "party", quantity: 24 });
    expect(ask("ponme una de bad bunny")).toMatchObject({ quantity: 1 });
    expect(ask("dame un vallenato")).toMatchObject({ quantity: 1 });
  });

  it("«a la cola» con varias canciones es una sesión del artista", () => {
    expect(ask("agrega 10 canciones de feid a la cola")).toMatchObject({ kind: "artist", artists: ["feid"], quantity: 10 });
    expect(ask("agrega despacito a la cola")).toMatchObject({ kind: "queue_add", songQuery: "despacito", quantity: 1 });
  });

  it("reconoce las palabras completas de los estados de ánimo", () => {
    expect(ask("pon algo tranquilo")).toMatchObject({ kind: "mood", mood: "focus" });
    expect(ask("para una cena romántica")).toMatchObject({ kind: "mood", mood: "romantic" });
    expect(ask("música para bellakear")).toMatchObject({ kind: "mood", mood: "party" });
    expect(ask("estoy desanimada")).toMatchObject({ kind: "mood", mood: "sad" });
  });
});

describe("playlists con canciones que solo están en YouTube", () => {
  // Spotify las rechaza: si la playlist nace vinculada a Spotify, no entra ninguna y queda vacía.
  const files = [
    "src/components/DjLivi.tsx",
    "src/components/AiPlaylistSheet.tsx",
    "src/components/views/QueueView.tsx",
    "src/components/views/ListeningHistoryView.tsx",
    "src/components/views/TasteView.tsx",
  ];
  it.each(files)("%s crea la playlist solo en ONDA cuando hace falta", (file) => {
    const code = readFileSync(join(process.cwd(), file), "utf8");
    const creates = code.match(/createPlaylist\(/g)?.length ?? 0;
    const guarded = code.match(/localOnly: (?:true|tracksRequireLocalOnlyPlaylist\()|localOnly \? \{ localOnly: true \}/g)?.length ?? 0;
    expect(creates).toBeGreaterThan(0);
    expect(guarded).toBeGreaterThanOrEqual(creates);
  });
});
