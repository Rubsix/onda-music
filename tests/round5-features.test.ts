// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { onCellular, isAutoDownload, setAutoDownload } from "@/lib/auto-download";
import { getDataSaver, setDataSaver } from "@/lib/data-saver";
import { applySyncedExtras, getExtrasSync } from "@/lib/extras-sync";
import { recordDuelVote, readDuelStats } from "@/lib/blind-duel";
import { EMPTY_MUSIC_SYNC_STATE, parseExtras, parseMusicSyncState } from "@/lib/music-sync-contract";
import { isUntrackedPlaybackContext } from "@/lib/playback-context";
import { isPrivateSession, PRIVATE_SESSION_MS, setPrivateSession } from "@/lib/private-session";
import { countdownLabel, isPresaved, processDuePresaves, readPresaves, togglePresave, upcomingReleases } from "@/lib/release-countdown";
import { suggestedCapsule, timeCapsules } from "@/lib/time-capsule";
import { parseSpotifyCredits } from "@/lib/track-credits";
import { radarTracks, recentReleases, weekKey, weeklyDiscoveryTracks, type RadarAlbum } from "@/lib/weekly-playlists";
import type { ListeningArchiveMonth } from "@/lib/listening-archive";
import type { Track } from "@/lib/types";

const t = (key: string, artist = `Artist ${key}`): Track => ({
  key, spotifyId: key, uri: `spotify:track:${key}`, title: `Song ${key}`, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 1, explicit: false,
});
const DAY = 86_400_000;

beforeEach(() => localStorage.clear());

describe("Sesión privada", () => {
  it("nada cuenta mientras está activa y se apaga sola a las 6 horas", () => {
    const now = Date.now();
    expect(isUntrackedPlaybackContext("playlist:abc")).toBe(false);
    setPrivateSession(true, now);
    expect(isPrivateSession(now + 1000)).toBe(true);
    expect(isUntrackedPlaybackContext("playlist:abc")).toBe(true);
    expect(isUntrackedPlaybackContext(null)).toBe(true);
    expect(isPrivateSession(now + PRIVATE_SESSION_MS + 1)).toBe(false);
    setPrivateSession(false);
    expect(isUntrackedPlaybackContext("playlist:abc")).toBe(false);
  });
});

describe("Radar de novedades y Descubrimiento semanal", () => {
  it("la semana cambia el lunes", () => {
    expect(weekKey(new Date(2026, 11, 13))).toBe("2026-12-07"); // domingo
    expect(weekKey(new Date(2026, 11, 14))).toBe("2026-12-14"); // lunes
  });

  it("toma lanzamientos de 14 días (o 28 si hay pocos) y alterna canciones entre lanzamientos", () => {
    const now = Date.parse("2026-12-13T12:00:00");
    const album = (id: string, daysAgo: number, type = "single", tracks = 2): RadarAlbum => ({
      id, name: `Album ${id}`, album_type: type,
      release_date: new Date(now - daysAgo * DAY).toISOString().slice(0, 10),
      tracks: { items: Array.from({ length: tracks }, (_, i) => ({ id: `${id}${i}`, uri: `spotify:track:${id}${i}`, name: `${id} song ${i}`, artists: [{ id: null, name: `Art ${id}` }], duration_ms: 1 })) },
    });
    const recent = recentReleases([album("a", 3), album("b", 20), album("c", 40), { id: "y", name: "solo año", release_date: "2026" }], now, 2);
    expect(recent.map((x) => x.id)).toEqual(["a", "b"]);
    const tracks = radarTracks([album("a", 1, "album", 5), album("b", 2)]);
    expect(tracks.map((x) => x.key)).toEqual(["a0", "b0", "a1", "b1", "a2"]);
    expect(tracks[0].recommendBadge).toBe("Novedad");
  });

  it("el semanal no repite lo de Descubrimientos diarios", () => {
    const out = weeklyDiscoveryTracks([t("1"), t("2"), t("2"), t("3")], [t("1")]);
    expect(out.map((x) => x.key)).toEqual(["2", "3"]);
  });

  it("se guardan como playlists de ONDA de solo lectura", () => {
    const store = readFileSync("src/hooks/useLocalPlaylists.ts", "utf8");
    expect(store).toContain('export type ManagedPlaylistKind = "daily-discoveries" | "release-radar" | "weekly-discovery";');
    expect(readFileSync("src/components/views/PlaylistView.tsx", "utf8")).toContain("const isManagedDaily = Boolean(localData?.managed);");
  });
});

describe("Cápsula del tiempo", () => {
  it("propone la de hace un año y lista solo meses pasados con suficientes canciones", () => {
    const month = (m: string, n: number): ListeningArchiveMonth => ({ month: m, plays: n * 2, tracks: Array.from({ length: n }, (_, i) => ({ track: t(`${m}-${i}`), plays: 2 })) } as unknown as ListeningArchiveMonth);
    const now = new Date(2026, 11, 13);
    const caps = timeCapsules([month("2026-12", 40), month("2025-12", 40), month("2026-06", 3), month("2026-09", 12)], now);
    expect(caps.map((c) => c.month)).toEqual(["2025-12", "2026-09"]);
    expect(caps[0].label).toMatch(/^Hace 1 año · diciembre/);
    expect(caps[0].tracks).toHaveLength(30);
    expect(suggestedCapsule(caps, now)?.month).toBe("2025-12");
  });
});

