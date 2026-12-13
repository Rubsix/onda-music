import { describe, expect, it } from "vitest";
import { spotuiEpisodeToTrack } from "@/lib/spotui-engine";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * "Tus episodios" nunca listaba: el cliente solo acepta type==="track" y el
 * backend solo parseaba canciones. Los episodios guardados se sintetizan
 * como pistas (show = artista/álbum, duración conocida → el buscador nativo
 * los empareja mejor).
 */

describe("spotuiEpisodeToTrack", () => {
  it("mapea la forma REST oficial (me/episodes)", () => {
    const t = spotuiEpisodeToTrack({
      id: "ep123",
      name: "El episodio perdido",
      uri: "spotify:episode:ep123",
      duration_ms: 2_400_000,
      explicit: true,
      show: {
        id: "show1",
        name: "La Cotorrisa",
        uri: "spotify:show:show1",
        images: [{ url: "https://img/show.jpg" }],
      },
      images: [{ url: "https://img/ep.jpg" }],
    });
    expect(t).not.toBeNull();
    expect(t!.type).toBe("track");
    expect(t!.id).toBe("ep123");
    expect(t!.name).toBe("El episodio perdido");
    expect(t!.artists[0]?.name).toBe("La Cotorrisa");
    expect(t!.album?.name).toBe("La Cotorrisa");
    expect(t!.album?.images?.[0]?.url).toBe("https://img/ep.jpg");
    expect(t!.duration_ms).toBe(2_400_000);
    expect(t!.explicit).toBe(true);
  });

  it("mapea la forma GQL (libraryV3: coverArt + duration.totalMilliseconds)", () => {
    const t = spotuiEpisodeToTrack({
      uri: "spotify:episode:epX",
      name: "Capítulo 12",
      coverArt: { sources: [{ url: "https://img/gql.jpg" }] },
      duration: { totalMilliseconds: 3_600_000 },
      show: { data: { name: "Podcast GQL", uri: "spotify:show:sh1" } },
    });
    expect(t).not.toBeNull();
    expect(t!.id).toBe("epX");
    expect(t!.duration_ms).toBe(3_600_000);
    expect(t!.artists[0]?.name).toBe("Podcast GQL");
    expect(t!.album?.images?.[0]?.url).toBe("https://img/gql.jpg");
  });

  it("defensivo: sin nombre o entrada inválida devuelve null", () => {
    expect(spotuiEpisodeToTrack(null)).toBeNull();
    expect(spotuiEpisodeToTrack({})).toBeNull();
    expect(spotuiEpisodeToTrack({ uri: "spotify:episode:sin-nombre" })).toBeNull();
  });

  it("sin show: igual conserva el episodio con arte y duración", () => {
    const t = spotuiEpisodeToTrack({ name: "Suelto", duration_ms: 60_000 });
    expect(t).not.toBeNull();
    expect(t!.artists).toHaveLength(0);
  });
});

describe("guardianes del soporte de episodios", () => {
  const read = (rel: string) => readFileSync(join(__dirname, "..", "..", "..", rel), "utf8");

  it("la ruta del backend da meta + items para your-episodes", () => {
    const route = read("src/app/api/spotify/[...path]/route.ts");
    expect(route).toContain('"your-episodes"');
    expect(route).toContain("spotuiGetYourEpisodes(session, limit, offset)");
  });

  it("el motor tiene ambos caminos (REST primero, GQL fallback)", () => {
    const engine = read("src/lib/spotui-engine.ts");
    expect(engine).toContain("api.spotify.com/v1/me/episodes");
    expect(engine).toContain('filters: ["YourEpisodes"]');
  });
});
