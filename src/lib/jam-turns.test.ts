import { describe, expect, it } from "vitest";
import { nextTurnRequest, turnStillPending } from "@/lib/jam-turns";

describe("turnos del Jam", () => {
  const requests = [
    { id: "a1", byName: "Ana" },
    { id: "a2", byName: "Ana" },
    { id: "b1", byName: "Beto" },
  ];
  it("da un turno a cada persona por ronda, en orden", () => {
    expect(nextTurnRequest(requests, new Set())).toEqual({ request: requests[0], newRound: false });
    expect(nextTurnRequest(requests, new Set(["Ana"]))).toEqual({ request: requests[2], newRound: false });
  });
  it("empieza una ronda nueva cuando todos ya tuvieron turno", () => {
    expect(nextTurnRequest(requests, new Set(["Ana", "Beto"]))).toEqual({ request: requests[0], newRound: true });
    expect(nextTurnRequest([], new Set())).toBeNull();
  });
  it("espera a que suene la canción del turno anterior", () => {
    expect(turnStillPending("k1", ["k0", "k1"])).toBe(true);
    expect(turnStillPending("k1", ["k2"])).toBe(false);
    expect(turnStillPending(null, ["k1"])).toBe(false);
  });
});
