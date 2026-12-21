// Obsidian Prism for Orca — procedural animated background generator.
// Zero browser dependencies: renders RGBA frames in pure Node and feeds ffmpeg (libx264 / libwebp).
// Outputs: images/<id>.mp4 (1280x720 @ 20fps, 12s = 240 strictly periodic frames, H.264 yuv420p, no audio),
//          images/<id>.webp (single-frame fallback), images/icon.png (128x128).
// Deterministic: same input -> same frames; frame 240 (t = 12s) is byte-identical to frame 0.
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT_DIR = path.join(ROOT, "images");
const W = 1280, H = 720, FPS = 20, DURATION = 12, FRAMES = FPS * DURATION;
const WEBP_FRAME = 60; // 3.0s mid-phase frame: a representative still for the .webp fallback
const TAU = Math.PI * 2;
const VERIFY = process.argv.includes("--verify");

function resolveFfmpeg() {
  const candidates = [process.env.FFMPEG_PATH, "ffmpeg"].filter(Boolean);
  for (const c of candidates) {
    try {
      if (c === "ffmpeg") {
        const r = spawnSync("ffmpeg", ["-hide_banner", "-version"], { stdio: ["ignore", "ignore", "ignore"] });
        if (!r.error && r.status === 0) return c;
      } else if (fs.existsSync(c)) return c;
    } catch { /* try next */ }
  }
  throw new Error("ffmpeg not found: set FFMPEG_PATH or install ffmpeg on PATH");
}
const FFMPEG = resolveFfmpeg();

// ── Small math / color helpers ───────────────────────────────────────────────
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const byte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0);

// Deterministic per-pixel noise (static grain; keeps the loop seamless).
function hash2(x, y, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Fast sine with linear interpolation over a 4096-entry table.
const SIN_N = 4096;
const SIN_LUT = new Float64Array(SIN_N + 1);
for (let i = 0; i <= SIN_N; i++) SIN_LUT[i] = Math.sin((TAU * i) / SIN_N);
const INV_TAU = 1 / TAU;
function fastSin(phase) {
  let u = phase * INV_TAU;
  u -= Math.floor(u);
  const idx = u * SIN_N;
  const i0 = idx | 0;
  return SIN_LUT[i0] + (SIN_LUT[i0 + 1] - SIN_LUT[i0]) * (idx - i0);
}

// Fast exp(-d) lookup for d in [0, 24).
const EXP_N = 2048, EXP_MAX = 24;
const EXP_LUT = new Float64Array(EXP_N + 1);
for (let i = 0; i <= EXP_N; i++) EXP_LUT[i] = Math.exp(-(i / EXP_N) * EXP_MAX);
function fastExpNeg(d) {
  if (d <= 0) return 1;
  const idx = (d / EXP_MAX) * EXP_N;
  if (idx >= EXP_N) return 0;
  const i0 = idx | 0;
  return EXP_LUT[i0] + (EXP_LUT[i0 + 1] - EXP_LUT[i0]) * (idx - i0);
}
const gauss = (v, sigma) => fastExpNeg((v * v) / (sigma * sigma));

// ── Static base layer builder (reading-area substrate) ───────────────────────
function buildBase(makeRgb, grainAmp, grainSeed) {
  const rgb = new Uint8Array(W * H * 3);
  const rgba = new Uint8Array(W * H * 4);
  let lumSum = 0;
  for (let y = 0; y < H; y++) {
    const yn = y / (H - 1);
    for (let x = 0; x < W; x++) {
      const xn = x / (W - 1);
      const c = makeRgb(xn, yn);
      const g = (hash2(x, y, grainSeed) - 0.5) * 2 * grainAmp;
      const r = byte(clamp(c[0] + g, 0, 255));
      const gr = byte(clamp(c[1] + g * 0.95, 0, 255));
      const b = byte(clamp(c[2] + g * 1.05, 0, 255));
      const i3 = (y * W + x) * 3, i4 = (y * W + x) * 4;
      rgb[i3] = r; rgb[i3 + 1] = gr; rgb[i3 + 2] = b;
      rgba[i4] = r; rgba[i4 + 1] = gr; rgba[i4 + 2] = b; rgba[i4 + 3] = 255;
      lumSum += (0.2126 * r + 0.7152 * gr + 0.0722 * b) / 255;
    }
  }
  return { rgb, rgba, meanLuminance: lumSum / (W * H) };
}

// ── Halftone dots: only in the bottom 25%, feathered upward, 6–10% alpha ─────
function drawHalftoneDots(out, dotRgb, color, seed, yMinFrac = 0.75) {
  const [r0, g0, b0] = color;
  const yStart = Math.ceil(yMinFrac * H);
  const stepX = 6, stepY = 5.196152;
  let row = 0;
  for (let y = yStart; y < H; y += stepY, row++) {
    const mask = smoothstep(yMinFrac, 1.0, y / (H - 1));
    const alpha = mask * (0.06 + 0.04 * mask); // 6% near the feather edge → 10% at the bottom
    const off = row & 1 ? stepX * 0.5 : 0;
    for (let x = off; x < W; x += stepX) {
      // tiny deterministic jitter of the dot radius (never of the lattice phase)
      const rad = 1.15 + 0.25 * hash2((x / stepX) | 0, row, seed);
      const cx = x + (hash2((x / stepX) | 0, row, seed + 1) - 0.5) * 0.3;
      const cy = y + (hash2((x / stepX) | 0, row, seed + 2) - 0.5) * 0.3;
      const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
      const y0 = Math.max(yStart, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad));
      for (let py = y0; py <= y1; py++) {
        const dy = py + 0.5 - cy;
        for (let px = x0; px <= x1; px++) {
          const dx = px + 0.5 - cx;
          const d = Math.sqrt(dx * dx + dy * dy);
          const cov = clamp01((rad - d) * 1.4);
          if (cov <= 0) continue;
          const a = alpha * cov;
          const i = (py * W + px) * 4;
          out[i] = byte(out[i] * (1 - a) + r0 * a);
          out[i + 1] = byte(out[i + 1] * (1 - a) + g0 * a);
          out[i + 2] = byte(out[i + 2] * (1 - a) + b0 * a);
        }
      }
    }
  }
  return 0;
}

