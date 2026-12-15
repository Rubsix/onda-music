import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import {
  buildWrappedStats,
  latestWrappedMonth,
  markWrappedSeen,
  monthLabelOf,
  previousMonthOf,
  shouldAutoShowWrapped,
} from "@/lib/wrapped";
import type { Track } from "@/lib/types";

const track = (id: string, title: string, artist: string, durationMs = 180_000): Track => ({
  key: id,
  spotifyId: id,
  uri: `spotify:track:${id}`,
  title,
  artists: [{ id: artist.toLowerCase(), name: artist }],
  album: { id: "album", name: "Álbum" },
  image: `https://example.com/${id}.jpg`,
  durationMs,
  explicit: false,
});

const archive: ListeningArchiveSnapshot = {
  days: [
    { date: "2026-11-03", plays: 4 },
    { date: "2026-11-21", plays: 11 },
    { date: "2026-10-02", plays: 9 },
  ],
  months: [
    {
      month: "2026-11",
      plays: 42,
      tracks: [
        { track: track("a", "Me Mata", "Morat", 200_000), plays: 18 },
        { track: track("b", "Cuesta abajo", "Morat", 210_000), plays: 12 },
        { track: track("c", "Dope", "BTS", 0), plays: 7 },
        { track: track("d", "here to stay", "Shiro SAGISU", 240_000), plays: 5 },
      ],
      sourcePlays: { spotify: 30, youtube: 12 },
    },
    { month: "2026-10", plays: 9, tracks: [{ track: track("e", "Run BTS", "BTS"), plays: 9 }] },
  ],
};

describe("Wrapped mensual: estadísticas", () => {
  it("arma totales, tops y día récord del mes pedido", () => {
    const stats = buildWrappedStats(archive, "2026-11");
    expect(stats).not.toBeNull();
    expect(stats!.monthLabel).toContain("noviembre");
    expect(stats!.totalPlays).toBe(42);
    expect(stats!.uniqueTracks).toBe(4);
    expect(stats!.uniqueArtists).toBe(3);
    expect(stats!.topTracks[0].track.title).toBe("Me Mata");
    expect(stats!.topArtists[0]).toMatchObject({ name: "Morat", plays: 30 });
    expect(stats!.bestDay).toEqual({ date: "2026-11-21", plays: 11 });
    expect(stats!.sourcePlays).toEqual({ spotify: 30, youtube: 12 });
    // Minutos: duraciones reales + 3.5 min por reproducción cuando falta.
    const expected = Math.round((200 / 60) * 18 + (210 / 60) * 12 + 3.5 * 7 + (240 / 60) * 5);
    expect(stats!.totalMinutes).toBe(expected);
  });

  it("cada artista top conoce su canción más escuchada (banda sonora contextual)", () => {
    const stats = buildWrappedStats(archive, "2026-11");
    // Morat: su canción más repetida es «Me Mata», aunque también suene «Cuesta abajo».
    expect(stats!.topArtists[0].topTrack?.title).toBe("Me Mata");
    expect(stats!.topArtists[1].topTrack?.title).toBe("Dope");
  });

  it("el resumen de historia filtra por fuente y calcula álbumes con el mismo archivo", () => {
    const youtubeTrack = { ...track("d", "Tema YouTube", "Shiro SAGISU"), spotifyId: null, uri: null, source: "youtube" as const, videoId: "video-d" };
    const sourceArchive: ListeningArchiveSnapshot = {
      ...archive,
      months: archive.months.map((item) => item.month !== "2026-11" ? item : ({
        ...item,
        sourcePlays: { spotify: 37, youtube: 5 },
        tracks: item.tracks.map((entry) => entry.track.key === "d" ? { ...entry, track: youtubeTrack, plays: 5 } : entry),
      })),
    };
    const stats = buildWrappedStats(sourceArchive, "2026-11", "spotify");
    expect(stats).toMatchObject({
      totalPlays: 37,
      uniqueTracks: 3,
      activeDays: null,
      bestDay: null,
      sourceFilter: "spotify",
      topAlbums: [{ name: "Álbum", plays: 37 }],
    });
    expect(stats?.queueTracks.map((item) => item.key)).toEqual(["a", "b", "c"]);
  });

  it("la cola de «Escuchar mi TOP 30» trae hasta 30 canciones del mes", () => {
    const stats = buildWrappedStats(archive, "2026-11");
    expect(stats!.queueTracks.map((track) => track.title)).toEqual(["Me Mata", "Cuesta abajo", "Dope", "here to stay"]);
  });

  it("sin datos del mes devuelve null", () => {
    expect(buildWrappedStats(archive, "2026-09")).toBeNull();
  });

  it("previousMonthOf cruza el año", () => {
    expect(previousMonthOf(new Date(2026, 11, 1))).toBe("2026-11");
    expect(previousMonthOf(new Date(2026, 0, 15))).toBe("2025-12");
  });

  it("monthLabelOf habla español", () => {
    expect(monthLabelOf("2026-11")).toContain("noviembre");
  });
});

