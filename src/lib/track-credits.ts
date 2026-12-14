/** Créditos de una canción (intérpretes, compositores, productores). */

export interface CreditPerson {
  name: string;
  /** Subroles: «Voz», «Guitarra», «Composición»… */
  roles: string[];
  artistId: string | null;
}

export interface CreditGroup {
  title: string;
  people: CreditPerson[];
}

export interface TrackCredits {
  groups: CreditGroup[];
  sources: string[];
}

const ROLE_TITLES: Record<string, string> = {
  performers: "Intérpretes",
  writers: "Composición",
  producers: "Producción",
  "composer & lyricist": "Composición",
};

function translateTitle(title: string): string {
  return ROLE_TITLES[title.trim().toLowerCase()] ?? title;
}

/** Normaliza la respuesta de `track-credits-view` de Spotify (forma variable). */
export function parseSpotifyCredits(raw: unknown): TrackCredits {
  const data = (raw ?? {}) as { roleCredits?: unknown[]; sourceNames?: unknown[] };
  const groups: CreditGroup[] = [];
  for (const entry of Array.isArray(data.roleCredits) ? data.roleCredits : []) {
    const group = entry as { roleTitle?: unknown; artists?: unknown[] };
    const people = (Array.isArray(group.artists) ? group.artists : [])
      .map((item) => {
        const person = item as { name?: unknown; subroles?: unknown[]; uri?: unknown };
        if (typeof person.name !== "string" || !person.name.trim()) return null;
        const uri = typeof person.uri === "string" ? person.uri : "";
        return {
          name: person.name.trim(),
          roles: (Array.isArray(person.subroles) ? person.subroles : []).filter((role): role is string => typeof role === "string" && role.trim() !== ""),
          artistId: uri.startsWith("spotify:artist:") ? uri.slice("spotify:artist:".length) : null,
        };
      })
      .filter((person): person is CreditPerson => person !== null);
    if (typeof group.roleTitle === "string" && people.length > 0) groups.push({ title: translateTitle(group.roleTitle), people });
  }
  const sources = (Array.isArray(data.sourceNames) ? data.sourceNames : []).filter((name): name is string => typeof name === "string" && name.trim().length > 0);
  return { groups, sources };
}