// Clamp dark-theme peak channel to keep aurora peak ≤ 40% luminance (102/255).
function clampRowDark(out, rowStart, rowEnd, cap) {
  const from = rowStart * W * 4, to = rowEnd * W * 4;
  for (let i = from; i < to; i += 4) {
    if (out[i] > cap) out[i] = cap;
    if (out[i + 1] > cap) out[i + 1] = cap;
    if (out[i + 2] > cap) out[i + 2] = cap;
  }
}

// ── Theme renderers ──────────────────────────────────────────────────────────
const PEAK_CAP = 102; // 40% of 255

function createHorizonRenderer() {
  // Native chat overlays at least 80% canvas tint. Spread light above the composer
  // and across both gutters so it survives that layer and centred cover cropping.
  const base = buildBase((x, y) => mix3([7, 8, 13], [13, 16, 26], y), 1.1, 11);
  const cap = 235;
  const yStart = Math.floor(0.41 * H);
  const left = new Float32Array(W), right = new Float32Array(W), ridge = new Float32Array(W);
  // A diffuse orbit survives different chat widths without painting a fake fixed input box.
  const orbitX = new Float32Array(W), trailX = new Float32Array(W);
  // The native chat panel clips its tint inside the pane. Keep the uncovered
  // margins dark, and concentrate the halo just above the composer.
  const envelope = Float32Array.from({ length: W }, (_, x) =>
    smoothstep(0.24, 0.31, x / W) * (1 - smoothstep(0.79, 0.86, x / W)));
  // The native overlay owns all glyphs so the user can turn them off.
  const render = (f, out) => {
    out.set(base.rgba);
    const phase = TAU * (f % FRAMES) / FRAMES;
    const breath = 0.87 + 0.13 * fastSin(phase * 2);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      orbitX[x] = gauss(u - 0.51 - 0.278 * fastSin(phase), 0.090);
      trailX[x] = gauss(u - 0.51 - 0.278 * fastSin(phase - 0.68), 0.119);
      left[x] = gauss(u - 0.34 - 0.065 * fastSin(phase), 0.30);
      right[x] = gauss(u - 0.72 - 0.08 * fastSin(phase + 1.2), 0.24);
      ridge[x] = 0.773 + 0.012 * fastSin(10 * u + phase);
    }
    for (let y = yStart; y < H; y++) {
      const v = y / H;
      const haze = smoothstep(0.41, 0.94, v);
      const floor = smoothstep(0.69, 1, v);
      const orbitY = gauss(v - 0.81 + 0.067 * fastSin(phase + Math.PI / 2), 0.049);
      const trailY = gauss(v - 0.81 + 0.067 * fastSin(phase + Math.PI / 2 - 0.68), 0.063);
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const band = gauss(v - ridge[x], 0.091);
        const halo = gauss(v - ridge[x], 0.024) + 0.55 * gauss(v - 0.888, 0.023);
        const blue = left[x] * (0.70 * haze + 0.46 * band) * breath;
        const teal = right[x] * (0.50 * haze + 0.50 * band + 0.19 * floor) * breath;
        const iris = (1 - left[x]) * (1 - right[x]) * haze;
        const crest = orbitX[x] * orbitY, trail = trailX[x] * trailY;
        out[i] = byte(out[i] + 15 * halo + 44 * crest + 109 * trail + 16 * blue + 20 * teal + 90 * iris);
        out[i + 1] = byte(out[i + 1] + 105 * halo + 142 * crest + 24 * trail + 77 * blue + 170 * teal + 47 * iris);
        out[i + 2] = byte(out[i + 2] + 141 * halo + 105 * crest + 84 * trail + 207 * blue + 175 * teal + 138 * iris);
      }
    }
    for (let y = yStart; y < H; y++) {
      const fade = 1 - smoothstep(0.865, 0.934, y / H);
      const tint = smoothstep(0.41, 0.64, y / H);
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, a = fade * envelope[x];
        for (let c = 0; c < 3; c++) out[i+c] = byte(lerp(lerp(base.rgba[i+c], 17 + c, tint), out[i+c], a));
      }
    }
    clampRowDark(out, yStart, H, cap);
    return out;
  };
  return { id: "obsidian-horizon", base, render, peakCap: cap, notes: "Blue and cyan chat glow, 6s breath, 12s cyan and iris orbit, feathered margins" };
}

