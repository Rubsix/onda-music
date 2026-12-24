import { describe, expect, it } from "vitest";
import { applyJamQueueOps } from "@/lib/jam-queue-modes";
import type { JamQueueOp } from "@/lib/jam-store";
import type { Track } from "@/lib/types";

const t = (key: string): Track => ({ key, spotifyId: null, uri: null, title: key.toUpperCase(), artists: [], album: null, image: null, durationMs: 1, explicit: false });
const add = (key: string, byName = "Ana"): JamQueueOp => ({ id: key, kind: "add", track: t(key), byName, at: 0 });
const remove = (key: string, byName = "Leo"): JamQueueOp => ({ id: `r${key}`, kind: "remove", key, title: key.toUpperCase(), byName, at: 0 });

describe("cambios de los invitados en la cola del Jam", () => {
  it("lo añadido suena a continuación, en orden, y no se repite", () => {
    const result = applyJamQueueOps([t("a"), t("b"), t("c")], 1, true, [add("x"), add("y"), add("c")]);
    expect(result.queue.map((x) => x.key)).toEqual(["a", "b", "x", "y", "c"]);
    expect(result.queueIndex).toBe(1);
    expect(result.notes).toEqual(["Ana añadió «X» a la cola", "Ana añadió «Y» a la cola"]);
  });
  it("quita solo lo que aún no ha sonado y nunca la actual", () => {
    const result = applyJamQueueOps([t("a"), t("b"), t("c")], 1, true, [remove("a"), remove("b"), remove("c")]);
    expect(result.queue.map((x) => x.key)).toEqual(["a", "b"]);
    expect(result.notes).toEqual(["Leo quitó «C» de la cola"]);
  });
  it("sin nada sonando, lo añadido empieza la cola", () => {
    const result = applyJamQueueOps([], 0, false, [add("x")]);
    expect(result).toMatchObject({ changed: true, queueIndex: 0 });
    expect(result.queue.map((x) => x.key)).toEqual(["x"]);
  });
});
