import { describe, expect, it } from "vitest";
import { formatRemaining, initialFocus, startFocus, tickFocus } from "@/lib/lab/focus";

describe("modo concentración", () => {
  it("alterna concentración y descanso y cuenta los bloques del día", () => {
    const t0 = new Date(2026, 11, 16, 9, 0).getTime();
    let state = startFocus(initialFocus(t0), t0);
    expect(state.phase).toBe("focus");
    expect(tickFocus(state, t0 + 60_000).changed).toBeNull();
    const toBreak = tickFocus(state, t0 + 25 * 60_000);
    expect(toBreak.changed).toBe("toBreak");
    expect(toBreak.state.today).toBe(1);
    state = toBreak.state;
    const back = tickFocus(state, state.endsAt);
    expect(back.changed).toBe("toFocus");
    expect(back.state.endsAt).toBe(state.endsAt + 25 * 60_000);
  });

  it("muestra el tiempo restante en minutos y segundos", () => {
    expect(formatRemaining(25 * 60_000)).toBe("25:00");
    expect(formatRemaining(61_500)).toBe("1:02");
  });
});