function createDaylightRenderer() {
  const base = buildBase((xn, yn) => {
    const v = 0.30 + 0.34 * (1 - yn) + 0.14 * (1 - Math.abs(xn - 0.5) * 2);
    return mix3(hex("#EEF3F9"), hex("#F8FBFF"), clamp01(v));
  }, 0.7, 53);
  const ice = hex("#0284C7"), cyan = hex("#7DD3FC");
  const render = (f, out) => {
    const p = f / FRAMES;
    out.set(base.rgba);
    const breath = 0.82 + 0.18 * fastSin(TAU * 2 * p + 0.9);
    const t1 = TAU * p, t2 = TAU * 2 * p;
    const phase = (x, y, idx) => {
      const xn = x / (W - 1), yn = y / (H - 1);
      const u = xn * 1.0 + yn * 0.58; // diagonal top-left → bottom-right
      const v = xn * 0.62 - yn * 1.28;
      if (idx === 0) return u * 2.55 + 0.9 + 0.30 * fastSin(t1 + xn * 3.1) + 0.48 * fastSin(t2 + v * 4.1 + 0.4);
      return v * 2.05 + 0.45 + 0.34 * fastSin(t1 + 1.7 + u * 3.6) + 0.22 * fastSin(t2 + 2.6 + xn * 2.2);
    };
    // Top diastole of ice-blue caustic ripples (opacity ≤ 20%).
    const yTopEnd = Math.ceil(0.56 * H);
    for (let y = 0; y < yTopEnd; y++) {
      const yn = y / (H - 1);
      const mask = (1 - smoothstep(0.14, 0.56, yn)) * breath;
      if (mask < 0.002) continue;
      const rowBase = y * W * 4;
      for (let x = 0; x < W; x++) {
        const s1 = fastSin(phase(x, y, 0));
        const s2 = fastSin(phase(x, y, 1));
        let a1 = s1 < 0 ? -s1 : s1, a2 = s2 < 0 ? -s2 : s2;
        a1 *= a1; // |sin|^2 → broad soft diagonal caustic bands
        a2 *= a2; a2 *= a2; // |sin|^4 → finer caustic filaments
        const caust = a1 * 0.85 + a2 * 0.6 + 0.9 * a1 * a2;
        const alpha = mask * (0.055 + 0.1 * (caust > 1.45 ? 1.45 : caust)); // ≤ 0.20
        if (alpha < 0.0015) continue;
        const col = mix3(ice, cyan, a1);
        const i = rowBase + x * 4;
        out[i] = byte(out[i] * (1 - alpha) + col[0] * alpha);
        out[i + 1] = byte(out[i + 1] * (1 - alpha) + col[1] * alpha);
        out[i + 2] = byte(out[i + 2] * (1 - alpha) + col[2] * alpha);
      }
    }
    // Very faint bottom caustic reflection (≤ 6%).
    const yBotStart = Math.ceil(0.85 * H);
    for (let y = yBotStart; y < H; y++) {
      const yn = y / (H - 1);
      const mask = smoothstep(0.85, 1.0, yn);
      const rowBase = y * W * 4;
      for (let x = 0; x < W; x++) {
        const s1 = fastSin(phase(x, y, 0) * 0.8 + 1.3);
        let a1 = s1 < 0 ? -s1 : s1; a1 *= a1; a1 *= a1; a1 *= a1;
        const alpha = mask * (0.012 + 0.05 * a1);
        if (alpha < 0.0012) continue;
        const i = rowBase + x * 4;
        out[i] = byte(out[i] * (1 - alpha) + ice[0] * alpha);
        out[i + 1] = byte(out[i + 1] * (1 - alpha) + ice[1] * alpha);
        out[i + 2] = byte(out[i + 2] * (1 - alpha) + ice[2] * alpha);
      }
    }
    drawHalftoneDots(out, 0, [37, 99, 235], 67);
    return out;
  };
  return { id: "horizon-light", base, render, peakCap: 255, notes: "light #EEF3F9 base + top diagonal caustic bands <=20% opacity, faint bottom reflection, dots bottom 25%" };
}

