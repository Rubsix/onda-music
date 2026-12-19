import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { swrData, toggleSavedMock } = vi.hoisted(() => ({
  swrData: {} as Record<string, unknown>,
  toggleSavedMock: vi.fn(async () => {}),
}));

vi.mock("swr", () => ({
  default: (key: string | null) => ({ data: key ? swrData[key] : undefined, error: undefined }),
}));
vi.mock("@/lib/api", () => ({ fetcher: vi.fn() }));
vi.mock("@/hooks/useSaved", () => ({
  useSaved: (uri: string | null | undefined) => ({ saved: false, ready: Boolean(uri), toggle: toggleSavedMock }),
}));
vi.mock("@/components/Karaoke", () => ({ LyricsLangToggle: () => <span>idioma</span> }));
vi.mock("@/components/ui", () => ({
  Cover: ({ alt }: { alt: string }) => <span data-cover={alt} />,
}));

import {
  ArtistAboutCard,
  CreditsCard,
  ExploreCard,
  LyricsPreviewCard,
  creditRows,
  formatListeners,
  lyricsWindow,
} from "./NowPlayingCards";
import type { TrackCredits } from "@/lib/track-credits";
import type { Track } from "@/lib/types";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const track = {
  key: "t1",
  spotifyId: "t1",
  uri: "spotify:track:t1",
  title: "Vampire",
  artists: [{ id: "ar1", name: "Olivia" }, { id: null, name: "Invitada" }],
  album: null,
  image: "https://img/cover.jpg",
  durationMs: 200_000,
  explicit: false,
} as unknown as Track;

const lines = Array.from({ length: 10 }, (_, i) => ({ startMs: i * 1000, words: `línea ${i}` }));

