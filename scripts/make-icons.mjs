// Genera los PNG de la PWA con puro Node (sin dependencias).
import { deflateSync } from "zlib";
import { mkdirSync, writeFileSync } from "fs";

function crc32(buf) {
  let t = crc32.t;
  if (!t) {
    t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c;
    }
    crc32.t = t;
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = t[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Anillo verde sobre fondo oscuro. fullBleed = cuadrado opaco (maskable).
function ring(size, { rOuter = 0.36, thick = 0.13, rounded = 0.22, fullBleed = false }) {
  const bg = [10, 14, 12];
  const fg = [29, 185, 84];
  const px = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const rr = size * rounded;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bgA = 1;
      if (!fullBleed) {
        const dx = Math.max(Math.abs(x + 0.5 - c) - (c - rr), 0);
        const dy = Math.max(Math.abs(y + 0.5 - c) - (c - rr), 0);
        bgA = 1 - smooth(rr - 1, rr, Math.hypot(dx, dy));
      }
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c) / size;
      const m = smooth(rOuter - thick - 0.004, rOuter - thick + 0.004, d) * (1 - smooth(rOuter - 0.004, rOuter + 0.004, d));
      const i = (y * size + x) * 4;
      px[i] = Math.round(fg[0] * m + bg[0] * (1 - m));
      px[i + 1] = Math.round(fg[1] * m + bg[1] * (1 - m));
      px[i + 2] = Math.round(fg[2] * m + bg[2] * (1 - m));
      px[i + 3] = Math.round(255 * bgA);
    }
  }
  return px;
}
mkdirSync("public/icons", { recursive: true });
const jobs = [
  ["public/icons/icon-192.png", 192, {}],
  ["public/icons/icon-512.png", 512, {}],
  ["public/icons/apple-180.png", 180, {}],
  ["public/icons/maskable-512.png", 512, { fullBleed: true, rOuter: 0.28, thick: 0.1 }],
];
for (const [path, size, opt] of jobs) {
  writeFileSync(path, png(size, size, ring(size, opt)));
  console.log("ok", path);
}
