import type { JamQueueMode, JamQueueOp } from "@/lib/jam-store";
import type { Track } from "@/lib/types";

export const JAM_QUEUE_MODE_LABELS: Record<JamQueueMode, { title: string; detail: string }> = {
  host: { title: "Solo pedidos", detail: "Los invitados piden canciones y tú decides cuáles suenan." },
  add: { title: "Todos añaden", detail: "Todos añaden a la cola; solo tú puedes quitar canciones." },
  free: { title: "Elección libre", detail: "Todos añaden y quitan canciones de la cola." },
};

/**
 * Aplica a la cola del anfitrión lo que hicieron los invitados. Lo añadido suena a
 * continuación, en el orden en que llegó (como «Añadir a la cola»); lo quitado solo
 * sale si aún no ha sonado. Nunca toca la canción que suena.
 */
export function applyJamQueueOps(
  queue: readonly Track[],
  queueIndex: number,
  hasCurrent: boolean,
  ops: readonly JamQueueOp[],
): { queue: Track[]; queueIndex: number; changed: boolean; notes: string[] } {
  const next = [...queue];
  const index = hasCurrent ? Math.max(0, Math.min(queueIndex, next.length - 1)) : -1;
  let insertAt = index + 1;
  let changed = false;
  const notes: string[] = [];
  for (const op of ops) {
    if (op.kind === "add") {
      if (next.slice(index + 1).some((track) => track.key === op.track.key) || next[index]?.key === op.track.key) continue;
      next.splice(insertAt, 0, op.track);
      insertAt++;
      changed = true;
      notes.push(`${op.byName} añadió «${op.track.title}» a la cola`);
    } else {
      const at = next.findIndex((track, i) => i > index && track.key === op.key);
      if (at < 0) continue;
      next.splice(at, 1);
      if (at < insertAt) insertAt--;
      changed = true;
      notes.push(`${op.byName} quitó «${op.title}» de la cola`);
    }
  }
  return { queue: next, queueIndex: Math.max(0, index), changed, notes: notes.slice(-3) };
}