function button(scope: ParentNode, text: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find(
    (b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text,
  );
  if (!found) throw new Error(`No hay botón «${text}»`);
  return found as HTMLButtonElement;
}

describe("datos de las tarjetas de «Sonando»", () => {
  it("la vista previa muestra 5 líneas desde la anterior a la que suena", () => {
    expect(lyricsWindow(lines, 4).lines.map((l) => l.words)).toEqual(["línea 3", "línea 4", "línea 5", "línea 6", "línea 7"]);
    // Al final no se queda corta: muestra las 5 últimas.
    expect(lyricsWindow(lines, 9).start).toBe(5);
    // Sin sincronía o antes de la primera línea: desde el principio.
    expect(lyricsWindow(lines, -1).start).toBe(0);
    expect(lyricsWindow([], 3).lines).toEqual([]);
  });

  it("los créditos juntan los roles de cada persona en una fila", () => {
    const credits: TrackCredits = {
      sources: ["Spotify"],
      groups: [
        { title: "Intérpretes", people: [{ name: "Olivia", roles: [], artistId: "ar1" }] },
        { title: "Composición", people: [{ name: "Olivia", roles: ["Compositor", "Letrista"], artistId: null }, { name: "Dan", roles: [], artistId: null }] },
        { title: "Producción", people: [{ name: "Dan", roles: [], artistId: "ar2" }, { name: "Chris", roles: ["Ingeniero"], artistId: null }, { name: "Otro", roles: [], artistId: null }] },
      ],
    };
    expect(creditRows(track, credits)).toEqual([
      { name: "Olivia", roles: ["Intérprete", "Compositor", "Letrista"], artistId: "ar1" },
      { name: "Dan", roles: ["Compositor", "Productor"], artistId: "ar2" },
      { name: "Chris", roles: ["Ingeniero"], artistId: null },
    ]);
  });

  it("sin créditos de Spotify se muestran los intérpretes de la canción", () => {
    expect(creditRows(track, undefined)).toEqual([
      { name: "Olivia", roles: ["Artista principal"], artistId: "ar1" },
      { name: "Invitada", roles: ["Artista principal"], artistId: null },
    ]);
  });

  it("los oyentes se abrevian como en Spotify", () => {
    expect(formatListeners(80_000_000)).toMatch(/^80\sM$/u);
    expect(formatListeners(12_300)).toMatch(/^12,3\smil$/u);
  });
});

describe("tarjetas de «Sonando»", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    for (const key of Object.keys(swrData)) delete swrData[key];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("vista previa de la letra: resalta la línea que suena, salta al tocar y abre la letra", () => {
    const onSeek = vi.fn();
    const onExpand = vi.fn();
    act(() => {
      root.render(
        <LyricsPreviewCard
          lines={lines}
          activeLineIdx={4}
          synced
          onSeek={onSeek}
          onExpand={onExpand}
          lang="orig"
          onToggleLang={() => {}}
          transProgress={0}
        />,
      );
    });
    const card = container.querySelector("[aria-label='Vista previa de la letra']")!;
    expect(card).not.toBeNull();
    expect(card.querySelector("[aria-current='true']")?.textContent).toBe("línea 4");
    act(() => button(card, "línea 6").click());
    expect(onSeek).toHaveBeenCalledWith(6000);
    act(() => button(card, "Mostrar la letra").click());
    expect(onExpand).toHaveBeenCalledTimes(1);
  });

  it("acerca del artista: oyentes, seguir, biografía con «ver más» y abrir su página", () => {
    swrData["artists/ar1"] = {
      id: "ar1",
      uri: "spotify:artist:ar1",
      name: "Olivia",
      monthlyListeners: 80_000_000,
      biography: "Biografía ".repeat(30),
      images: [{ url: "https://img/artist.jpg", width: 640, height: 640 }],
    };
    const onOpenArtist = vi.fn();
    act(() => {
      root.render(<ArtistAboutCard artistId="ar1" fallbackName="Olivia" onOpenArtist={onOpenArtist} />);
    });
    const card = container.querySelector("[aria-label='Acerca del artista']")!;
    expect(card.textContent).toMatch(/80\sM oyentes mensuales/u);
    act(() => button(card, "Seguir").click());
    expect(toggleSavedMock).toHaveBeenCalledTimes(1);
    const more = button(card, "ver más");
    act(() => more.click());
    expect(more.getAttribute("aria-expanded")).toBe("true");
    act(() => button(card, "Abrir Olivia").click());
    expect(onOpenArtist).toHaveBeenCalledWith("ar1");
  });

  it("créditos: tres personas con sus roles y «Mostrar todo»", () => {
    swrData["track-credits/t1"] = {
      sources: [],
      groups: [{ title: "Composición", people: [{ name: "Dan", roles: ["Compositor"], artistId: "ar2" }] }],
    } satisfies TrackCredits;
    const onShowAll = vi.fn();
    const onOpenArtist = vi.fn();
    act(() => {
      root.render(<CreditsCard track={track} onShowAll={onShowAll} onOpenArtist={onOpenArtist} />);
    });
    const card = container.querySelector("[aria-label='Créditos']")!;
    expect(card.textContent).toContain("Compositor");
    act(() => button(card, "Dan").click());
    expect(onOpenArtist).toHaveBeenCalledWith("ar2");
    act(() => button(card, "Mostrar todo").click());
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });

  it("explora: canciones del artista, su radio, la radio de la canción y artistas parecidos", () => {
    swrData["artists/ar1"] = {
      id: "ar1",
      uri: "spotify:artist:ar1",
      name: "Olivia",
      topTracks: [
        { id: "s1", uri: "spotify:track:s1", name: "Uno", artists: [{ id: "ar1", name: "Olivia" }], duration_ms: 1000 },
        { id: "s2", uri: "spotify:track:s2", name: "Dos", artists: [{ id: "ar1", name: "Olivia" }], duration_ms: 1000 },
      ],
      relatedArtists: [{ id: "ar9", uri: "spotify:artist:ar9", name: "Parecida" }],
    };
    const onOpenArtist = vi.fn();
    const onSongRadio = vi.fn();
    const onArtistRadio = vi.fn();
    act(() => {
      root.render(
        <ExploreCard
          track={track}
          artistId="ar1"
          artistName="Olivia"
          onOpenArtist={onOpenArtist}
          onSongRadio={onSongRadio}
          onArtistRadio={onArtistRadio}
        />,
      );
    });
    const card = container.querySelector("[aria-label='Explora Olivia']")!;
    act(() => button(card, "Canciones de Olivia").click());
    expect(onOpenArtist).toHaveBeenLastCalledWith("ar1");
    act(() => button(card, "Similar a Olivia").click());
    expect(onArtistRadio).toHaveBeenCalledTimes(1);
    expect(onArtistRadio.mock.calls[0][0].map((t: Track) => t.key)).toEqual(["s1", "s2"]);
    expect(onArtistRadio.mock.calls[0][1]).toBe("artist:ar1");
    act(() => button(card, "Similar a Vampire").click());
    expect(onSongRadio).toHaveBeenCalledTimes(1);
    act(() => button(card, "Parecida").click());
    expect(onOpenArtist).toHaveBeenLastCalledWith("ar9");
  });

  it("sin datos del artista (canción de YouTube) solo queda la radio de la canción", () => {
    act(() => {
      root.render(
        <ExploreCard
          track={track}
          artistId={null}
          artistName="Olivia"
          onOpenArtist={vi.fn()}
          onSongRadio={vi.fn()}
          onArtistRadio={vi.fn()}
        />,
      );
    });
    const titles = [...container.querySelectorAll("button")].map((b) => b.textContent);
    expect(titles).toHaveLength(1);
    expect(titles[0]).toContain("Similar a Vampire");
  });
});
