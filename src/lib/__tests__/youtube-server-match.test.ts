import { describe, expect, it } from "vitest";
import { scoreYoutubeCandidate, type YoutubeCandidate } from "@/lib/youtube-server";

const candidate = (title: string, seconds: number, album?: string): YoutubeCandidate => ({
  videoId: "abcdefghijk",
  title,
  byline: "BTS • BTS - Topic",
  seconds,
  fromMusic: true,
  album,
});

describe("emparejamiento de versiones de canciones", () => {
  it("prefiere DOPE original y descarta la versión japonesa no solicitada", () => {
    const original = scoreYoutubeCandidate(candidate("DOPE", 244), "Dope", "BTS", 244_000);
    const japanese = scoreYoutubeCandidate(candidate("DOPE (Japanese ver.)", 244), "Dope", "BTS", 244_000);
    expect(original).toBeGreaterThanOrEqual(60);
    expect(japanese).toBe(Number.NEGATIVE_INFINITY);
  });

  it("no confunde RUN con su versión japonesa; sí la acepta si se pide expresamente", () => {
    const original = scoreYoutubeCandidate(candidate("RUN", 207), "Run", "BTS", 207_000);
    const japanese = scoreYoutubeCandidate(candidate("RUN (Japanese Version)", 207), "Run", "BTS", 207_000);
    const requested = scoreYoutubeCandidate(candidate("RUN (Japanese Version)", 207), "Run Japanese Version", "BTS", 207_000);
    const requestedAbbreviation = scoreYoutubeCandidate(candidate("RUN (Japanese ver.)", 207), "Run Japanese version", "BTS", 207_000);
    expect(original).toBeGreaterThanOrEqual(60);
    expect(japanese).toBe(Number.NEGATIVE_INFINITY);
    expect(requested).toBeGreaterThanOrEqual(60);
    expect(requestedAbbreviation).toBeGreaterThanOrEqual(60);
  });

  it("usa el álbum para desempatar y no descarta videos que no muestran álbum", () => {
    const requestedAlbum = "The Most Beautiful Moment in Life Pt. 2";
    const korean = scoreYoutubeCandidate(
      candidate("RUN", 236, requestedAlbum), "Run", "BTS", 236_000, requestedAlbum,
    );
    const otherRelease = scoreYoutubeCandidate(
      candidate("RUN", 236, "Youth"), "Run", "BTS", 236_000, requestedAlbum,
    );
    const unverified = scoreYoutubeCandidate(
      candidate("RUN", 236), "Run", "BTS", 236_000, requestedAlbum,
    );
    expect(korean).toBeGreaterThan(otherRelease + 50);
    expect(otherRelease).toBeLessThan(60);
    expect(unverified).toBeGreaterThanOrEqual(60);
    expect(unverified).toBeLessThan(korean);
  });

  it("no descarta el título base cuando Spotify añade feat. y álbum entre paréntesis/corchetes", () => {
    const title = "Flower In A Hurricane (feat. Tame Impala, SZA, King Gizzard & the Lizard Wizard) [From GTA VI: Original Score]";
    const found = scoreYoutubeCandidate({
      videoId: "abcdefghijk",
      title: "Flower In A Hurricane",
      byline: "Justice - Topic",
      seconds: 0,
      fromMusic: true,
    }, title, "Justice", 0, "From GTA VI: Original Score");

    expect(found).toBeGreaterThanOrEqual(60);
  });

  it("respeta la versión elegida: clásica, 2.0 o en vivo (caso Andrés Cepeda)", () => {
    const cepeda = (title: string, seconds: number): YoutubeCandidate => ({
      videoId: "abcdefghijk",
      title,
      byline: "Andrés Cepeda - Topic",
      seconds,
      fromMusic: true,
    });
    // Pide la clásica: la regrabación «2.0» queda por debajo de la original.
    const original = scoreYoutubeCandidate(cepeda("Tengo Ganas", 237), "Tengo Ganas", "Andrés Cepeda", 237_000);
    const v2 = scoreYoutubeCandidate(cepeda("Tengo Ganas 2.0", 233), "Tengo Ganas", "Andrés Cepeda", 237_000);
    expect(original).toBeGreaterThanOrEqual(60);
    expect(original).toBeGreaterThan(v2);
    // Pide la 2.0: la clásica se descarta y la 2.0 se acepta.
    expect(scoreYoutubeCandidate(cepeda("Tengo Ganas", 237), "Tengo Ganas 2.0", "Andrés Cepeda", 233_000)).toBe(Number.NEGATIVE_INFINITY);
    expect(scoreYoutubeCandidate(cepeda("Tengo Ganas 2.0", 233), "Tengo Ganas 2.0", "Andrés Cepeda", 233_000)).toBeGreaterThanOrEqual(60);
    // Pide el en vivo: acepta el «Live» en inglés y nunca la versión de estudio.
    expect(scoreYoutubeCandidate(cepeda("Tengo Ganas (Live)", 262), "Tengo Ganas (En Vivo)", "Andrés Cepeda", 260_000)).toBeGreaterThanOrEqual(60);
    expect(scoreYoutubeCandidate(cepeda("Tengo Ganas 2.0", 258), "Tengo Ganas (En Vivo)", "Andrés Cepeda", 260_000)).toBe(Number.NEGATIVE_INFINITY);
    // El sufijo largo de sala/gira no impide encontrar el en-vivo real.
    expect(
      scoreYoutubeCandidate(cepeda("Tengo Ganas (En Vivo)", 263), "Tengo Ganas - En Vivo Desde El Teatro Metropolitano", "Andrés Cepeda", 265_000),
    ).toBeGreaterThanOrEqual(60);
  });

  it("rechaza resultados sin coincidencia real de título o duración", () => {
    expect(scoreYoutubeCandidate(candidate("Butter", 207), "Run", "BTS", 207_000)).toBe(Number.NEGATIVE_INFINITY);
    expect(scoreYoutubeCandidate(candidate("RUN", 140), "Run", "BTS", 207_000)).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe("otra canción del mismo artista", () => {
  const video = (title: string, byline: string, seconds: number, fromMusic = false): YoutubeCandidate => ({ videoId: "abcdefghijk", title, byline, seconds, fromMusic });

  it("«Tengo Ganas» no acepta «Tengo Ganas De Ti» ni «Talk» acepta «Talk Is Cheap»", () => {
    expect(scoreYoutubeCandidate(video("Andrés Cepeda - Tengo Ganas De Ti (Video Oficial)", "Andrés Cepeda", 222), "Tengo Ganas", "Andrés Cepeda", 215_000)).toBe(Number.NEGATIVE_INFINITY);
    expect(scoreYoutubeCandidate(video("Talk Is Cheap", "Coldplay - Topic", 300, true), "Talk", "Coldplay", 311_000)).toBe(Number.NEGATIVE_INFINITY);
  });

  it("los títulos oficiales con artista, feat. y relleno siguen valiendo", () => {
    expect(scoreYoutubeCandidate(video("Luis Fonsi - Despacito ft. Daddy Yankee (Official Music Video)", "LuisFonsiVEVO", 282), "Despacito", "Luis Fonsi, Daddy Yankee", 229_000)).toBeGreaterThanOrEqual(60);
    expect(scoreYoutubeCandidate(video("Adele - Hello [Official Video] | HD", "Adele", 367), "Hello", "Adele", 295_000)).toBeGreaterThanOrEqual(60);
    expect(scoreYoutubeCandidate(video("Talk", "Coldplay - Topic", 311, true), "Talk", "Coldplay", 311_000)).toBeGreaterThanOrEqual(60);
  });
});
