"use client";

import { RefreshCw } from "lucide-react";
import useSWR from "swr";
import { usePlayer } from "@/hooks/player";
import { useDominantColor } from "@/hooks/useDominantColor";
import { buildMix } from "@/lib/reco";
import { humanDuration } from "@/lib/format";
import type { View } from "@/lib/types";
import { DetailHeader, ErrorState, PlayButton, PlaylistModeBar, TableSkeleton, TrackTable } from "@/components/ui";

export default function MixView({
  view,
  navigate,
}: {
  view: Extract<View, { type: "mix" }>;
  navigate: (v: View) => void;
}) {
  const player = usePlayer();
  const key = `mix-${view.title}`;
  const { data, error, mutate, isValidating } = useSWR(key, () => buildMix(view.artists), { dedupingInterval: 600_000 });
  const color = useDominantColor(view.image);
  const tracks = data ?? [];
  const isCtx = player.contextId === key;
  const displayedTracks =
    isCtx && player.shuffleMode !== "off" && player.queue.length > 0 ? player.queue : tracks;

  return (
    <div>
      <DetailHeader
        color={color}
        image={view.image}
        kind="Hecho para ti"
        title={view.title}
        meta={
          <>
            {view.artists.join(", ")} y más · <b className="text-white">ONDA</b>
            {displayedTracks.length > 0 && ` · ${displayedTracks.length} canciones, ${humanDuration(displayedTracks.reduce((a, t) => a + t.durationMs, 0))}`}
          </>
        }
      />
      {tracks.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 px-4 py-5 md:px-6">
          <PlayButton className="h-14 w-14 shrink-0" playing={isCtx && !player.paused} onClick={() => (isCtx ? player.toggle() : player.play(tracks, 0, key))} />
          <PlaylistModeBar tracks={tracks} contextId={key} />
          <button
            type="button"
            onClick={() => void mutate()}
            className="flex items-center gap-2 text-sm font-bold text-sub hover:text-white"
          >
            <RefreshCw className={`h-5 w-5 ${isValidating ? "animate-spin" : ""}`} /> Nuevo mix
          </button>
        </div>
      )}
      {error ? (
        <ErrorState title="No pudimos crear el mix" />
      ) : !data ? (
        <TableSkeleton />
      ) : (
        <TrackTable
          tracks={displayedTracks}
          onPlayRow={(i) => {
            if (isCtx && player.shuffleMode !== "off" && player.queue.length > 0) {
              player.playAt(i);
            } else {
              player.play(tracks, i, key);
            }
          }}
          onOpenAlbum={(a) => navigate({ type: "album", id: a })}
          onOpenArtist={(a) => navigate({ type: "artist", id: a })}
        />
      )}
    </div>
  );
}
