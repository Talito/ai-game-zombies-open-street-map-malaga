// Turns a Poly Haven sky (.hdr, CC0) into the two small pictures the game loads:
//   sky-dusk.png      the upper half of the sky in eight bits, sun in the middle column
//   sky-dusk-hdr.png  for each place, how many stops brighter the real sky is (0..8 stops over 0..255)
// The shader gets the real brightness back as  colour² × 1.8 × 2^(stops).  The scheme is Volta's (github.com/jcllobet/volta, MIT).
//
//   node tools/sky/build.mjs qwantani_sunset_puresky_1k.hdr models/
//   sips -s format jpeg -s formatOptions 82 models/sky-dusk.png --out models/sky-dusk.jpg   (macOS; any converter will do)
import {readFileSync, writeFileSync} from 'node:fs';
import {deflateSync, crc32} from 'node:zlib';

const [src, out = '.'] = process.argv.slice(2);
const buf = readFileSync(src);

// ---- Radiance .hdr, run-length coded RGBE
let p = 0, line = '';
const next = () => { let s = ''; while (buf[p] !== 10) s += String.fromCharCode(buf[p++]); p++; return s; };
while ((line = next()) !== '');
const m = /-Y (\d+) \+X (\d+)/.exec(next()), H = +m[1], W = +m[2];
const img = new Float32Array(W * H * 3), row = new Uint8Array(W * 4);
for (let y = 0; y < H; y++) {
  if (buf[p] !== 2 || buf[p + 1] !== 2) throw new Error('only run-length coded files are read');
  p += 4;
  for (let c = 0; c < 4; c++) for (let x = 0; x < W;) {
    let n = buf[p++];
    if (n > 128) { n -= 128; const v = buf[p++]; while (n--) row[x++ * 4 + c] = v; } else while (n--) row[x++ * 4 + c] = buf[p++];
  }
  for (let x = 0; x < W; x++) { const e = row[x * 4 + 3], f = e ? Math.pow(2, e - 136) : 0; for (let c = 0; c < 3; c++) img[(y * W + x) * 3 + c] = row[x * 4 + c] * f; }
}

// ---- upper half only, turned so the brightest column (the sun) is in the middle
const h = H / 2, lum = i => .2126 * img[i] + .7152 * img[i + 1] + .0722 * img[i + 2];
let best = 0, bx = 0;
for (let x = 0; x < W; x++) { let s = 0; for (let y = 0; y < h; y++) s += lum((y * W + x) * 3); if (s > best) { best = s; bx = x; } }
const sky = new Float32Array(W * h * 3);
for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) { const sx = (x + bx - W / 2 + W) % W; for (let c = 0; c < 3; c++) sky[(y * W + x) * 3 + c] = img[(y * W + sx) * 3 + c]; }

// ---- stops: a small map (a quarter of the size), the brightest of each block, then blurred so it has no edges
const w4 = W / 4, h4 = h / 4, st = new Float32Array(w4 * h4);
for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) { let mx = 0;
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const k = ((y * 4 + j) * W + x * 4 + i) * 3; mx = Math.max(mx, sky[k], sky[k + 1], sky[k + 2]); }
  st[y * w4 + x] = Math.min(8, Math.max(0, Math.log2(mx / 1.8))); }
for (let pass = 0; pass < 2; pass++) { const t = st.slice();   // a widening maximum, then a blur: the stops must never be less than a pixel needs
  for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) { let mx = 0, s = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const yy = Math.min(h4 - 1, Math.max(0, y + j)), v = t[yy * w4 + (x + i + w4) % w4]; mx = Math.max(mx, v); s += v; n++; }
    st[y * w4 + x] = pass ? s / n : mx; } }
const st8 = new Uint8Array(w4 * h4); for (let i = 0; i < st.length; i++) st8[i] = Math.min(255, Math.ceil(st[i] / 8 * 255) + 2);
const stopsAt = (x, y) => { const fx = (x + .5) / 4 - .5, fy = Math.min(h4 - 1, Math.max(0, (y + .5) / 4 - .5)), x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, y1 = Math.min(h4 - 1, y0 + 1);
  const g = (xx, yy) => st8[yy * w4 + (xx + w4) % w4] / 255 * 8; return (g(x0, y0) * (1 - ax) + g(x0 + 1, y0) * ax) * (1 - ay) + (g(x0, y1) * (1 - ax) + g(x0 + 1, y1) * ax) * ay; };

// ---- colour: what is left once the stops are taken out, square-rooted to spend the eight bits where the eye looks
const col = new Uint8Array(W * h * 3);
for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) { const k = 1.8 * Math.pow(2, stopsAt(x, y)); for (let c = 0; c < 3; c++) col[(y * W + x) * 3 + c] = Math.round(255 * Math.sqrt(Math.min(1, sky[(y * W + x) * 3 + c] / k))); }

// ---- PNG
const chunk = (tag, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(tag, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)) >>> 0, 8 + data.length); return b; };
const png = (file, w, hh, ch, px) => { const raw = Buffer.alloc((w * ch + 1) * hh); for (let y = 0; y < hh; y++) Buffer.from(px.buffer, y * w * ch, w * ch).copy(raw, y * (w * ch + 1) + 1);
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(hh, 4); head[8] = 8; head[9] = ch === 3 ? 2 : 0;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, {level: 9})), chunk('IEND', Buffer.alloc(0))])); };
png(out + '/sky-dusk.png', W, h, 3, col);
png(out + '/sky-dusk-hdr.png', w4, h4, 1, st8);
const mean = [0, 0, 0]; for (let i = 0; i < sky.length; i++) mean[i % 3] += sky[i] / (W * h);
console.log(`${W}x${h}, sun column ${bx} of ${W}, mean sky ${mean.map(v => v.toFixed(3))}, brightest ${Math.max(...st).toFixed(1)} stops`);