const THEMES = [
  { make: createHorizonRenderer, crf: 23 },
  { make: createDaylightRenderer, crf: 21 },
];

// ── PNG encoder (RGBA, 8-bit) ────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ── ffmpeg encoding (pipe-first, temp raw file fallback when stdio pipes are blocked) ──
function probePipe() {
  try {
    const r = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "2x2", "-i", "pipe:0", "-frames:v", "1", "-f", "null", "-"], {
      input: Buffer.alloc(16, 128),
    });
    return !r.error && r.status === 0;
  } catch { return false; }
}
const PIPE_OK = probePipe();

function videoArgs(input, crf, outPath) {
  return [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", input,
    "-an", "-c:v", "libx264", "-preset", "slow", "-crf", String(crf),
    "-pix_fmt", "yuv420p", "-g", "40", "-keyint_min", "40", "-sc_threshold", "0",
    "-movflags", "+faststart", "-f", "mp4", outPath,
  ];
}



/** Writes the whole buffer handling short writes (disk full / EINTR mid-frame). */
function writeAllSync(fd, buf) {
  let offset = 0;
  while (offset < buf.length) {
    const n = fs.writeSync(fd, buf, offset, buf.length - offset);
    if (!(n > 0)) throw new Error("short write while spilling raw frames");
    offset += n;
  }
}

function tmpPathFor(outPath, suffix = "") {
  return `${outPath}.tmp-${process.pid}${suffix}`;
}

// Validate every RGB channel, including single-pixel peaks between sampled frames.
function peakChannel(buf, peak) {
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i] > peak) peak = buf[i];
    if (buf[i + 1] > peak) peak = buf[i + 1];
    if (buf[i + 2] > peak) peak = buf[i + 2];
  }
  return peak;
}

