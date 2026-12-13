import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "..", "android/app/src/main/java/app/onda/music/OndaWidgetProvider.java"), "utf8");

describe("widget de reproducción sin trabajo redundante", () => {
  it("omite actualizaciones repetidas mientras no cambie canción, estado ni me gusta", () => {
    expect(source).toContain("if (signature.equals(lastWidgetSignature)) return;");
    expect(source).toContain("lastWidgetSignature = signature;");
  });

  it("decodifica la portada una vez y envía una imagen de tamaño acotado", () => {
    expect(source).toContain("if (mediaId.equals(lastArtworkMediaId)");
    expect(source).toContain("final int size = 256;");
    expect(source).toContain("Bitmap art = artwork(mediaId, meta.artworkData);");
  });
});
