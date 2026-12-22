import { describe, expect, it } from "vitest";
import {
  MAX_HOURS,
  estimateTracksForHours,
  extractHoursRequest,
  parseDjRequest,
  resolveDjSongRouteIntent,
} from "@/lib/dj-nlu";

describe("DJ playlist requests", () => {
  it("maps sound-route buttons to distinct intents instead of reparsing their copy as a song", () => {
    expect(resolveDjSongRouteIntent("unexpected")).toEqual({ kind: "discover", quantity: 24 });
    expect(resolveDjSongRouteIntent("influence")).toEqual({ kind: "similar", songQuery: null, quantity: 24 });
    expect(resolveDjSongRouteIntent("unknown")).toBeNull();
  });

  it("detects a personalized top playlist, quantity and recurrence in one request", () => {
    expect(
      parseDjRequest("Créame una playlist con las 100 canciones que más he escuchado y actualízala cada 10 días"),
    ).toEqual({
      kind: "playlist_create",
      source: "top_tracks",
      name: null,
      quantity: 100,
      refreshDays: 10,
    });
  });

  it.each([
    "Hazme una playlist de mis canciones más escuchadas",
    "Arma una lista de reproducción con mis 50 temas más oídos",
    "Quiero una playlist con las 100 más escuchadas",
  ])("recognizes natural variants for a top playlist: %s", (prompt) => {
    const intent = parseDjRequest(prompt);
    expect(intent.kind).toBe("playlist_create");
    if (intent.kind === "playlist_create") {
      expect(intent.source).toBe("top_tracks");
      expect(intent.quantity).toBeGreaterThan(0);
    }
  });

  it("uses DJ's natural-language selection as playlist content, without starting playback", () => {
    expect(parseDjRequest("Créame una playlist de rock para entrenar cada 10 días y actualízala")).toEqual({
      kind: "playlist_create",
      source: "dj_request",
      prompt: "rock para entrenar",
      name: null,
      quantity: 24,
      refreshDays: 10,
    });
  });

  it("keeps a dynamic new-release query as the recurring playlist prompt", () => {
    expect(parseDjRequest("Créame una playlist de lo nuevo de Feid cada 10 días y actualízala")).toEqual({
      kind: "playlist_create",
      source: "dj_request",
      prompt: "lo nuevo de Feid",
      name: null,
      quantity: 24,
      refreshDays: 10,
    });
  });

  it("recognizes alternate top-playlist wording and a two-week renewal", () => {
    expect(
      parseDjRequest("Quiero crear una playlist con los temas que más escucho y que se renueve cada dos semanas"),
    ).toEqual({
      kind: "playlist_create",
      source: "top_tracks",
      name: null,
      quantity: 100,
      refreshDays: 14,
    });
  });

  it("cleans list-and-song wording from a general genre request", () => {
    expect(parseDjRequest("Hazme una lista de canciones de rock cada semana")).toMatchObject({
      kind: "playlist_create",
      source: "dj_request",
      prompt: "rock",
      refreshDays: 7,
    });
  });

  it("sets a recurrence on the current top playlist using a follow-up request", () => {
    expect(parseDjRequest("Quiero que esta playlist la actualices cada 10 días")).toEqual({
      kind: "playlist_schedule",
      intervalDays: 10,
      playlistName: null,
    });
  });

  it("understands weekly intervals and an explicitly named playlist", () => {
    expect(parseDjRequest("Renueva la playlist «Mis favoritas» cada dos semanas")).toEqual({
      kind: "playlist_schedule",
      intervalDays: 14,
      playlistName: "Mis favoritas",
    });
  });

  it("keeps the existing save-current-session command separate", () => {
    expect(parseDjRequest("Guarda esta sesión como Noche")).toEqual({
      kind: "playlist_save",
      name: "Noche",
    });
  });

  it.each([
    ["all for morat", "morat"],
    ["play all songs by Morat", "morat"],
    ["pon toda la discografía de Morat", "morat"],
    ["dame todas las canciones de Feid", "feid"],
  ])("recognizes a complete artist-catalog request: %s", (prompt, artist) => {
    expect(parseDjRequest(prompt)).toEqual({ kind: "artist_all", artist });
  });
});

