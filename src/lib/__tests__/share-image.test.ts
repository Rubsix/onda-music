import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeMocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  writeFile: vi.fn(),
  share: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: nativeMocks.isNativePlatform },
}));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Cache: "CACHE" },
  Filesystem: { writeFile: nativeMocks.writeFile },
}));
vi.mock("@capacitor/share", () => ({ Share: { share: nativeMocks.share } }));

import { sharePngImage } from "@/lib/share-image";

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