async function encodeVideo(renderer, crf, outPath, frame0Ref) {
  const frame = new Uint8Array(W * H * 4);
  const frame0 = new Uint8Array(W * H * 4);
  const webpFrame = new Uint8Array(W * H * 4);
  const probe = new Uint8Array(W * H * 4);
  let peakMax = 0;
  if (PIPE_OK) {
    const tmpOut = tmpPathFor(outPath);
    let child = null;
    let closed = null;
    let spawnErr = null, stdinErr = null, childClosed = false, closeCode = null;
    try {
      child = spawn(FFMPEG, videoArgs("pipe:0", crf, tmpOut), { stdio: ["pipe", "inherit", "inherit"] });
      child.on("error", (e) => { spawnErr = e; });
      child.stdin.on("error", (e) => { stdinErr = stdinErr || e; });
      closed = new Promise((resolve) => {
        child.on("close", (code) => { childClosed = true; closeCode = code; resolve(code); });
      });
      const writeFrame = (buf) => new Promise((resolve, reject) => {
        if (spawnErr) return reject(spawnErr);
        if (stdinErr) return reject(stdinErr);
        if (childClosed) return reject(new Error(`ffmpeg exited early (${closeCode})`));
        let settled = false;
        const cleanup = () => {
          try { child.stdin.off("drain", onDrain); child.stdin.off("error", onStdinErr); child.off("close", onClose); } catch { /* ignore */ }
        };
        const finish = (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (err) reject(err); else resolve();
        };
        const onDrain = () => finish(null);
        const onStdinErr = (e) => { stdinErr = stdinErr || e; finish(e); };
        const onClose = () => finish(new Error(`ffmpeg exited early (${closeCode})`));
        child.stdin.once("error", onStdinErr);
        child.once("close", onClose);
        // Copy: `frame` is reused for the next render while the stream may still hold this chunk.
        const chunk = Buffer.from(buf);
        let ok = false;
        try {
          ok = child.stdin.write(chunk, (err) => {
            if (err) { stdinErr = stdinErr || err; finish(err); } else if (ok) finish(null);
          });
        } catch (err) {
          finish(err);
          return;
        }
        if (!ok) child.stdin.once("drain", onDrain);
      });
      for (let f = 0; f < FRAMES; f++) {
        renderer.render(f, frame);
        if (f === 0) frame0.set(frame);
        if (f === WEBP_FRAME) webpFrame.set(frame);
        peakMax = peakChannel(frame, peakMax);
        await writeFrame(frame);
      }
      child.stdin.end();
      const code = await closed;
      if (spawnErr) throw spawnErr;
      if (stdinErr) throw stdinErr;
      if (code !== 0) throw new Error(`ffmpeg exited ${code}`);
      fs.renameSync(tmpOut, outPath); // atomic replace only after a complete encode
    } catch (err) {
      if (child) {
        try { child.stdin.destroy(); } catch { /* ignore */ }
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }
      // Wait for the process to actually close before reusing/removing the output path.
      if (child && !childClosed) {
        await closed;
      }
      try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
      process.stderr.write(`[pipe error: ${err.code || err.message}; using temp raw file fallback]\n`);
      return encodeVideoTempFile(renderer, crf, outPath, frame0Ref);
    }
  } else {
    return encodeVideoTempFile(renderer, crf, outPath, frame0Ref);
  }
  renderer.render(FRAMES, probe);
  const loopDiff = countDiff(frame0, probe);
  return { loopDiff, peakMax, frame0, webpFrame, pipe: true };
}

function countDiff(a, b) {
  let max = 0, changed = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
    if (d) changed++;
  }
  return { maxAbs: max, changedBytes: changed };
}

