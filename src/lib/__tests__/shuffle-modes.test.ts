import { describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";
import {
  hasPlaybackMarkers,
  normTrackSignature,
  organizeByThemes,
  perceivedShuffle,
  rankSmartRecommendationCandidates,
  resolveModeBase,
  stripPlaybackMarkers,
  trueShuffle,
} from "@/lib/shuffle-modes";

function mkTrack(key: string, title: string, artist: string, extra?: Partial<Track>): Track {
  return {
    key,
    spotifyId: key,
    uri: null,
    title,
    artists: [{ id: null, name: artist }],
    album: null,
    image: null,
    durationMs: 200_000,
    explicit: false,
    ...extra,
  };
}

describe("normTrackSignature", () => {
  it("normaliza título (sin remezclas/etiquetas) + primer artista", () => {
    const t = mkTrack("1", "Vida Loca (Remix) [Official]", "Rawayana");
    expect(normTrackSignature(t)).toBe("vida loca|rawayana");
  });

  it("distingue canciones diferentes", () => {
    const a = mkTrack("a", "Lluvia", "Soler");
    const b = mkTrack("b", "Lluvia", "Malparado");
    expect(normTrackSignature(a)).not.toBe(normTrackSignature(b));
  });
});

describe("trueShuffle (aleatorio puro)", () => {
  const base = Array.from({ length: 12 }, (_, i) =>
    mkTrack(`k${i}`, `Canción ${i}`, i % 2 === 0 ? "Artista Par" : "Artista Impar"),
  );

  it("devuelve las mismas pistas (permutación sin duplicados)", () => {
    for (let i = 0; i < 20; i++) {
      const out = trueShuffle(base);
      expect(out).toHaveLength(base.length);
      expect(new Set(out.map((t) => t.key)).size).toBe(base.length);
      expect(out.every((t) => base.some((b) => b.key === t.key))).toBe(true);
    }
  });

  it("no muta la lista original", () => {
    const snapshot = base.map((t) => t.key);
    trueShuffle(base);
    expect(base.map((t) => t.key)).toEqual(snapshot);
  });

  it("keepIndex deja esa pista primera y el resto tras ella", () => {
    for (let i = 0; i < 10; i++) {
      const out = trueShuffle(base, 3);
      expect(out[0].key).toBe("k3");
      expect(out.slice(1).some((t) => t.key === "k3")).toBe(false);
      expect(out).toHaveLength(base.length);
    }
  });

  it("con 0 o 1 pistas devuelve una copia (sin barajar)", () => {
    expect(trueShuffle([])).toEqual([]);
    const one = [mkTrack("solo", "Sola", "X")];
    const out = trueShuffle(one, 0);
    expect(out).toHaveLength(1);
    expect(out).not.toBe(one); // array nuevo
    expect(out[0].key).toBe("solo");
  });

  it("la salida nunca es idéntica a la entrada en las 12/12 (estadísticamente)", () => {
    let sameOrder = 0;
    for (let i = 0; i < 30; i++) {
      const out = trueShuffle(base);
      if (out.every((t, idx) => t.key === base[idx].key)) sameOrder++;
    }
    expect(sameOrder).toBe(0);
  });
});

describe("perceivedShuffle (mezcla de reproducción)", () => {
  it("mantiene todas las canciones y espacia artistas cuando hay alternativas", () => {
    const tracks = [
      ...Array.from({ length: 3 }, (_, index) => mkTrack(`a${index}`, `A ${index}`, "Artista A")),
      ...Array.from({ length: 3 }, (_, index) => mkTrack(`b${index}`, `B ${index}`, "Artista B")),
      ...Array.from({ length: 3 }, (_, index) => mkTrack(`c${index}`, `C ${index}`, "Artista C")),
    ];
    const out = perceivedShuffle(tracks);

    expect(new Set(out.map((track) => track.key)).size).toBe(tracks.length);
    for (let index = 2; index < out.length; index++) {
      const recentArtists = new Set(out.slice(index - 2, index).map((track) => track.artists[0].name));
      expect(recentArtists.has(out[index].artists[0].name)).toBe(false);
    }
  });

  it("conserva la pista elegida al frente y evita repetir la anterior al iniciar un ciclo", () => {
    const tracks = [
      mkTrack("a1", "A1", "Artista A"), mkTrack("a2", "A2", "Artista A"),
      mkTrack("b1", "B1", "Artista B"), mkTrack("c1", "C1", "Artista C"),
    ];
    const kept = perceivedShuffle(tracks, 2);
    const nextCycle = perceivedShuffle(tracks, undefined, tracks[0]);

    expect(kept[0].key).toBe("b1");
    expect(nextCycle[0].artists[0].name).not.toBe("Artista A");
  });
});

describe("rankSmartRecommendationCandidates", () => {
  it("prioriza afinidad fresca, excluye la base y no sugiere una escucha de hoy", () => {
    const now = new Date(2026, 9, 9, 12).getTime();
    const base = mkTrack("base", "Ya está en la lista", "Artista base");
    const favorite = mkTrack("favorite", "Nuevo favorito", "Favorito");
    const neutral = mkTrack("neutral", "Descubrimiento", "Desconocido");
    const heardToday = mkTrack("today", "Acaba de sonar", "Artista reciente");
    const result = rankSmartRecommendationCandidates(
      [
        { track: neutral, relevance: 55 },
        { track: favorite, relevance: 50 },
        { track: heardToday, relevance: 100 },
        { track: base, relevance: 100 },
      ],
      [base],
      [{ id: "today", track: heardToday, playedAt: now - 3 * 60 * 60 * 1000 }],
      [{ name: "Favorito", score: 24 }],
      10,
      now,
    );

    expect(result[0].key).toBe("favorite");
    expect(result.some((track) => track.key === "today")).toBe(false);
    expect(result.some((track) => track.key === "base")).toBe(false);
    expect(result.every((track) => track.isRecommended)).toBe(true);
  });

  it("alterna artistas mientras haya candidatos distintos", () => {
    const a1 = mkTrack("a1", "A1", "Artista A");
    const a2 = mkTrack("a2", "A2", "Artista A");
    const b1 = mkTrack("b1", "B1", "Artista B");
    const result = rankSmartRecommendationCandidates(
      [{ track: a1, relevance: 90 }, { track: a2, relevance: 80 }, { track: b1, relevance: 50 }],
      [], [], [{ name: "Artista A", score: 20 }], 3, 1_000_000,
    );

    expect(result[0].key).toBe("a1");
    expect(result[1].artists[0].name).toBe("Artista B");
  });
});

describe("organizeByThemes", () => {
  it("filtra recomendaciones y preserva el resto", () => {
    const tracks = [
      mkTrack("a", "Balada Nocturna", "X"),
      mkTrack("b", "Otra Balada", "Y", { isRecommended: true, recommendBadge: "DJ Livi" }),
    ];
    const out = organizeByThemes(tracks);
    expect(out.tracks.map((t) => t.key)).toEqual(["a"]);
    expect(out.sections.length).toBeGreaterThan(0);
    expect(out.tracks.reduce((n, t) => n + 1, 0)).toBe(
      out.sections.reduce((n, s) => n + s.count, 0),
    );
  });

  it("canciones que no encajan en temas caen a bloques por duración", () => {
    const tracks = [
      mkTrack("corta", "Rápido", "A", { durationMs: 150_000 }), // < 195s → energía
      mkTrack("larga", "Ambiente", "B", { durationMs: 300_000 }), // > 245s → nocturno
    ];
    const out = organizeByThemes(tracks);
    const labels = out.sections.map((s) => s.label.toLowerCase());
    expect(labels.some((l) => l.includes("energ"))).toBe(true);
    expect(labels.some((l) => l.includes("nocturn"))).toBe(true);
    expect(out.tracks).toHaveLength(2);
  });
});

/**
 * Regresión: el aleatorio congelaba la página en «Tus me gusta».
 *
 * `perceivedShuffle` recorría toda la cola en cada canción y volvía a
 * normalizar títulos y artistas en cada comparación, así que costaba O(N²).
 * Medido sobre esta misma máquina: 1.248 ms con 1.000 canciones, 18.119 ms con
 * 4.000 y 74.906 ms con 8.000, todo síncrono en el hilo principal. Como el modo
 * aleatorio se guarda en `localStorage`, recargar la página no lo arreglaba: la
 * siguiente reproducción volvía a barajar la biblioteca completa.
 */
describe("perceivedShuffle con bibliotecas grandes (regresión de congelamiento)", () => {
  const ARTISTS = [
    "Bad Bunny", "Feid", "The Weeknd", "Dua Lipa", "Peso Pluma", "Karol G",
    "Arctic Monkeys", "Rosalia", "J Balvin", "Tame Impala", "Morat", "Aventura",
  ];
  const ALBUMS = [
    "Un Verano Sin Ti", "Ferxxocalipsis", "After Hours", "Future Nostalgia",
    "Genesis", "Mañana Será Bonito", "AM", "Motomami", "Vibras", "Currents",
  ];

  function mkLibrary(size: number, artistCount = ARTISTS.length): Track[] {
    const artists = ARTISTS.slice(0, Math.max(1, artistCount));
    return Array.from({ length: size }, (_, index) =>
      mkTrack(`big${index}`, `Canción ${index}`, artists[index % artists.length], {
        album: { id: `al${index % ALBUMS.length}`, name: ALBUMS[index % ALBUMS.length] },
      }),
    );
  }

  it("no pierde ni duplica canciones con 8.000 pistas", () => {
    const library = mkLibrary(8_000);
    const out = perceivedShuffle(library, 123);

    expect(out).toHaveLength(library.length);
    expect(new Set(out.map((t) => t.key)).size).toBe(library.length);
    expect(out[0].key).toBe("big123");
  });

  it("baraja 8.000 pistas sin bloquear el hilo principal", () => {
    const library = mkLibrary(8_000);
    const started = performance.now();
    perceivedShuffle(library, 0);
    const elapsed = performance.now() - started;

    // La versión O(N²) tardaba ~75.000 ms; la actual ronda los 70 ms.
    // El margen es amplio a propósito para que no falle por ruido en CI.
    expect(elapsed).toBeLessThan(3_000);
  });

  it("sigue espaciando artistas en una biblioteca grande", () => {
    const out = perceivedShuffle(mkLibrary(2_000));
    let conflicts = 0;
    for (let index = 2; index < out.length; index++) {
      const artist = out[index].artists[0].name;
      if (out[index - 1].artists[0].name === artist || out[index - 2].artists[0].name === artist) {
        conflicts++;
      }
    }
    // Solo deberían chocar las últimas pistas, cuando ya no queda alternativa.
    expect(conflicts / out.length).toBeLessThan(0.01);
  });

  it("una biblioteca de un solo artista no degrada a O(N²)", () => {
    const library = mkLibrary(4_000, 1);
    const started = performance.now();
    const out = perceivedShuffle(library, 0);
    const elapsed = performance.now() - started;

    expect(out).toHaveLength(library.length);
    expect(elapsed).toBeLessThan(3_000);
  });
});

describe("resolución de la base de un modo (listas que se quedaban pegadas)", () => {
  const real = [
    mkTrack("r1", "The Phoenix", "Fall Out Boy"),
    mkTrack("r2", "Inferno Clash", "Nombra101"),
    mkTrack("r3", "Boss: Solaris Phase 2", "SEGA SOUND TEAM"),
    mkTrack("r4", "Cannon Ball", "Dinnick the 3rd"),
  ];

  /** Cola temática: mismo contenido real, otro orden y con bloques temáticos. */
  const themed = [real[2], real[0], real[3], real[1]].map((t, i) => ({
    ...t,
    themeTag: i < 2 ? "AUTOPLAY" : "CONTINUACIÓN",
  }));

  it("stripPlaybackMarkers quita brillo, insignia y bloque temático sin tocar el resto", () => {
    const mixed = [
      { ...real[0], isRecommended: true, recommendBadge: "Continuación" as string | undefined },
      { ...real[1], themeTag: "JOOJI" as string | undefined },
      real[2],
    ];
    const out = stripPlaybackMarkers(mixed);
    expect(out.map((t) => t.key)).toEqual(mixed.map((t) => t.key));
    for (const t of out) {
      expect(t.isRecommended).toBe(false);
      expect(t.recommendBadge).toBeUndefined();
      expect(t.themeTag).toBeUndefined();
    }
    // La entrada original no se muta.
    expect(mixed[0].isRecommended).toBe(true);
  });

  it("hasPlaybackMarkers detecta cualquiera de las dos marcas", () => {
    expect(hasPlaybackMarkers(real)).toBe(false);
    expect(hasPlaybackMarkers([{ ...real[0], isRecommended: true }])).toBe(true);
    expect(hasPlaybackMarkers([{ ...real[0], recommendBadge: "Autoplay" }])).toBe(true);
    expect(hasPlaybackMarkers([{ ...real[0], themeTag: "Himnos" }])).toBe(true);
  });

  it("si la lista ya está transformada NO se adopta como base: se conserva el orden real", () => {
    // 1) El usuario activa Temática sobre el orden real.
    let base = resolveModeBase([], [], real);
    expect(base.map((t) => t.key)).toEqual(["r1", "r2", "r3", "r4"]);

    // 2) La vista reenvía lo que muestra (la cola temática) al pulsar apagar.
    base = resolveModeBase(base, themed, themed);

    // La base sigue siendo el orden real, sin etiquetas: apagar devuelve la lista a su sitio.
    expect(base.map((t) => t.key)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(hasPlaybackMarkers(base)).toBe(false);
  });

  it("pasar de temática a aleatorio no arrastra los bloques temáticos", () => {
    const base = resolveModeBase([], [], real);
    const next = resolveModeBase(base, themed, themed);
    const shuffled = perceivedShuffle(next);
    expect(shuffled).toHaveLength(real.length);
    expect(shuffled.every((t) => !t.themeTag && !t.isRecommended)).toBe(true);
  });

  it("sin base ni semilla (sesión restaurada) usa la cola, descartando recomendaciones", () => {
    const restored = [real[0], { ...real[1], isRecommended: true, recommendBadge: "Autoplay" }, real[2]];
    const base = resolveModeBase([], restored);
    expect(base.map((t) => t.key)).toEqual(["r1", "r3"]);
    expect(hasPlaybackMarkers(base)).toBe(false);
  });

  it("una base vieja con themeTag también se limpia antes de devolverse", () => {
    const staleBase = [
      { ...real[2], themeTag: "JOOJI" },
      { ...real[0], themeTag: "AUTOPLAY" },
    ];
    const queue = [{ ...real[0], isRecommended: true }, ...themed];
    const recovered = resolveModeBase(staleBase, queue);

    expect(recovered.map((t) => t.key)).toEqual(themed.map((t) => t.key));
    expect(hasPlaybackMarkers(recovered)).toBe(false);
  });

  it("una semilla temática no reemplaza la base limpia", () => {
    const base = resolveModeBase([], [], real);
    const again = resolveModeBase(base, themed, themed);
    expect(again.map((t) => t.key)).toEqual(["r1", "r2", "r3", "r4"]);
  });
});
