"use client";

import { ChevronRight, Mic2, Radio, Share2, UserRound } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import useSWR from "swr";
import { fetcher } from "@/lib/api";
import { useSaved } from "@/hooks/useSaved";
import { LyricsLangToggle } from "@/components/Karaoke";
import { Cover } from "@/components/ui";
import type { TrackCredits } from "@/lib/track-credits";
import { pickImage, toTrack, type SpArtist, type SpTrack, type Track, type View } from "@/lib/types";

/*
 * Tarjetas de la pantalla «Sonando» (como las de la app de Spotify, con la
 * marca de ONDA): vista previa de la letra, acerca del artista, créditos y
 * «Explora». Todo sale de Spotify (letra, perfil, créditos): ninguna tarjeta
 * pide nada a YouTube, y cada una carga solo cuando aparece en pantalla.
 */

/** Se vuelve `true` la primera vez que el elemento entra (o está por entrar) en la vista. */
export function useSeenOnce<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const root = el.closest("[data-np-scroll]");
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      { root, rootMargin: "320px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

export function formatListeners(n: number): string {
  return new Intl.NumberFormat("es", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Fondo teñido con el color de la portada (como las tarjetas de Spotify). */
export function tintedCard(color: string | null | undefined, amount = 55): string | undefined {
  return color ? `color-mix(in srgb, ${color} ${amount}%, #121212)` : undefined;
}

interface LyricLine {
  startMs: number;
  words: string;
}

/** Hasta 5 líneas alrededor de la que suena (o las primeras si no hay sincronía). */
export function lyricsWindow(lines: readonly LyricLine[], activeLineIdx: number, size = 5): { start: number; lines: LyricLine[] } {
  if (lines.length === 0) return { start: 0, lines: [] };
  const start = activeLineIdx >= 0 ? Math.max(0, Math.min(activeLineIdx - 1, lines.length - size)) : 0;
  return { start, lines: lines.slice(start, start + size) };
}

/* ------------------------ Vista previa de la letra ------------------------ */

export function LyricsPreviewCard({
  lines,
  activeLineIdx,
  synced,
  color,
  onSeek,
  onExpand,
  lang,
  onToggleLang,
  transProgress,
  onShare,
  below,
}: {
  /** Traducción bajo cada línea (opción «Letras traducidas» de Configuración). */
  below?: readonly (string | null)[] | null;
  lines: readonly LyricLine[];
  activeLineIdx: number;
  synced: boolean;
  color?: string | null;
  onSeek: (ms: number) => void;
  onExpand: () => void;
  lang: "orig" | "es";
  onToggleLang: () => void;
  transProgress: number;
  onShare?: (fromIdx: number) => void;
}) {
  const view = lyricsWindow(lines, synced ? activeLineIdx : -1);
  return (
    <section
      aria-label="Vista previa de la letra"
      className="mb-4 overflow-hidden rounded-xl bg-card p-4 text-white"
      style={{ backgroundColor: tintedCard(color) }}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-base font-extrabold text-white">Vista previa de la letra</p>
        <div className="flex shrink-0 items-center gap-1.5">
          <LyricsLangToggle lang={lang} onToggleLang={onToggleLang} transProgress={transProgress} />
          {onShare && (
            <button
              type="button"
              onClick={() => onShare(Math.max(0, activeLineIdx))}
              aria-label="Compartir este fragmento de la letra"
              title="Compartir letra"
              className="grid h-8 w-8 place-items-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
            >
              <Share2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <div className="space-y-1">
        {view.lines.map((line, i) => {
          const idx = view.start + i;
          const active = synced && idx === activeLineIdx;
          return (
            <button
              key={`${line.startMs}-${idx}`}
              type="button"
              aria-current={active ? "true" : undefined}
              onClick={() => (synced ? onSeek(line.startMs) : onExpand())}
              className={`block w-full text-left text-xl font-extrabold leading-snug transition-colors ${
                active ? "text-white" : "text-white/45 hover:text-white/80"
              }`}
            >
              {line.words || "♪"}
              {below?.[idx] && <span className="mt-0.5 block text-sm font-semibold leading-snug text-white/55">{below[idx]}</span>}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onExpand}
        className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-extrabold text-black transition-transform hover:scale-[1.03] active:scale-95"
      >
        <Mic2 className="h-4 w-4" />
        Mostrar la letra
      </button>
    </section>
  );
}

/* --------------------------- Acerca del artista --------------------------- */

export interface ArtistOverview extends SpArtist {
  monthlyListeners?: number | null;
  biography?: string | null;
  topTracks?: SpTrack[];
  relatedArtists?: SpArtist[];
}

/** Mismo dato (y misma caché) que la página del artista: abrirla luego es instantáneo. */
function useArtistOverview(artistId: string | null, enabled: boolean) {
  return useSWR<ArtistOverview>(artistId && enabled ? `artists/${artistId}` : null, fetcher, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
}

export function ArtistAboutCard({
  artistId,
  fallbackName,
  onOpenArtist,
}: {
  artistId: string;
  fallbackName: string;
  onOpenArtist?: (id: string) => void;
}) {
  const [ref, seen] = useSeenOnce<HTMLElement>();
  const { data, error } = useArtistOverview(artistId, seen);
  const { saved, ready, toggle } = useSaved(data?.uri);
  const [expanded, setExpanded] = useState(false);
  if (error && !data) return null;
  const name = data?.name || fallbackName;
  const banner = pickImage(data?.images, "lg");
  const bio = data?.biography?.trim() ?? "";
  const open = onOpenArtist ? () => onOpenArtist(artistId) : undefined;
  return (
    <section ref={ref} aria-label="Acerca del artista" className="mb-4 overflow-hidden rounded-xl bg-card text-white">
      <button
        type="button"
        onClick={open}
        disabled={!open}
        aria-label={`Abrir ${name}`}
        className="relative block h-48 w-full overflow-hidden bg-white/5 text-left disabled:cursor-default"
      >
        {banner ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={banner} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_25%]" loading="lazy" />
        ) : (
          <UserRound className="absolute left-1/2 top-1/2 h-14 w-14 -translate-x-1/2 -translate-y-1/2 text-white/25" aria-hidden />
        )}
        <span className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/10 to-transparent" aria-hidden />
        <span className="absolute left-4 top-3 text-base font-extrabold text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.85)]">Acerca del artista</span>
      </button>
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {open ? (
              <button type="button" onClick={open} className="block max-w-full truncate text-left text-base font-extrabold hover:underline">
                {name}
              </button>
            ) : (
              <p className="truncate text-base font-extrabold">{name}</p>
            )}
            {data?.monthlyListeners ? (
              <p className="mt-0.5 text-sm text-sub">{formatListeners(data.monthlyListeners)} oyentes mensuales</p>
            ) : !data ? (
              <span className="mt-1.5 block h-3 w-28 animate-pulse rounded bg-white/10" aria-hidden />
            ) : null}
          </div>
          {ready && (
            <button
              type="button"
              onClick={() => void toggle()}
              aria-pressed={saved}
              className="shrink-0 rounded-full border border-white/40 px-4 py-1.5 text-sm font-bold transition-colors hover:border-white"
            >
              {saved ? "Siguiendo" : "Seguir"}
            </button>
          )}
        </div>
        {bio && (
          <>
            <p className={`mt-3 whitespace-pre-line text-sm leading-relaxed text-white/80 ${expanded ? "" : "line-clamp-3"}`}>{bio}</p>
            {bio.length > 140 && (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                aria-expanded={expanded}
                className="mt-1 text-sm font-bold text-white hover:underline"
              >
                {expanded ? "ver menos" : "ver más"}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/* -------------------------------- Créditos -------------------------------- */

const GROUP_ROLE: Record<string, string> = {
  "Intérpretes": "Intérprete",
  "Composición": "Compositor",
  "Producción": "Productor",
};

export interface CreditRow {
  name: string;
  roles: string[];
  artistId: string | null;
}

/** Una fila por persona con todos sus roles («Artista principal • Compositor • Letrista»). */
export function creditRows(track: Track, credits: TrackCredits | undefined, limit = 3): CreditRow[] {
  const rows: CreditRow[] = [];
  const byName = new Map<string, CreditRow>();
  const add = (name: string, roles: string[], artistId: string | null) => {
    const clean = name.trim();
    if (!clean) return;
    const id = clean.toLowerCase();
    let row = byName.get(id);
    if (!row) {
      row = { name: clean, roles: [], artistId };
      byName.set(id, row);
      rows.push(row);
    }
    if (!row.artistId && artistId) row.artistId = artistId;
    for (const role of roles) if (role && !row.roles.includes(role)) row.roles.push(role);
  };
  const groups = credits?.groups ?? [];
  if (groups.length > 0) {
    for (const group of groups) {
      for (const person of group.people) {
        add(person.name, person.roles.length ? person.roles : [GROUP_ROLE[group.title] ?? group.title], person.artistId);
      }
    }
  } else {
    track.artists.forEach((artist) => add(artist.name, ["Artista principal"], artist.id));
  }
  return rows.slice(0, limit);
}

export function CreditsCard({
  track,
  onShowAll,
  onOpenArtist,
}: {
  track: Track;
  onShowAll: () => void;
  onOpenArtist?: (id: string) => void;
}) {
  const [ref, seen] = useSeenOnce<HTMLElement>();
  // Misma clave que la hoja de créditos: «Mostrar todo» abre sin esperar.
  const { data: credits } = useSWR<TrackCredits>(
    seen && track.spotifyId ? `track-credits/${track.spotifyId}` : null,
    fetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const rows = creditRows(track, credits);
  return (
    <section ref={ref} aria-label="Créditos" className="mb-4 rounded-xl bg-card p-4 text-white">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-base font-extrabold">Créditos</p>
        <button type="button" onClick={onShowAll} className="text-sm font-bold text-sub transition-colors hover:text-white">
          Mostrar todo
        </button>
      </div>
      <ul className="space-y-3">
        {rows.map((row) => {
          const open = row.artistId && onOpenArtist ? () => onOpenArtist(row.artistId!) : undefined;
          return (
            <li key={row.name} className="min-w-0">
              {open ? (
                <button type="button" onClick={open} className="block max-w-full truncate text-left text-[15px] font-bold hover:underline">
                  {row.name}
                </button>
              ) : (
                <p className="truncate text-[15px] font-bold">{row.name}</p>
              )}
              {row.roles.length > 0 && <p className="truncate text-sm text-sub">{row.roles.join(" • ")}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* --------------------------------- Explora --------------------------------- */

interface ExploreItem {
  id: string;
  title: string;
  subtitle: string;
  image: string | null;
  round?: boolean;
  icon?: "radio";
  onClick: () => void;
}

export function ExploreCard({
  track,
  artistId,
  artistName,
  onOpenArtist,
  onSongRadio,
  onArtistRadio,
}: {
  track: Track;
  artistId: string | null;
  artistName: string;
  onOpenArtist?: (id: string) => void;
  onSongRadio: () => void;
  onArtistRadio: (tracks: Track[], contextId: string) => void;
}) {
  const [ref, seen] = useSeenOnce<HTMLElement>();
  const { data: artist } = useArtistOverview(artistId, seen);
  const artistImage = pickImage(artist?.images, "md");
  const topTracks = (artist?.topTracks ?? []).map((t) => toTrack(t));
  const items: ExploreItem[] = [];
  if (artistId && onOpenArtist) {
    items.push({
      id: "songs",
      title: `Canciones de ${artistName}`,
      subtitle: "Ver artista",
      image: artistImage,
      onClick: () => onOpenArtist(artistId),
    });
  }
  if (artistId && topTracks.length > 1) {
    items.push({
      id: "artist-radio",
      title: `Similar a ${artistName}`,
      subtitle: "Radio del artista",
      image: artistImage,
      icon: "radio",
      onClick: () => onArtistRadio(topTracks, `artist:${artistId}`),
    });
  }
  items.push({
    id: "song-radio",
    title: `Similar a ${track.title}`,
    subtitle: "Radio de la canción",
    image: track.image ?? null,
    icon: "radio",
    onClick: onSongRadio,
  });
  if (onOpenArtist) {
    for (const related of (artist?.relatedArtists ?? []).slice(0, 6)) {
      if (!related.id) continue;
      items.push({
        id: `related-${related.id}`,
        title: related.name,
        subtitle: "Artista parecido",
        image: pickImage(related.images, "sm"),
        round: true,
        onClick: () => onOpenArtist(related.id),
      });
    }
  }
  return (
    <section ref={ref} aria-label={`Explora ${artistName}`} className="mb-4 rounded-xl bg-card py-4 text-white">
      <p className="mb-3 truncate px-4 text-base font-extrabold">Explora {artistName}</p>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-4">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            className="group w-32 shrink-0 text-left"
          >
            <span className="relative block">
              <Cover
                src={item.image}
                alt=""
                className="aspect-square w-32 shadow-[0_8px_20px_rgba(0,0,0,0.35)]"
                rounded={item.round ? "rounded-full" : "rounded-lg"}
              />
              {item.icon === "radio" && (
                <span className="absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white" aria-hidden>
                  <Radio className="h-3.5 w-3.5" />
                </span>
              )}
            </span>
            <span className="mt-2 line-clamp-2 text-[13px] font-bold leading-snug group-hover:underline">{item.title}</span>
            <span className="mt-0.5 flex items-center gap-0.5 truncate text-xs text-sub">
              {item.subtitle}
              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