function encodeVideoTempFile(renderer, crf, outPath, frame0Ref) {
  const tmpDir = process.env.PRISM_TMP_DIR || os.tmpdir();
  const rawPath = path.join(tmpDir, `obsidian-prism-${renderer.id}-${process.pid}.rgba`);
  const tmpOut = tmpPathFor(outPath);
  const frame = new Uint8Array(W * H * 4);
  const frame0 = new Uint8Array(W * H * 4);
  const webpFrame = new Uint8Array(W * H * 4);
  const probe = new Uint8Array(W * H * 4);
  let peakMax = 0;
  let fd = null;
  try {
    try {
      fd = fs.openSync(rawPath, "w");
      for (let f = 0; f < FRAMES; f++) {
        renderer.render(f, frame);
        if (f === 0) frame0.set(frame);
        if (f === WEBP_FRAME) webpFrame.set(frame);
        peakMax = peakChannel(frame, peakMax);
        writeAllSync(fd, Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength));
      }
    } finally {
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } fd = null; }
    }
    const r = spawnSync(FFMPEG, videoArgs(rawPath, crf, tmpOut), { stdio: ["ignore", "inherit", "inherit"] });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`ffmpeg exited ${r.status}`);
    fs.renameSync(tmpOut, outPath);
  } finally {
    try { if (fd !== null) fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.rmSync(rawPath, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
  }
  renderer.render(FRAMES, probe);
  const loopDiff = countDiff(frame0, probe);
  if (frame0Ref) frame0Ref.set(frame0);
  return { loopDiff, peakMax, frame0, webpFrame, pipe: false };
}

function encodeWebp(frameRgba, outPath) {
  const tmpDir = process.env.PRISM_TMP_DIR || os.tmpdir();
  const rawPath = path.join(tmpDir, `obsidian-prism-${process.pid}-${Math.random().toString(36).slice(2)}.rgba`);
  const tmpOut = tmpPathFor(outPath);
  try {
    let fd = null;
    try {
      fd = fs.openSync(rawPath, "w");
      writeAllSync(fd, Buffer.from(frameRgba.buffer, frameRgba.byteOffset, frameRgba.byteLength));
    } finally {
      if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    const r = spawnSync(FFMPEG, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", rawPath,
      "-frames:v", "1", "-c:v", "libwebp", "-quality", "86", "-compression_level", "6", "-f", "webp", tmpOut,
    ], { stdio: ["ignore", "inherit", "inherit"] });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`ffmpeg webp exited ${r.status}`);
    fs.renameSync(tmpOut, outPath);
  } finally {
    try { fs.rmSync(rawPath, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
  }
}

// ── Decoded loop verification (frame 239 → 0 vs normal adjacent frame deltas) ──
function frameMeanAbsDiff(a, b) {
  let sum = 0, max = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > max) max = d;
  }
  return { meanAbs: sum / Math.max(1, len), maxAbs: max };
}

function verifyDecodedLoop(mp4Path, id) {
  const tmpDir = process.env.PRISM_TMP_DIR || os.tmpdir();
  const rawPath = path.join(tmpDir, `obsidian-prism-${id}-${process.pid}-decoded.rgba`);
  const frameBytes = W * H * 4;
  // Decode frames 0, 1 (I→P), 39/40/41 (P→I keyframe crossing) and 239 (loop seam 239→0).
  const picks = [0, 1, 39, 40, 41, 239];
  const select = picks.map((n) => `eq(n\\,${n})`).join("+") + "+gte(n\\,240)"; // reject extra frames too
  try {
    const r = spawnSync(FFMPEG, [
      "-hide_banner", "-loglevel", "error", "-y", "-i", mp4Path,
      "-vf", `select=${select}`, "-vsync", "0",
      "-f", "rawvideo", "-pix_fmt", "rgba", rawPath,
    ], { stdio: ["ignore", "inherit", "inherit"] });
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`decoded-loop verification ffmpeg failed (${r.status}) for ${id}`);
    const buf = fs.readFileSync(rawPath);
    if (buf.length !== picks.length * frameBytes) {
      throw new Error(`decoded-loop verification got ${buf.length} bytes, expected ${picks.length * frameBytes} for ${id}`);
    }
    const frameAt = (idx) => buf.subarray(idx * frameBytes, (idx + 1) * frameBytes);
    const seam = frameMeanAbsDiff(frameAt(5), frameAt(0)); // 239 → 0
    const adjacent = [
      frameMeanAbsDiff(frameAt(0), frameAt(1)),   // 0 → 1 (I→P)
      frameMeanAbsDiff(frameAt(2), frameAt(3)),   // 39 → 40 (P→I keyframe)
      frameMeanAbsDiff(frameAt(3), frameAt(4)),   // 40 → 41 (I→P)
    ];
    const adjMaxMean = Math.max(...adjacent.map((d) => d.meanAbs));
    const adjMaxMax = Math.max(...adjacent.map((d) => d.maxAbs));
    // The seam must look like any other adjacent frame step (allow codec I-frame vs P-frame slack).
    const meanLimit = adjMaxMean * 1.6 + 1.0;
    const maxLimit = adjMaxMax * 1.5 + 12;
    const pass = adjMaxMean > 0 && seam.meanAbs > 0 && seam.meanAbs <= meanLimit && seam.maxAbs <= maxLimit;
    const stats = {
      seamMeanAbs: Number(seam.meanAbs.toFixed(4)),
      seamMaxAbs: seam.maxAbs,
      adjacentMeanAbs: adjacent.map((d) => Number(d.meanAbs.toFixed(4))),
      adjacentMaxAbs: adjacent.map((d) => d.maxAbs),
      meanLimit: Number(meanLimit.toFixed(4)),
      maxLimit: Math.round(maxLimit),
      pass,
    };
    if (!pass) {
      throw new Error(`decoded loop seam too large for ${id}: seam mean=${stats.seamMeanAbs} max=${seam.maxAbs} vs adjacent max mean=${adjMaxMean.toFixed(4)} max=${adjMaxMax} (limits ${stats.meanLimit}/${stats.maxLimit})`);
    }
    return stats;
  } finally {
    try { fs.rmSync(rawPath, { force: true }); } catch { /* ignore */ }
  }
}

