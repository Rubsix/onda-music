import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrefetchBatcher } from "@/lib/prefetch-batcher";
import type { Track } from "@/lib/types";
const track = (key: string) => ({ key, title: key } as Track);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
describe("precarga nativa acotada", () => {
  it("agrupa duplicados y conserva solo las primeras tres filas", async () => {
    const send = vi.fn().mockResolvedValue(undefined); const batch = createPrefetchBatcher(send);
    for (const key of ["1", "1", "2", "3", "4", "5"]) batch.add(track(key));
    expect(send).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(180);
    expect(send).toHaveBeenCalledTimes(1); expect(send.mock.calls[0][0].map((t: Track) => t.key)).toEqual(["1", "2", "3"]);
  });
  it("limpia el lote al cerrar la vista y vuelve a funcionar bajo StrictMode", async () => {
    const send = vi.fn().mockResolvedValue(undefined); const batch = createPrefetchBatcher(send);
    batch.add(track("old")); batch.cancel(); await vi.advanceTimersByTimeAsync(200); expect(send).not.toHaveBeenCalled();
    batch.add(track("new")); await vi.advanceTimersByTimeAsync(200); expect(send).toHaveBeenCalledWith([track("new")]);
  });
  it("un fallo de precarga no produce un rechazo sin manejar", async () => {
    const send = vi.fn().mockRejectedValue(new Error("test only")); const batch = createPrefetchBatcher(send);
    batch.add(track("1")); await vi.advanceTimersByTimeAsync(200); expect(send).toHaveBeenCalledTimes(1);
  });
});
