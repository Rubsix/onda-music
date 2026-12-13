import { describe, expect, it } from "vitest";
import {
  JAM_POSITION_DRIFT_THRESHOLD_MS,
  JAM_POSITION_SEEK_COOLDOWN_MS,
  shouldHardSyncJamPosition,
} from "@/lib/jam-playback-sync";

describe("Jam position correction", () => {
  it("does not seek for ordinary network/timer jitter", () => {
    expect(shouldHardSyncJamPosition(10_000, 10_000 + JAM_POSITION_DRIFT_THRESHOLD_MS, false, 0, 10_000)).toBe(false);
  });

  it("waits until playback has buffered before correcting position", () => {
    expect(shouldHardSyncJamPosition(1_000, 9_000, true, 0, 10_000)).toBe(false);
  });

  it("corrects material drift once, then enforces a cooldown", () => {
    expect(shouldHardSyncJamPosition(1_000, 7_000, false, 0, 10_000)).toBe(true);
    expect(shouldHardSyncJamPosition(1_000, 9_000, false, 10_000, 10_000 + JAM_POSITION_SEEK_COOLDOWN_MS - 1)).toBe(false);
    expect(shouldHardSyncJamPosition(1_000, 9_000, false, 10_000, 10_000 + JAM_POSITION_SEEK_COOLDOWN_MS)).toBe(true);
  });

  it("ignores invalid positions", () => {
    expect(shouldHardSyncJamPosition(Number.NaN, 8_000, false, 0, 10_000)).toBe(false);
  });
});