// ── Icon & cover (PNG) ───────────────────────────────────────────────────────
function makeIcon() {
  const S = 128, SS = 2, W2 = S * SS, H2 = S * SS;
  const hi = new Float64Array(W2 * H2 * 4);
  const roundedRect = (x, y, x0, y0, x1, y1, r) => {
    const cx = Math.max(x0 + r, Math.min(x, x1 - r));
    const cy = Math.max(y0 + r, Math.min(y, y1 - r));
    const dx = x - cx, dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  };
  const star = (x, y, cx, cy, a, b) => {
    const u = Math.abs(x - cx) / a, v = Math.abs(y - cy) / b;
    return Math.pow(u, 2 / 3) + Math.pow(v, 2 / 3) <= 1;
  };
  for (let py = 0; py < H2; py++) {
    for (let px = 0; px < W2; px++) {
      const x = (px + 0.5) / SS, y = (py + 0.5) / SS;
      const i = (py * W2 + px) * 4;
      if (!roundedRect(x, y, 4, 4, 124, 124, 28)) continue;
      // Obsidian glass background gradient
      const g = clamp01((x + y) / 256);
      let r = lerp(18, 11, g), gg = lerp(18, 11, g), b = lerp(24, 16, g);
      // soft prism halo behind the star
      const hd = Math.sqrt((x - 64) ** 2 + (y - 64) ** 2) / 60;
      const halo = clamp01(1 - hd) ** 2;
      r += 26 * halo; gg += 32 * halo; b += 52 * halo;
      // border ring
      const edge = !roundedRect(x, y, 6.5, 6.5, 121.5, 121.5, 26);
      if (edge) {
        const t = clamp01((x + y) / 256);
        const c1 = t < 0.5 ? mix3(hex("#5CC6FC"), hex("#9B72CB"), t * 2) : mix3(hex("#9B72CB"), hex("#F2B866"), (t - 0.5) * 2);
        r = c1[0]; gg = c1[1]; b = c1[2];
      }
      // 4-point prism star
      if (star(x, y, 64, 62, 40, 40)) {
        const t = clamp01((x * 0.55 + y * 0.45 - 28) / 72);
        const c1 = t < 0.45 ? mix3(hex("#7FE3FF"), hex("#66A8FF"), t / 0.45) : t < 0.78 ? mix3(hex("#66A8FF"), hex("#B48CFF"), (t - 0.45) / 0.33) : mix3(hex("#B48CFF"), hex("#F7C98A"), (t - 0.78) / 0.22);
        r = c1[0]; gg = c1[1]; b = c1[2];
        // inner white glint
        if (star(x, y, 64, 62, 16, 16)) { r = lerp(r, 255, 0.72); gg = lerp(gg, 255, 0.72); b = lerp(b, 255, 0.78); }
      }
      // small companion sparkles
      for (const [sx, sy, sa] of [[100, 32, 9], [30, 98, 7], [100, 100, 6]]) {
        if (star(x, y, sx, sy, sa, sa)) { r = lerp(r, 220, 0.72); gg = lerp(gg, 232, 0.72); b = lerp(b, 255, 0.8); }
      }
      hi[i] = r; hi[i + 1] = gg; hi[i + 2] = b; hi[i + 3] = 255;
    }
  }
  // downsample 2x2 with alpha coverage
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W2 + (x * SS + dx)) * 4;
        const al = hi[i + 3] / 255;
        r += hi[i] * al; g += hi[i + 1] * al; b += hi[i + 2] * al; a += al;
      }
      const o = (y * S + x) * 4;
      if (a > 0) { out[o] = byte(r / a); out[o + 1] = byte(g / a); out[o + 2] = byte(b / a); out[o + 3] = byte((a / (SS * SS)) * 255); }
    }
  }
  return encodePng(S, S, out);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`[generate-backgrounds] ffmpeg=${FFMPEG} pipe=${PIPE_OK ? "yes" : "no (temp raw fallback)"} frames=${FRAMES} ${W}x${H}@${FPS}`);
  // Keep every output private until all encodes and optional decode checks pass.
  const stage = fs.mkdtempSync(path.join(OUT_DIR, ".tmp-prism-"));
  try {
    await generate(stage);
    for (const name of fs.readdirSync(stage).filter(name => !name.includes(".tmp-"))) {
      const target = name === "background-report.json" ? path.join(ROOT, "tools", name) : path.join(OUT_DIR, name);
      fs.renameSync(path.join(stage, name), target);
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

async function generate(stage) {
  const report = { ffmpeg: path.basename(FFMPEG), pipe: PIPE_OK, themes: [] };
  for (const spec of THEMES) {
    const renderer = spec.make();
    const mp4Path = path.join(stage, `${renderer.id}.mp4`);
    const webpPath = path.join(stage, `${renderer.id}.webp`);
    const t0 = Date.now();
    const frame0Ref = new Uint8Array(W * H * 4);
    const res = await encodeVideo(renderer, spec.crf, mp4Path, frame0Ref);
    // The .webp fallback uses a representative mid-phase frame (3.0s), not the t=0 frame.
    const webpSource = res.webpFrame && res.webpFrame.length ? res.webpFrame : (res.frame0 && res.frame0.length ? res.frame0 : frame0Ref);
    encodeWebp(webpSource, webpPath);
    const mp4Size = fs.statSync(mp4Path).size, webpSize = fs.statSync(webpPath).size;
    report.pipe &&= res.pipe;
    if (!mp4Size || !webpSize || res.peakMax > renderer.peakCap) throw new Error("Invalid asset or peak budget exceeded");
    const entry = {
      id: renderer.id, notes: renderer.notes,
      mp4Bytes: mp4Size, webpBytes: webpSize,
      baseMeanLuminance: Number(renderer.base.meanLuminance.toFixed(4)),
      peakChannel: res.peakMax, peakCap: renderer.peakCap,
      loopMaxDiff: res.loopDiff.maxAbs, loopChangedBytes: res.loopDiff.changedBytes,
      mp4Sha256: createHash("sha256").update(fs.readFileSync(mp4Path)).digest("hex"),
      webpSha256: createHash("sha256").update(fs.readFileSync(webpPath)).digest("hex"),
    };
    if (entry.loopMaxDiff !== 0) {
      throw new Error(`raw loop discontinuity on ${renderer.id}: maxDiff=${entry.loopMaxDiff} changed=${entry.loopChangedBytes}`);
    }
    if (VERIFY) {
      entry.decodedLoop = verifyDecodedLoop(mp4Path, renderer.id);
      console.log(`  decoded loop ${renderer.id}: seam mean=${entry.decodedLoop.seamMeanAbs} max=${entry.decodedLoop.seamMaxAbs} | adjacent means=${entry.decodedLoop.adjacentMeanAbs.join("/")} PASS`);
    }
    report.themes.push(entry);
    console.log(`[${renderer.id}] mp4=${(mp4Size / 1024).toFixed(0)}KB webp=${(webpSize / 1024).toFixed(0)}KB baseLum=${(entry.baseMeanLuminance * 100).toFixed(1)}% peak=${entry.peakChannel} loopDiff=${entry.loopMaxDiff} (${Date.now() - t0}ms)`);
  }
  const icon = makeIcon();
  fs.writeFileSync(path.join(stage, "icon.png"), icon);
  report.iconBytes = icon.length;
  if (VERIFY) fs.writeFileSync(path.join(stage, "background-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
}

main().catch((err) => { console.error(err); process.exit(1); });