describe("DJ duration sessions", () => {
  it.each([
    ["pon 30 horas de bad bunny", 30, ["bad bunny"]],
    ["pon 30 horas de bad bunny, feid y karol g", 30, ["bad bunny", "feid", "karol g"]],
    ["Ponme 100 horas de i, k, l artistas", 100, []],
    ["arma 48 horas de queen", 48, ["queen"]],
    ["pon 48 h de rock", 48, []],
    ["pon 2,5 horas de morat", 2.5, ["morat"]],
    ["pon hora y media de morat", 1.5, ["morat"]],
    ["pon una hora y media de feid", 1.5, ["feid"]],
    ["pon 2 horas y 20 minutos de feid", 2.33, ["feid"]],
    ["pon 24 horas de artistas como the weeknd", 24, ["the weeknd"]],
  ])("recognizes a duration request: %s", (prompt, hours, artists) => {
    const intent = parseDjRequest(prompt);
    expect(intent.kind).toBe("hours");
    if (intent.kind !== "hours") return;
    expect(intent.hours).toBe(hours);
    expect(intent.artists).toEqual(artists);
  });

  it("understands durations well beyond a full day", () => {
    const intent = parseDjRequest("pon 36 horas de la discografía de feid");
    expect(intent).toMatchObject({ kind: "hours", hours: 36, artists: ["feid"] });
  });

  it("clamps absurd durations to a full week and estimates the track count", () => {
    const intent = parseDjRequest("pon 500 horas de feid");
    expect(intent.kind).toBe("hours");
    if (intent.kind !== "hours") return;
    expect(intent.hours).toBe(MAX_HOURS);
    expect(intent.quantity).toBe(estimateTracksForHours(MAX_HOURS));
    expect(intent.quantity).toBeGreaterThan(2400);
  });

  it("keeps genres, moods and day moments inside the long session", () => {
    expect(parseDjRequest("quiero 72 horas de música triste")).toMatchObject({
      kind: "hours",
      hours: 72,
      moods: ["sad"],
    });
    expect(parseDjRequest("pon 8 horas de música para dormir")).toMatchObject({
      kind: "hours",
      hours: 8,
      contexts: ["sleep"],
    });
    expect(parseDjRequest("pon 6 horas con bad bunny y feid")).toMatchObject({
      kind: "hours",
      hours: 6,
      artists: ["bad bunny", "feid"],
    });
  });

  it("marks playlist wording so the long list can be saved, not only played", () => {
    expect(parseDjRequest("crea una lista de reproducción de 30 horas de bad bunny y feid")).toMatchObject({
      kind: "hours",
      hours: 30,
      artists: ["bad bunny", "feid"],
      playlist: true,
    });
    expect(parseDjRequest("crea una lista de reproducción de 72 horas de rock")).toMatchObject({
      kind: "hours",
      hours: 72,
      genres: ["rock"],
      subject: "rock",
      playlist: true,
    });
    const played = parseDjRequest("pon 30 horas de bad bunny y feid");
    expect(played).toMatchObject({ kind: "hours", playlist: false, subject: "bad bunny y feid" });
  });

  it("does not read durations where a number means songs or a playlist name", () => {
    expect(parseDjRequest("dame 30 canciones de rock")).toMatchObject({ kind: "genre", quantity: 30 });
    expect(parseDjRequest("guarda esta sesión como Mis 30 horas")).toEqual({
      kind: "playlist_save",
      name: "Mis 30 horas",
    });
    expect(parseDjRequest("canciones para un día triste")).toMatchObject({ kind: "mood", mood: "sad" });
    expect(parseDjRequest("música para la hora de dormir")).toMatchObject({ kind: "context", context: "sleep" });
  });

  it("extracts the duration expression without eating the artist", () => {
    expect(extractHoursRequest("pon 12 horas de bad bunny y feid")).toMatchObject({ hours: 12, tail: " de bad bunny y feid" });
    expect(extractHoursRequest("ponme 3 temas de rock")).toBeNull();
    expect(extractHoursRequest("música para un día triste")).toBeNull();
  });
});

describe("DJ: peticiones con artista que antes se malinterpretaban", () => {
  it("quita de los nombres los conectores de la duración y las coletillas", () => {
    expect(parseDjRequest("quiero escuchar solo Feid durante 2 horas")).toMatchObject({ kind: "hours", artists: ["feid"] });
    expect(parseDjRequest("pon música de Peso Pluma por 2 horas")).toMatchObject({ kind: "hours", artists: ["peso pluma"] });
    expect(parseDjRequest("3 horas de Bad Bunny sin repetir")).toMatchObject({ kind: "hours", artists: ["bad bunny"] });
    expect(parseDjRequest("ponme Feid por favor")).toMatchObject({ kind: "artist", artists: ["feid"] });
  });

  it("mantiene el artista cuando viene con un momento o un ánimo", () => {
    expect(parseDjRequest("Bad Bunny para el gym")).toMatchObject({ kind: "hybrid", artists: ["bad bunny"], moods: ["energy"] });
    expect(parseDjRequest("algo como Bad Bunny pero más tranquilo")).toMatchObject({ kind: "hybrid", artists: ["bad bunny"], moods: ["focus"] });
    expect(parseDjRequest("Rosalía para la noche")).toMatchObject({ kind: "hybrid", moods: ["night"] });
  });

  it("no inventa artistas en peticiones sin nombre", () => {
    expect(parseDjRequest("música para estudiar")).toMatchObject({ kind: "context", context: "study" });
    expect(parseDjRequest("algo tranquilo para dormir")).toMatchObject({ kind: "context", context: "sleep" });
    // Un género con actividad mantiene el género (antes solo quedaba la actividad).
    expect(parseDjRequest("reggaeton para el gym")).toMatchObject({ kind: "hybrid", artists: [], genres: ["reggaeton"], moods: ["energy"] });
  });
});

