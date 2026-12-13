// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import {
  createTournament, currentMatch, duelLeaders, duelPool, getBlindDuelClipWindow, pickDuelPair,
  readDuelStats, recordDuelVote, tournamentChampion, voteInTournament,
} from "@/lib/blind-duel";
import { cleanDjTracks, dominantArtist, readRecentDjSongs, refineDjPrompt, rememberDjSongs } from "@/lib/dj-session";
import { readListeningControls, setAllowExplicit } from "@/lib/listening-controls";
import type { Track } from "@/lib/types";

const t = (key: string, artist = `Artist ${key}`, extra: Partial<Track> = {}): Track => ({
  key, spotifyId: key, uri: `spotify:track:${key}`, title: `Song ${key}`, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 200_000, explicit: false, ...extra,
});
const seq = (...values: number[]) => { let i = 0; return () => values[i++ % values.length]; };

beforeEach(() => localStorage.clear());

describe("Duelo a ciegas", () => {
  it("el fragmento cae en el cuerpo de la canción, no en la intro ni el final", () => {
    for (let round = 0; round < 30; round++) {
      const { startMs, endMs } = getBlindDuelClipWindow(`k${round}`, round, "A", 200_000);
      expect(startMs).toBeGreaterThanOrEqual(30_000);
      expect(endMs).toBeLessThanOrEqual(150_000);
      expect(endMs - startMs).toBe(12_000);
    }
    expect(getBlindDuelClipWindow("x", 0, "B", 8_000)).toEqual({ startMs: 0, endMs: 8_000 });
  });

  it("empareja artistas distintos y no repite canciones ya enfrentadas", () => {
    const pool = duelPool([t("1", "Mismo"), t("2", "Mismo"), t("3"), t("1", "Mismo")]);
    expect(pool.map((x) => x.key)).toEqual(["1", "2", "3"]);
    const pair = pickDuelPair(pool, new Set(), seq(0, 0, 0.9))!;
    expect(pair.map((x) => x.key).sort()).toEqual(["1", "3"]);
    const next = pickDuelPair([...pool, t("4"), t("5")], new Set(["1", "3"]), seq(0, 0, 0.1))!;
    expect(next.some((x) => x.key === "1" || x.key === "3")).toBe(false);
  });

  it("el torneo de 8 pasa por cuartos, semifinal y final hasta una campeona", () => {
    const pool = Array.from({ length: 10 }, (_, i) => t(String(i)));
    let tournament = createTournament(pool, seq(0.5))!;
    expect(currentMatch(tournament)).toMatchObject({ stage: "Cuartos de final", index: 0, total: 4 });
    for (let i = 0; i < 4; i++) tournament = voteInTournament(tournament, "A");
    expect(currentMatch(tournament)).toMatchObject({ stage: "Semifinal", total: 2 });
    tournament = voteInTournament(voteInTournament(tournament, "B"), "A");
    expect(currentMatch(tournament)).toMatchObject({ stage: "Final" });
    const finalist = currentMatch(tournament)!.b;
    tournament = voteInTournament(tournament, "B");
    expect(tournamentChampion(tournament)?.key).toBe(finalist.key);
    expect(createTournament(pool.slice(0, 5))).toBeNull();
  });

  it("guarda tus votos y arma el ranking", () => {
    recordDuelVote(t("a"));
    recordDuelVote(t("b"));
    recordDuelVote(t("a"), { tournamentWon: true });
    const stats = readDuelStats();
    expect(stats).toMatchObject({ duels: 3, tournaments: 1 });
    expect(duelLeaders(stats).map((x) => [x.track.key, x.wins])).toEqual([["a", 2], ["b", 1]]);
  });
});

describe("DJ Livi", () => {
  it("limpia YouTube con el modo apagado, explícitas bloqueadas y lo de sesiones recientes", () => {
    setAllowExplicit(false);
    const yt: Track = { ...t("y"), spotifyId: null, uri: null, videoId: "y", source: "youtube" };
    const many = Array.from({ length: 14 }, (_, i) => t(`n${i}`));
    const out = cleanDjTracks([t("old"), t("e", "E", { explicit: true }), yt, ...many], {
      youtubeMode: false, controls: readListeningControls(), recent: [],
    });
    expect(out.map((x) => x.key)).toEqual(["old", ...many.map((x) => x.key)]);
    rememberDjSongs([t("old")]);
    const fresh = cleanDjTracks([t("old"), ...many], { youtubeMode: false, controls: readListeningControls(), recent: readRecentDjSongs() });
    expect(fresh.map((x) => x.key)).not.toContain("old");
  });

  it("si casi todo es repetido, completa con lo ya oído en vez de quedarse vacío", () => {
    const tracks = [t("a"), t("b"), t("c")];
    rememberDjSongs(tracks.slice(0, 2));
    const out = cleanDjTracks(tracks, { youtubeMode: false, controls: readListeningControls(), recent: readRecentDjSongs() });
    expect(out.map((x) => x.key)).toEqual(["c", "a", "b"]);
  });

  it("los ajustes rehacen la petición sin acumularse", () => {
    const once = refineDjPrompt("reguetón para entrenar", "calmer");
    expect(once).toBe("reguetón para entrenar (ajuste: pero más tranquilo y suave)");
    expect(refineDjPrompt(once, "artist", "Karol G")).toBe("reguetón para entrenar (ajuste: con más canciones de Karol G y artistas parecidos)");
    expect(dominantArtist([t("1", "X"), t("2", "Y"), t("3", "X")])).toBe("X");
    expect(dominantArtist([t("1"), t("2")])).toBeNull();
  });

  it("la vista previa ofrece los ajustes y las selecciones pasan por la limpieza", () => {
    const source = readFileSync("src/components/DjLivi.tsx", "utf8");
    expect(source).toContain('aria-label="Ajustar la selección"');
    expect(source).toContain("data.tracks = cleanDjSelection(data.tracks, personalTop);");
    expect(source.match(/rememberDjSongs\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("Buscador de la playlist", () => {
  it("es grande, con contraste y fila propia", () => {
    const view = readFileSync("src/components/views/PlaylistView.tsx", "utf8");
    expect(view).toContain('placeholder="Buscar en esta playlist"');
    expect(view).toContain("h-12 min-w-0 flex-1");
    expect(view).toContain("bg-black/45");
    expect(view).toContain("text-base font-medium text-white");
  });
});
