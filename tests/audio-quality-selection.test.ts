import { describe, expect, it } from "vitest";
import { pickAudio } from "@/lib/innertube";
import { pickPipedAudio } from "@/lib/piped";

const streams = [
  { url: "https://audio.example/low", mimeType: "audio/webm; codecs=opus", bitrate: 64_000 },
  { url: "https://audio.example/standard", mimeType: "audio/mp4; codecs=mp4a.40.2", bitrate: 128_000 },
  { url: "https://audio.example/high", mimeType: "audio/webm; codecs=opus", bitrate: 160_000 },
];

describe("selección de streams reales", () => {
  it("aplica calidad a los streams Piped y no convierte formatos", () => {
    expect(pickPipedAudio({ audioStreams: streams }, "low")?.url).toBe(streams[0].url);
    expect(pickPipedAudio({ audioStreams: streams }, "standard")?.url).toBe(streams[1].url);
    expect(pickPipedAudio({ audioStreams: streams }, "high")?.url).toBe(streams[2].url);
  });

  it("aplica la misma selección a los formatos Innertube", () => {
    const data = {
      playabilityStatus: { status: "OK" },
      streamingData: { adaptiveFormats: streams },
    };
    expect(pickAudio(data, "low").audio?.url).toBe(streams[0].url);
    expect(pickAudio(data, "standard").audio?.url).toBe(streams[1].url);
    expect(pickAudio(data, "high").audio?.url).toBe(streams[2].url);
  });

  it("conserva la selección histórica del playback cuando no se envía calidad", () => {
    expect(pickPipedAudio({ audioStreams: streams })?.url).toBe(streams[1].url);
    const data = { playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: streams } };
    expect(pickAudio(data).audio?.url).toBe(streams[1].url);
  });

  it("no etiqueta ni selecciona FLAC si el proveedor no devuelve un stream lossless", () => {
    expect(pickPipedAudio({ audioStreams: streams }, "flac")).toBeNull();
    expect(pickAudio({ playabilityStatus: { status: "OK" }, streamingData: { adaptiveFormats: streams } }, "flac").audio).toBeNull();
  });
});
