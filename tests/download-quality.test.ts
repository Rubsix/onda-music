// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  isLosslessStream,
  selectQualityStream,
  setDownloadQuality,
  getDownloadQuality,
} from "@/lib/download-quality";

const streams = [
  { bitrate: 64_000, mimeType: "audio/webm; codecs=opus" },
  { bitrate: 128_000, mimeType: "audio/mp4; codecs=mp4a.40.2" },
  { bitrate: 160_000, mimeType: "audio/webm; codecs=opus" },
  { bitrate: 500_000, mimeType: "audio/flac" },
];

describe("calidad de descargas", () => {
  it("elige el menor bitrate disponible para Bajo", () => {
    expect(selectQualityStream(streams, "low")?.bitrate).toBe(64_000);
  });

  it("elige el stream más cercano a 128 kb/s para Estándar", () => {
    expect(selectQualityStream(streams, "standard")?.bitrate).toBe(128_000);
  });

  it("elige el mayor stream con pérdida para Alto y no presenta FLAC como opción normal", () => {
    expect(selectQualityStream(streams, "high")?.bitrate).toBe(160_000);
  });

  it("solo selecciona FLAC cuando la petición es explícita y hay un stream lossless real", () => {
    expect(selectQualityStream(streams, "flac")?.mimeType).toBe("audio/flac");
    expect(selectQualityStream(streams.slice(0, 3), "flac")).toBeNull();
    expect(isLosslessStream({ mimeType: "audio/ogg; codecs=flac" })).toBe(true);
  });

  it("persiste Bajo/Estándar/Alto, pero rechaza la selección FLAC", () => {
    localStorage.clear();
    expect(setDownloadQuality("low")).toBe(true);
    expect(getDownloadQuality()).toBe("low");
    expect(setDownloadQuality("flac")).toBe(false);
    expect(getDownloadQuality()).toBe("low");
  });
});