describe("DJ: lo que no quieres, ajustes, historial y más", () => {
  it("entiende lo que NO quieres (antes ponía justo eso)", () => {
    expect(parseDjRequest("sin reggaeton")).toEqual({ kind: "exclude", artists: [], genres: ["reggaeton"] });
    expect(parseDjRequest("algo que no sea reggaeton")).toMatchObject({ kind: "exclude", genres: ["reggaeton"] });
    expect(parseDjRequest("quita las canciones de bad bunny")).toMatchObject({ kind: "exclude", artists: ["bad bunny"] });
    expect(parseDjRequest("no me pongas a maluma")).toMatchObject({ kind: "exclude", artists: ["maluma"] });
    expect(parseDjRequest("ya no quiero a feid")).toMatchObject({ kind: "exclude", artists: ["feid"] });
    // Órdenes que se parecen pero no son exclusiones.
    expect(parseDjRequest("quita el aleatorio")).toMatchObject({ kind: "control", action: "shuffle_off" });
    expect(parseDjRequest("no quiero escuchar nada")).toMatchObject({ kind: "control", action: "pause" });
    expect(parseDjRequest("sin letra")).toMatchObject({ kind: "genre", genres: ["instrumental"] });
  });

  it("ajusta lo que suena: más movido, más tranquilo, más viejo", () => {
    expect(parseDjRequest("otra más movida")).toEqual({ kind: "refine", refinement: "upbeat" });
    expect(parseDjRequest("algo más tranquilo")).toEqual({ kind: "refine", refinement: "calmer" });
    expect(parseDjRequest("menos movido")).toEqual({ kind: "refine", refinement: "calmer" });
    expect(parseDjRequest("algo más viejito")).toEqual({ kind: "refine", refinement: "older" });
    expect(parseDjRequest("algo más")).toMatchObject({ kind: "similar", songQuery: null });
  });

  it("preguntas con signos, historial, soundtracks, cristiana y temazos", () => {
    expect(parseDjRequest("¿qué está sonando?")).toEqual({ kind: "info", about: "current" });
    expect(parseDjRequest("¿quién canta esto?")).toEqual({ kind: "info", about: "current" });
    expect(parseDjRequest("ponme lo que escuchaba ayer")).toEqual({ kind: "history", range: "yesterday" });
    expect(parseDjRequest("lo que escuché esta semana")).toEqual({ kind: "history", range: "week" });
    expect(parseDjRequest("ponme algo de la película encanto")).toMatchObject({ kind: "soundtrack", title: "encanto" });
    expect(parseDjRequest("musica cristiana")).toMatchObject({ kind: "genre", genres: ["gospel"] });
    expect(parseDjRequest("temazos")).toMatchObject({ kind: "charts" });
    expect(parseDjRequest("las mejores de soda stereo")).toMatchObject({ kind: "artist_top", artists: ["soda stereo"] });
  });

  it("mantiene el género con idioma o actividad", () => {
    expect(parseDjRequest("pon algo de rock en español")).toMatchObject({ kind: "genre", genres: ["rock"], lang: "es" });
    expect(parseDjRequest("cumbia para cocinar")).toMatchObject({ kind: "hybrid", genres: ["cumbia"], moods: ["happy"] });
  });
});

describe("DJ: formas largas de pedir", () => {
  it("«ayúdame a crear una cola de canciones de X» es pedir al artista, también si no lo conoce", () => {
    expect(parseDjRequest("Ayúdame a crear una cola de canciones de martin garrix")).toMatchObject({ kind: "artist", artists: ["martin garrix"] });
    expect(parseDjRequest("pon canciones de david guetta")).toMatchObject({ kind: "artist", artists: ["david guetta"] });
    expect(parseDjRequest("hazme una cola de canciones de calvin harris")).toMatchObject({ kind: "artist", artists: ["calvin harris"] });
  });
  it("la duración al final también cuenta: «… de 2 horas», «… por 2 horas»", () => {
    for (const prompt of [
      "ayúdame a crear una cola de canciones de martin garrix de 2 horas",
      "ayúdame a crear una cola de canciones de martin garrix por 2 horas",
      "necesito canciones de martin garrix para 2 horas",
      "quiero una cola de 2 horas con canciones de martin garrix",
    ]) {
      expect(parseDjRequest(prompt)).toMatchObject({ kind: "hours", hours: 2, artists: ["martin garrix"] });
    }
    expect(parseDjRequest("puedes poner rock")).toMatchObject({ kind: "genre", genres: ["rock"] });
  });
});
