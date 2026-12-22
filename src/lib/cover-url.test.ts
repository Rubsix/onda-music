import { describe, expect, it } from "vitest";
import { coverUrl } from "./cover-url";

const hash = "2a038d3bf875d23e4aeaa84e";

describe("coverUrl", () => {
  it("sube álbumes de Spotify de 64 o 300 px a 640", () => {
    expect(coverUrl(`https://i.scdn.co/image/ab67616d00004851${hash}`, 640)).toBe(`https://i.scdn.co/image/ab67616d0000b273${hash}`);
    expect(coverUrl(`https://i.scdn.co/image/ab67616d00001e02${hash}`, 640)).toBe(`https://i.scdn.co/image/ab67616d0000b273${hash}`);
    expect(coverUrl(`https://i.scdn.co/image/ab67616d00004851${hash}`, 300)).toBe(`https://i.scdn.co/image/ab67616d00001e02${hash}`);
  });

  it("no baja una portada que ya es grande", () => {
    const big = `https://i.scdn.co/image/ab67616d0000b273${hash}`;
    expect(coverUrl(big, 300)).toBe(big);
  });

  it("sube artistas y mosaicos de playlist", () => {
    expect(coverUrl(`https://i.scdn.co/image/ab6761610000f178${hash}`, 640)).toBe(`https://i.scdn.co/image/ab6761610000e5eb${hash}`);
    expect(coverUrl(`https://mosaic.scdn.co/60/ab67616d0000${hash}`, 640)).toBe(`https://mosaic.scdn.co/640/ab67616d0000${hash}`);
  });

  it("sube miniaturas de Google y YouTube", () => {
    expect(coverUrl("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj", 640)).toBe("https://lh3.googleusercontent.com/abc=w640-h640-l90-rj");
    expect(coverUrl("https://yt3.ggpht.com/abc=s88-c-k", 300)).toBe("https://yt3.ggpht.com/abc=s300-c-k");
    expect(coverUrl("https://i.ytimg.com/vi/x/mqdefault.jpg", 640)).toBe("https://i.ytimg.com/vi/x/hqdefault.jpg");
  });

  it("deja igual lo que no reconoce", () => {
    expect(coverUrl("data:image/jpeg;base64,AAAA", 640)).toBe("data:image/jpeg;base64,AAAA");
    expect(coverUrl("https://i.scdn.co/image/ab67706c0000da84abc", 640)).toBe("https://i.scdn.co/image/ab67706c0000da84abc");
    expect(coverUrl(null)).toBeNull();
  });
});
