import { beforeEach, describe, expect, it } from "vitest";
import { getYouTubeMode, setYouTubeMode } from "@/lib/youtube-mode";

beforeEach(() => {
  localStorage.clear();
});

describe("preferencia Modo YouTube", () => {
  it("está desactivada por defecto y persiste al activarla", () => {
    expect(getYouTubeMode()).toBe(false);
    setYouTubeMode(true);
    expect(getYouTubeMode()).toBe(true);
    expect(localStorage.getItem("onda.youtube-mode.v1")).toBe("enabled");
  });

  it("se puede volver al modo Spotify y limpia la preferencia guardada", () => {
    setYouTubeMode(true);
    setYouTubeMode(false);
    expect(getYouTubeMode()).toBe(false);
    expect(localStorage.getItem("onda.youtube-mode.v1")).toBeNull();
  });
});
