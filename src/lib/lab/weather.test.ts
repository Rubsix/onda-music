import { describe, expect, it } from "vitest";
import { weatherMood } from "@/lib/lab/weather";

describe("música según el clima", () => {
  it("elige el ambiente por el código del clima, la hora y la temperatura", () => {
    expect(weatherMood(63, true, 15).id).toBe("lluvia");
    expect(weatherMood(95, true, 20).id).toBe("tormenta");
    for (const code of [71, 77, 85, 86]) expect(weatherMood(code, true, 0).id).toBe("nieve");
    expect(weatherMood(0, true, 22).id).toBe("sol");
    expect(weatherMood(0, false, 18).id).toBe("noche");
    expect(weatherMood(2, true, 31).id).toBe("calor");
    expect(weatherMood(3, true, 8).id).toBe("frio");
    expect(weatherMood(3, true, 18).id).toBe("nublado");
  });
});