describe("Cuenta regresiva de lanzamientos", () => {
  it("detecta lanzamientos futuros y los guarda el día del estreno", async () => {
    const now = Date.parse("2026-12-13T12:00:00");
    const artist = { id: "ar", name: "Artista", uri: "", images: [] };
    const ups = upcomingReleases([
      { artist, album: { id: "fut", name: "Futuro", release_date: "2026-12-20" } },
      { artist, album: { id: "old", name: "Viejo", release_date: "2026-12-01" } },
      { artist, album: { id: "year", name: "Año", release_date: "2027" } },
    ], now);
    expect(ups.map((u) => u.album.id)).toEqual(["fut"]);
    expect(countdownLabel(ups[0].releaseAt, now)).toBe("6 d 12 h");
    togglePresave({ albumId: "fut", uri: "spotify:album:fut", name: "Futuro", artist: "Artista", image: null, releaseDate: "2026-12-20" });
    expect(isPresaved("fut")).toBe(true);
    const saved: string[] = [];
    expect(await processDuePresaves(async (uri) => { saved.push(uri); }, now)).toEqual([]);
    const done = await processDuePresaves(async (uri) => { saved.push(uri); }, Date.parse("2026-12-20T08:00:00"));
    expect(done.map((d) => d.albumId)).toEqual(["fut"]);
    expect(saved).toEqual(["spotify:album:fut"]);
    expect(readPresaves()).toEqual([]);
  });

  it("si guardar falla queda pendiente para reintentar", async () => {
    togglePresave({ albumId: "x", uri: "spotify:album:x", name: "X", artist: "A", image: null, releaseDate: "2020-01-01" });
    expect(await processDuePresaves(async () => { throw new Error("offline"); })).toEqual([]);
    expect(readPresaves()).toHaveLength(1);
  });
});

describe("Créditos", () => {
  it("normaliza la respuesta de Spotify y traduce los roles", () => {
    const credits = parseSpotifyCredits({
      roleCredits: [
        { roleTitle: "Performers", artists: [{ name: "Bad Bunny", uri: "spotify:artist:abc", subroles: ["Main Artist"] }] },
        { roleTitle: "Writers", artists: [{ name: "Benito Martínez", subroles: ["Composer", "Lyricist"] }, { name: "" }] },
        { roleTitle: "Producers", artists: [] },
      ],
      sourceNames: ["Rimas Entertainment", ""],
    });
    expect(credits.groups.map((g) => g.title)).toEqual(["Intérpretes", "Composición"]);
    expect(credits.groups[0].people[0]).toEqual({ name: "Bad Bunny", roles: ["Main Artist"], artistId: "abc" });
    expect(credits.sources).toEqual(["Rimas Entertainment"]);
    expect(parseSpotifyCredits(null)).toEqual({ groups: [], sources: [] });
  });
});

describe("Ahorro de datos y descarga automática", () => {
  it("guarda el modo de ahorro y lo manda al motor nativo", () => {
    expect(getDataSaver()).toBe("off");
    setDataSaver("cellular");
    expect(getDataSaver()).toBe("cellular");
    expect(readFileSync("src/hooks/native-player.tsx", "utf8")).toContain("Onda.setDataSaver({ mode: dataSaver })");
    expect(readFileSync("android/app/src/main/java/app/onda/music/SongResolver.java", "utf8")).toContain("if (DataSaver.active())");
  });

  it("marca playlists para descarga automática y espera al Wi-Fi", () => {
    setAutoDownload("p1", true);
    expect(isAutoDownload("p1")).toBe(true);
    setAutoDownload("p1", false);
    expect(isAutoDownload("p1")).toBe(false);
    expect(onCellular({ type: "cellular" })).toBe(true);
    expect(onCellular({ type: "wifi" })).toBe(false);
    expect(onCellular(undefined)).toBe(false);
  });
});

describe("Nube: extras", () => {
  it("valida con tolerancia y no rechaza el estado entero por un extra raro", () => {
    expect(parseExtras({ updatedAt: 5, value: { duel: { duels: 2, wins: { a: { track: t("a"), wins: 2 }, b: { wins: 1 } } }, enhanced: ["p", 3], djRecent: "x", presaves: [{ albumId: "z" }] } }))
      .toEqual({ updatedAt: 5, value: { duel: { duels: 2, tournaments: 0, wins: { a: { track: t("a"), wins: 2 } } }, enhanced: ["p"], djRecent: [], presaves: [] } });
    const state = parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, extras: "basura" });
    expect(state?.extras.updatedAt).toBe(0);
  });

  it("un dispositivo vacío no le gana a la nube y la copia más reciente se aplica", () => {
    expect(getExtrasSync().updatedAt).toBe(0);
    expect(applySyncedExtras({ updatedAt: 100, value: { duel: { duels: 3, tournaments: 1, wins: { a: { track: t("a"), wins: 3 } } }, enhanced: ["p1"], djRecent: ["x|y"], presaves: [] } })).toBe(true);
    expect(readDuelStats().duels).toBe(3);
    recordDuelVote(t("b"));
    expect(getExtrasSync(500).updatedAt).toBe(500);
  });
});
