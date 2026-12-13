import { describe, expect, it } from "vitest";
import { extractSpDc } from "@/components/Login";

describe("credencial completa de Spotify en Android", () => {
  it("acepta el valor sp_dc sin envolver", () => {
    expect(extractSpDc("AQB-session-value")).toBe("AQB-session-value");
  });

  it("extrae sp_dc de una cadena de cookies", () => {
    expect(extractSpDc("other=1; sp_dc=AQB-session-value; sp_key=private-key"))
      .toBe("AQB-session-value");
  });

  it("extrae sp_dc de cookies exportadas en JSON", () => {
    expect(extractSpDc(JSON.stringify([
      { name: "other", value: "1" },
      { name: "sp_dc", value: "AQB-session-value" },
    ]))).toBe("AQB-session-value");
  });
});
