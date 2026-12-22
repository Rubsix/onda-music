import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeMocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  writeFile: vi.fn(),
  share: vi.fn(),
  android: vi.fn(() => false),
  shareImage: vi.fn(),
  saveImage: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: nativeMocks.isNativePlatform },
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Filesystem: { writeFile: nativeMocks.writeFile },
}));
vi.mock("@capacitor/share", () => ({ Share: { share: nativeMocks.share } }));
vi.mock("@/lib/native", () => ({
  isAndroid: nativeMocks.android,
  Onda: { shareImage: nativeMocks.shareImage, saveImage: nativeMocks.saveImage },
}));

import { savePngImage, sharePngImage } from "@/lib/share-image";

const options = {
  fileName: "onda-wrapped:2026.png",
  title: "ONDA Wrapped · 2026",
  text: "Mi año en música",
};

describe("sharePngImage", () => {
  beforeEach(() => {
    nativeMocks.isNativePlatform.mockReturnValue(false);
    nativeMocks.writeFile.mockReset().mockResolvedValue({ uri: "file:///cache/share/card.png" });
    nativeMocks.share.mockReset().mockResolvedValue({});
    nativeMocks.android.mockReturnValue(false);
    nativeMocks.shareImage.mockReset().mockResolvedValue(undefined);
    nativeMocks.saveImage.mockReset().mockResolvedValue({ saved: true });
  });

  it("en Android usa el selector nativo de ONDA (el WebView no tiene Web Share)", async () => {
    nativeMocks.android.mockReturnValue(true);
    nativeMocks.isNativePlatform.mockReturnValue(true);
    const result = await sharePngImage(new Blob(["PNG"], { type: "image/png" }), options);
    expect(result).toBe("shared");
    expect(nativeMocks.shareImage).toHaveBeenCalledWith({ base64: "UE5H", text: options.text, title: options.title });
    expect(nativeMocks.share).not.toHaveBeenCalled();
  });

  it("en Android guarda en la galería y, si no se puede, abre compartir", async () => {
    nativeMocks.android.mockReturnValue(true);
    nativeMocks.isNativePlatform.mockReturnValue(true);
    expect(await savePngImage(new Blob(["PNG"], { type: "image/png" }), options)).toBe("saved");
    expect(nativeMocks.saveImage).toHaveBeenCalledWith({ base64: "UE5H", fileName: "onda-wrapped-2026.png" });
    nativeMocks.saveImage.mockResolvedValue({ saved: false, unsupported: true });
    expect(await savePngImage(new Blob(["PNG"], { type: "image/png" }), options)).toBe("shared");
    expect(nativeMocks.shareImage).toHaveBeenCalled();
  });

  it("writes the PNG into the native cache and opens the file share sheet", async () => {
    nativeMocks.isNativePlatform.mockReturnValue(true);
    const result = await sharePngImage(new Blob(["PNG"], { type: "image/png" }), options);

    expect(result).toBe("shared");
    expect(nativeMocks.writeFile).toHaveBeenCalledWith({
      path: "share/onda-wrapped-2026.png",
      data: "UE5H",
      directory: "CACHE",
      recursive: true,
    });
    expect(nativeMocks.share).toHaveBeenCalledWith({
      title: options.title,
      text: options.text,
      files: ["file:///cache/share/card.png"],
      dialogTitle: options.title,
    });
  });

  it("uses Web Share for image files when the browser supports it", async () => {
    const webShare = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: webShare });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });

    const result = await sharePngImage(new Blob(["PNG"], { type: "image/png" }), options);

    expect(result).toBe("shared");
    expect(webShare).toHaveBeenCalledOnce();
    expect(webShare.mock.calls[0][0]).toMatchObject({
      title: options.title,
      text: options.text,
      files: [expect.objectContaining({ name: "onda-wrapped-2026.png", type: "image/png" })],
    });
    expect(nativeMocks.writeFile).not.toHaveBeenCalled();
  });
});
