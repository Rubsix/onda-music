import { describe, expect, it } from "vitest";
import { BATCH_MAX, pickBatch, REPEAT_MS, shouldPrefetchTouch, shouldPrefetchVisible, TOUCH_REPEAT_MS } from "@/lib/visible-prefetch";
import type { Track } from "@/lib/types";

const t = (key: string) => ({ key, title: key }) as unknown as Track;

describe("preparar las canciones visibles", () => {
  it("manda las filas en orden, sin repetir y como máximo un lote", () => {
    const rows = Array.from({ length: 12 }, (_, i) => t(`k${i}`));
    const batch = pickBatch([rows[0], rows[0], ...rows], new Map(), 1_000);
    expect(batch.map((track) => track.key)).toEqual(rows.slice(0, BATCH_MAX).map((track) => track.key));
  });

  it("no vuelve a pedir una canción preparada hace poco", () => {
    const sent = new Map([["a", 1_000]]);
    expect(pickBatch([t("a"), t("b")], sent, 2_000).map((track) => track.key)).toEqual(["b"]);
    expect(pickBatch([t("a")], sent, 1_000 + REPEAT_MS + 1).map((track) => track.key)).toEqual(["a"]);
  });

  it("solo en Android, con conexión y sin ahorro de datos total", () => {
    const base = { android: true, online: true, backend: "https://x.example", dataSaver: "off" };
    expect(shouldPrefetchVisible(base)).toBe(true);
    expect(shouldPrefetchVisible({ ...base, dataSaver: "cellular" })).toBe(true);
    expect(shouldPrefetchVisible({ ...base, dataSaver: "always" })).toBe(false);
    expect(shouldPrefetchVisible({ ...base, android: false })).toBe(false);
    expect(shouldPrefetchVisible({ ...base, online: false })).toBe(false);
    expect(shouldPrefetchVisible({ ...base, backend: "" })).toBe(false);
  });
  it("al apoyar el dedo pide la canción una vez y no la repite enseguida", () => {
    const now = 1_000_000;
    expect(shouldPrefetchTouch("k1", new Map(), now)).toBe(true);
    expect(shouldPrefetchTouch("k1", new Map([["k1", now - 1_000]]), now)).toBe(false);
    expect(shouldPrefetchTouch("k1", new Map([["k1", now - TOUCH_REPEAT_MS]]), now)).toBe(true);
    expect(shouldPrefetchTouch("", new Map(), now)).toBe(false);
  });
});