describe("Wrapped mensual: cuándo se abre", () => {
  beforeEach(() => localStorage.clear());

  it("solo el día 1, con datos del mes anterior y una sola vez", () => {
    const dec1 = new Date(2026, 11, 1);
    expect(shouldAutoShowWrapped(archive, dec1)).toBe("2026-11");
    markWrappedSeen("2026-11");
    expect(shouldAutoShowWrapped(archive, dec1)).toBeNull();
  });

  it("cualquier otro día no se abre solo", () => {
    expect(shouldAutoShowWrapped(archive, new Date(2026, 11, 2))).toBeNull();
    expect(shouldAutoShowWrapped(archive, new Date(2026, 10, 15))).toBeNull();
  });

  it("sin datos del mes anterior no se abre", () => {
    expect(shouldAutoShowWrapped(archive, new Date(2026, 8, 1))).toBeNull();
  });

  it("el acceso manual usa el mes anterior o el más reciente con escuchas", () => {
    expect(latestWrappedMonth(archive, new Date(2026, 11, 5))).toBe("2026-11");
    // Mes anterior vacío → cae al mes más reciente con datos.
    expect(latestWrappedMonth(archive, new Date(2027, 3, 10))).toBe("2026-11");
  });
});

describe("Wrapped mensual: integración visual", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

  it("el shell lo abre solo el día 1 (tras la animación de arranque)", () => {
    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain("shouldAutoShowWrapped(archive)");
    expect(app).toContain("markWrappedSeen(month)");
    expect(app).toContain("{wrapped && <WrappedStory stats={wrapped} onClose={() => setWrapped(null)} />}");
  });

  it("«Tu historial» tiene el acceso permanente", () => {
    const view = read("src/components/views/ListeningHistoryView.tsx");
    expect(view).toContain("latestWrappedMonth(archive)");
    expect(view).toContain("Tu Wrapped de");
  });

  it("muestra el TOP de playlists del mes actual y atribuye los plays de origen desde Home", () => {
    const panel = read("src/components/views/MonthlyWrappedPanel.tsx");
    const home = read("src/components/views/HomeView.tsx");
    expect(panel).toContain("wrapped.topPlaylists.slice(0, 5)");
    expect(panel).toContain("Playlists más escuchadas este mes");
    expect(panel).toContain("Géneros más escuchados");
    expect(panel).toContain("useWrappedGenreRanking(wrapped.topArtists)");
    expect(panel).toContain("wrapped.playlistStatsComplete");
    expect(home).toContain("playSpotifyPlaylist(it.id, it.name, it.image)");
    expect(home).toContain("registerListeningPlaylistContexts([{");
  });

  it("mantiene la narrativa Wrapped y las interacciones específicas de cada categoría", () => {
    const story = read("src/components/WrappedStory.tsx");
    const css = read("src/app/wrapped.css");

    // La navegación de historia sigue siendo vertical; artistas y álbumes tienen
    // carruseles horizontales propios para que sus gestos no cambien de sección.
    expect(story).not.toContain('role="progressbar"');
    expect(story).toContain('aria-label="Siguiente lámina"');
    expect(story).toContain('aria-label="Lámina anterior"');
    expect(story).toContain("deltaY < 0");
    expect(story).toContain("const podiumTracks = stats.topTracks.slice(0, 3)");
    expect(story).toContain('data-testid="wrapped-album-card"');
    expect(story).toContain("data-album-rank={crateRank}");
    expect(story).toContain("data-album-count={rankedAlbums.length}");
    expect(story).toContain("move(deltaX < 0 ? 1 : -1)");
    expect(story).toContain("Desliza para explorar");

    // Artistas: sobre, recuento, collage TOP 5 y tarjetas individuales volteables.
    expect(story).toContain("wrapped-artist-envelope__title");
    expect(story).toContain("N.º 1–5");
    expect(story).toContain("SOBRE DE TARJETAS");
    expect(story).toContain("Escuchaste a <strong>");
    expect(story).toContain("wrapped-artist-collage");
    expect(story).toContain("wrapped-artist-summary-card__list");
    expect(story).toContain('data-testid="wrapped-artist-card"');
    expect(story).toContain("wrapped-artist-profile-card--flipped");
    expect(story).toContain("artistMinutesListened(stats, visibleArtistCard)");
    expect(story).toContain("PORCENTAJE DE TUS ESCUCHAS");

    // Géneros: lista numerada con separadores y reproducción, no pestañas/panel.
    expect(story).toContain("Alternaste entre <strong>");
    expect(story).toContain("wrapped-genre-ranking-list");
    expect(story).toContain("wrapped-genre-ranking-row__rank");
    expect(story).toContain("Tocar para cambiar de canción");
    expect(story).not.toContain("wrapped-genre-tabs");
    expect(story).not.toContain("wrapped-genre-featured");

    expect(story).toContain('aria-label={`Abrir TOP ${slideRankingCount} de ${periodLabel}`}');
    expect(story).toContain('data-wrapped-overlay="true"');
    expect(story).toContain("Desglose mensual");
    expect(css).toContain("@keyframes wrapped-story-enter");
    expect(css).toContain("@keyframes wrapped-aurora-drift");
    expect(css).toContain("@keyframes wrapped-top-playlist-pop");
    expect(css).toContain("@keyframes wrapped-top-playlist-shine");
    expect(css).toContain("@keyframes wrapped-top-playlist-halo");
    expect(story).toContain("function WrappedPlaylistSelector");
    expect(story).toContain("PLAYLIST_FOCUS_SLOT");
    expect(css).toContain(".w26-playlists__cover");
    // Canciones: cuadrícula de portadas que elige cada puesto; álbumes: caja de discos.
    expect(story).toContain("function WrappedSongScan");
    expect(story).toContain("chosenImage={item.track.image}");
    expect(story).toContain("zoom={phase >= 1}");
    expect(story).toContain("GENRE_TONES[");
    expect(story).toContain('active.id === "artist-intro" && deltaX > 0');
    expect(story).toContain('dataset.dragDir');
    expect(story).toContain('className="w26-crate"');
    expect(css).toContain("@keyframes w26-record-out");
    expect(css).toContain(".w26-neon__ring");
    expect(story).toContain("wrappedThumb");
  });

  it("TOP 30 y las acciones del ranking usan el reproductor global", () => {
    const story = read("src/components/WrappedStory.tsx");
    expect(story).toContain('playWrappedTracks(top30Tracks, 0, "top30")');
    expect(story).toContain('onPlay={() => playWrappedTracks([item.track], 0, "ranking")}');
    expect(story).toContain("playerRef.current.play(tracks, safeIndex, contextId)");
    expect(story).toContain("closeStory();");
    expect(story).toContain('contextId = mode === "top30" ? top30ContextId : rankingContextId');
    expect(story).toContain("onClick={openRanking}");
    expect(story).toContain("setRankingTab(slideRankingTab)");
  });

  it("las láminas usan el reproductor global y conservan la reproducción al cerrar Wrapped", () => {
    const story = read("src/components/WrappedStory.tsx");
    expect(story).toContain("song: topArtist.topTrack ?? topN(0)");
    expect(story).toContain("song: item.track");
    expect(story).toContain("aria-label={`Escuchar una canción de ${visibleArtistCard.name}`}");
    expect(story).toContain('data-testid="wrapped-artist-card"');
    expect(story).toContain("aria-roledescription=\"tarjeta de artista; toca para voltear y desliza a la derecha para ir a la siguiente\"");
    expect(story).toContain("Tocar para cambiar de canción");
    expect(story).toContain('const storyContextId = `wrapped:${periodKey}:story`;');
    expect(story).toContain("const storySoundtrackTracks = useMemo(() => {");
    expect(story).toContain("const soundtrackSlideTrack = active.song ?? storySoundtrackTracks[0] ?? null;");
    expect(story).toContain("startWrappedPreview(target)");
    expect(story).toContain("playerRef.current.play([track], 0, storyContextId)");
    expect(story).toContain("getWrappedPreviewRange(track)");
    expect(story).toContain("resolveWrappedHighlightRange(track)");
    expect(story).toContain("preview.pendingRange");
    expect(story).toContain("Coro probable en bucle");
    expect(story).toContain("globalPlayer.seek(preview.startMs)");
    expect(story).toContain("preview.endMs - globalPlayer.getPositionMs()");
    expect(story).toContain("WRAPPED_PREVIEW_FADE_MS");
    expect(story).toContain("setTransientGain");
    expect(story).toContain("playerRef.current.seek(preview.startMs)");
    expect(story).toContain("void playRankedPlaylist(playlist)");
    expect(story).toContain("No detener nada aquí");
    expect(story).toContain("closeRef.current();");
    expect(story).not.toContain("getCachedWrappedAudioUrl");
    expect(story).not.toContain("resolveWrappedAudioUrl");
    expect(story).not.toContain("<audio");
    expect(story).not.toContain("stopSlideAudio");
  });

  it("Android WebView permite la reproducción global del Wrapped", () => {
    const activity = read("android/app/src/main/java/app/onda/music/MainActivity.java");
    expect(activity).toContain("webSettings.setMediaPlaybackRequiresUserGesture(false);");
  });

  it("la música del Wrapped queda fuera del historial y TOP 30 no se amplía con autoplay", () => {
    const context = read("src/lib/playback-context.ts");
    expect(context).toContain('contextId.startsWith("wrapped:")');
    expect(context).toContain('if (contextId?.startsWith("wrapped:")) return "finite-list";');
    const web = read("src/hooks/player.tsx");
    expect(web).toContain("isUntrackedPlaybackContext(S.current.contextId)");
    expect(web).toContain('if (ctx?.startsWith("wrapped:")) return;');
    const native = read("src/hooks/native-player.tsx");
    expect(native).toContain("!isUntrackedPlaybackContext(snapshot.contextId)");
    const androidService = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(androidService).toContain('if (context.startsWith("wrapped:")) return;');
  });

  it("cada lámina se revela por fases con la línea inferior y los controles aparecen al final", () => {
    const story = read("src/components/WrappedStory.tsx");
    const css = read("src/app/wrapped.css");
    expect(story).toContain("data-wrapped-revealed");
    expect(story).toContain("if (direction === \"next\" && !revealDone)");
    expect(story).toContain("active.render(activePhase)");
    expect(css).toContain("@keyframes w26-progress");
    expect(css).toContain('.wrapped-story-footer[data-revealed="false"]');
    expect(css).toContain(".w26-thermal__blob");
  });

  it("toda la letra de las láminas es blanca pura (sin transparencias)", () => {
    const story = read("src/components/WrappedStory.tsx");
    expect(story).not.toContain("text-white/");
    expect(story).not.toContain("text-sub");
  });
});
