/** «Mezcla de dos»: une dos listas; lo que tienen en común suena primero y luego se turnan. */
import type { Track } from "@/lib/types";

type Random = () => number;

function shuffle<T>(items: readonly T[], random: Random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function identity(track: Track): string {
  return `${track.title.toLowerCase().trim()}|${track.artists[0]?.name?.toLowerCase().trim() ?? ""}`;
}

export interface Blend {
  tracks: Track[];
  shared: number;
}

export function blendLists(a: readonly Track[], b: readonly Track[], limit = 200, random: Random = Math.random): Blend {
  const inB = new Set(b.flatMap((track) => [track.key, identity(track)]));
  const used = new Set<string>();
  const take = (track: Track, out: Track[]) => {
    if (!track?.key || used.has(track.key) || used.has(identity(track))) return;
    used.add(track.key);
    used.add(identity(track));
    out.push(track);
  };
  const shared: Track[] = [];
  for (const track of shuffle(a, random)) if (inB.has(track.key) || inB.has(identity(track))) take(track, shared);
  const out = [...shared];
  const left = shuffle(a, random);
  const right = shuffle(b, random);
  for (let i = 0; (i < left.length || i < right.length) && out.length < limit; i++) {
    if (left[i]) take(left[i], out);
    if (right[i] && out.length < limit) take(right[i], out);
  }
  return { tracks: out.slice(0, limit), shared: shared.length };
}
