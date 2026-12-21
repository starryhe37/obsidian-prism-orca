// Obsidian Prism for Orca — character ripple matrix + shallow-water wave field.
// Ported from RMvdesi/obsidian-prism `ripple-core.js` (glyph grid 7×15, 2 Hz glyph churn, cloud/patch
// clear, 2D wave-field with click diffusion and skimmer wake), adapted to the 52%–68% band with
// the horizon anchored at 66%. Low-contrast glyphs at 12%–18% alpha.

export const RIPPLE_THEMES = {
  "obsidian-horizon": { ink: "#9299A8", accent: "#5CC6FC" },
  "horizon-light": { ink: "#687286", accent: "#0284C7" },
};

const CELL_W = 7;
const CELL_H = 15;
const FONT_SIZE = 10;
const GLYPHS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGIT_COUNT = 10;
const BAND_TOP = 0.52;
const BAND_BOTTOM = 0.68;
const HORIZON_ANCHOR = 0.66;
const FIXED_DT = 1 / 120;

function hash(a, b) {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createRippleField(canvas, options = {}) {
  const fullPage = options.fullPage === true;
  const compact = options.compact === true;
  const rings = [];
  const anchor = compact ? 0.78 : HORIZON_ANCHOR;
  const doc = canvas.ownerDocument || document;
  const win = doc.defaultView || window;
  let disposed = false;
  let paused = false;
  let state = options.state || "idle";
  let themeId = options.theme || "obsidian-horizon";
  let ambient = 0.7;
  let perfMode = options.perfMode === "performance" || options.perfMode === "quality" ? options.perfMode : "balanced";
  let reducedMotion = options.reducedMotion === true || options.reduced === true;
  let raf = 0;
  let lastTick = 0;
  let lastActivity = 0;
  let sleeping = false;
  let clock = 0, wasResting = false;
  let accum = 0;
  let cssW = 0, cssH = 0, dpr = 1.5, bandTop = 0, bandH = 0;
  let cols = 0, rows = 0, x0 = 0;
  let height = new Float32Array(0);
  let velocity = new Float32Array(0);
  let glyphIdx = new Uint8Array(0);
  let rowAlpha = new Float32Array(0);
  let lastGlyphTick = -1;
  let atlasInk = null, atlasAccent = null;
  let atlasKeyInk = "", atlasKeyAccent = "";
  let ctx = canvas.getContext("2d");
  let skim = { x: 0, y: 0, vx: 0, vy: 0, at: 0, active: false };
  let pointerDownAt = 0;

  const now = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());
  const themeCfg = () => RIPPLE_THEMES[themeId] || RIPPLE_THEMES["obsidian-horizon"];
  const intervalCap = () => (perfMode === "performance" ? 16.7 : perfMode === "balanced" ? 5.6 : 0);

  let pendingGrid = false;
  const MAX_RIPPLE_PIXELS = 3_200_000;

  function rebuildGrid(force = false) {
    if (disposed) return false;
    if (paused || doc.hidden) {
      pendingGrid = true; // defer backing-store reallocation while paused/hidden
      return false;
    }
    const rect = canvas.getBoundingClientRect();
    const rawW = Math.round(rect.width || 0), rawH = Math.round(rect.height || 0);
    if (rawW <= 0 || rawH <= 0) {
      pendingGrid = true; // zero-size (hidden/collapsed): wait for a measured size
      return false;
    }
    const nextCssW = Math.max(1, Math.min(2048, rawW));
    const nextCssH = Math.max(1, Math.min(2048, rawH));
    let nextDpr = perfMode === "performance" ? 1 : perfMode === "quality" ? 2 : 1.5;
    if (nextCssW * nextCssH * nextDpr * nextDpr > MAX_RIPPLE_PIXELS) {
      nextDpr = Math.sqrt(MAX_RIPPLE_PIXELS / (nextCssW * nextCssH));
    }
    const pw = Math.max(1, Math.floor(nextCssW * nextDpr)), ph = Math.max(1, Math.floor(nextCssH * nextDpr));
    const nextBandTop = fullPage || compact ? 0 : Math.round(nextCssH * BAND_TOP);
    const nextBandBottom = fullPage || compact ? nextCssH : Math.round(nextCssH * BAND_BOTTOM);
    const nextBandH = Math.max(CELL_H * 2, nextBandBottom - nextBandTop);
    const nextRows = Math.max(2, Math.floor(nextBandH / CELL_H));
    const nextCols = Math.max(8, Math.ceil(nextCssW / CELL_W) + 1);
    const sameGrid = !force && cssW === nextCssW && cssH === nextCssH && rows === nextRows && cols === nextCols && height.length === nextCols * nextRows;
    cssW = nextCssW;
    cssH = nextCssH;
    dpr = nextDpr;
    pendingGrid = false;
    if (!sameGrid) {
      rings.length = 0;
      skim.active = false;
      bandTop = nextBandTop;
      bandH = nextBandH;
      rows = nextRows;
      cols = nextCols;
      x0 = Math.round((cssW - cols * CELL_W) / 2);
      const n = cols * rows;
      height = new Float32Array(n);
      velocity = new Float32Array(n);
      glyphIdx = new Uint8Array(n);
      rowAlpha = new Float32Array(rows);
      const anchorRow = ((cssH * anchor) - bandTop) / CELL_H;
      for (let r = 0; r < rows; r++) {
        const dist = (r + 0.5 - anchorRow) / Math.max(1, rows * 0.75);
        const w = Math.exp(-dist * dist);
        rowAlpha[r] = 0.12 + 0.06 * Math.max(0, Math.min(1, w)); // 12%–18%
      }
      lastGlyphTick = -1;
      refreshGlyphs(0);
    } else {
      x0 = Math.round((cssW - cols * CELL_W) / 2);
    }
    // Only touch backing store when the pixel dimensions actually change.
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    return true;
  }

  function refreshGlyphs(tick) {
    if (tick === lastGlyphTick) return;
    lastGlyphTick = tick;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const digit = hash(c * 7 + tick * 13, r * 11 + tick * 3) < 0.3;
        const pick = hash(c * 131 + tick, r * 197 + tick * 7);
        glyphIdx[r * cols + c] = digit ? Math.floor(pick * DIGIT_COUNT) : DIGIT_COUNT + Math.floor(pick * (GLYPHS.length - DIGIT_COUNT));
      }
    }
  }

  function buildAtlas(color) {
    const cv = doc.createElement("canvas");
    const cw = CELL_W * dpr, ch = CELL_H * dpr;
    cv.width = Math.max(1, Math.ceil(cw * GLYPHS.length));
    cv.height = Math.max(1, Math.ceil(ch));
    const c = cv.getContext("2d");
    if (!c) return cv;
    c.scale(dpr, dpr);
    c.font = `${FONT_SIZE}px ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = color;
    for (let i = 0; i < GLYPHS.length; i++) c.fillText(GLYPHS[i], i * CELL_W + CELL_W / 2, CELL_H / 2 + 0.5);
    return cv;
  }
  function ensureAtlases() {
    const cfg = themeCfg();
    // Independent cache keys per atlas (ink vs accent), including DPR so a perf-mode switch
    // never reuses a stale-resolution atlas or lets one atlas overwrite the other's key.
    const keyInk = `ink|${cfg.ink}|${themeId}|${dpr}`;
    if (keyInk !== atlasKeyInk || !atlasInk) {
      atlasInk = buildAtlas(cfg.ink);
      atlasKeyInk = keyInk;
    }
    const keyAccent = `accent|${cfg.accent}|${themeId}|${dpr}`;
    if (keyAccent !== atlasKeyAccent || !atlasAccent) {
      atlasAccent = buildAtlas(cfg.accent);
      atlasKeyAccent = keyAccent;
    }
  }

  // ── Wave simulation ───────────────────────────────────────────────────────
  function inject(cx, cy, amp, radius = 3.2) {
    const cc = Math.max(0, Math.min(cols - 1, cx));
    const rr = Math.max(0, Math.min(rows - 1, cy));
    const r2 = radius * radius;
    const bottom = Math.min(rows,Math.ceil(rr+radius*4)+1), right = Math.min(cols,Math.ceil(cc+radius*2)+1);
    for (let r = Math.max(0,Math.floor(rr-radius*4)); r < bottom; r++) {
      for (let c = Math.max(0,Math.floor(cc-radius*2)); c < right; c++) {
        const dx = c - cc, dy = (r - rr) * 0.55;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2 * 4) continue;
        const w = Math.exp(-d2 / (2 * r2));
        velocity[r * cols + c] += amp * w;
      }
    }
  }
  function lineInject(x0c, y0c, x1c, y1c, amp) {
    const steps = Math.max(1, Math.min(8, Math.round(Math.hypot(x1c - x0c, y1c - y0c))));
    for (let i = 0; i < steps; i++) {
      const k = (i + 1) / steps;
      inject(x0c + (x1c - x0c) * k, y0c + (y1c - y0c) * k, amp / steps, 2.0);
    }
  }
  function waveEnergy() {
    let e = 0;
    for (let i = 0; i < height.length; i++) e += Math.abs(height[i]) + Math.abs(velocity[i]) * 0.04;
    return e;
  }
  function substep(dt) {
    const c2 = 150.0, damp = 2.4, restore = 9.0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const hl = c > 0 ? height[i - 1] : height[i];
        const hr = c < cols - 1 ? height[i + 1] : height[i];
        const hu = r > 0 ? height[i - cols] : height[i];
        const hd = r < rows - 1 ? height[i + cols] : height[i];
        const lap = hl + hr + hu + hd - 4 * height[i];
        const acc = c2 * lap - damp * velocity[i] - restore * height[i];
        let v = velocity[i] + acc * dt;
        if (v > 14) v = 14; else if (v < -14) v = -14;
        velocity[i] = v;
      }
    }
    for (let i = 0; i < height.length; i++) {
      let h = height[i] + velocity[i] * dt;
      if (h > 3.2) h = 3.2; else if (h < -3.2) h = -3.2;
      height[i] = h;
    }
  }

  // ── Pointer API ───────────────────────────────────────────────────────────
  function bandRowAt(y) {
    const rel = (y - bandTop) / CELL_H - 0.5;
    return Math.max(0, Math.min(rows - 1, rel));
  }
  function toCol(x) {
    return Math.max(0, Math.min(cols - 1, (x - x0) / CELL_W - 0.5));
  }
  function pointerMove(x, y, vx, vy) {
    if (disposed || reducedMotion || !rows || !cols) return;
    const t = now();
    lastActivity = t;
    const inBand = y >= bandTop - 26 && y <= bandTop + bandH + 26;
    if (!inBand) { skim.active = false; return; }
    const col = toCol(x), row = bandRowAt(y);
    if (skim.active && t - skim.at < 90) {
      const speed = Math.min(6, Math.hypot(vx, vy));
      if (speed > 0.15) lineInject(skim.c, skim.r, col, row, Math.min(0.9, 0.14 + speed * 0.10));
    }
    skim = { c: col, r: row, x, y, at: t, active: true };
    wake(true);
  }
  function pointerDown(x, y, strength = 1) {
    if (disposed) return;
    lastActivity = now();
    if (reducedMotion || !rows || !cols) return;
    const col = toCol(x), row = bandRowAt(y);
    pointerDownAt = lastActivity;
    if (fullPage) {
      rings.push({x,y,at:lastActivity});
      if (rings.length>4) rings.shift();
    }
    inject(col, row, 1.5 * strength, 3.4);
    inject(col, row, -0.5 * strength, 5.2);
    wake(true);
  }
  function pointerLeave() { skim.active = false; }

  // ── Rendering ─────────────────────────────────────────────────────────────
  function render(nowMs) {
    if (pendingGrid || paused || doc.hidden) return;
    if (!ctx) ctx = canvas.getContext("2d");
    if (!ctx) return;
    const t = clock;
    const tick = Math.floor(t * 2);
    refreshGlyphs(tick);
    ensureAtlases();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, bandTop, cssW, bandH);
    if (ambient <= 0.001 || !atlasInk || !atlasAccent || cols === 0 || rows === 0) return;
    while (rings.length && nowMs-rings[0].at>1050) rings.shift();
    // Low-contrast migrating clouds, independent of the pointer's water field.
    // The reference uses a 100px cloud scale, 8px/s drift and 280px breathing.
    const mist=fullPage&&!reducedMotion;
    const seconds=nowMs*.001;
    const clouds=mist?[
      [.27+.23*Math.sin(seconds*.16),.34+.23*Math.cos(seconds*.22),.067],
      [.67+.24*Math.cos(seconds*.14),.62+.26*Math.sin(seconds*.19),.056],
      [.48+.32*Math.sin(seconds*.12+2),.57+.28*Math.sin(seconds*.18+2),.052]
    ]:[];
    const width=Math.max(150,cssW*.21),depth=Math.max(100,bandH*.23);
    const alphaScale = ambient * (fullPage ? 0.09 : compact ? 2.25 : 1);
    const cw = CELL_W * dpr, ch = CELL_H * dpr;
    // Visual-only motion overlay per state (does not feed back into physics).
    const visAmp = state === "working" ? 0.34 : state === "waiting" ? 0.22 : state === "done" ? 0.30 : state === "error" ? 0.16 : 0.12;
    const visSpeed = state === "working" ? 2.4 : state === "waiting" ? 0.7 : state === "error" ? 0.5 : 0.8;
    const dirSign = state === "waiting" ? 1 : -1;
    const donePulse = state === "done" ? Math.max(0, 1 - (nowMs - stateEnteredAt) / 1500) : 0;
    let anyAccent = false;
    for (let r = 0; r < rows; r++) {
      const baseA = rowAlpha[r] * alphaScale;
      const py = bandTop + r * CELL_H;
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const h = height[i];
        const v = velocity[i];
        const vis = compact
          ? 0.55 * Math.sin(c * 0.17 + r * 0.38 - t * 1.5) + 0.22 * Math.sin(c * 0.38 + t)
          : visAmp * Math.sin(c * 0.42 + (r & 1) * 0.6 + t * visSpeed * dirSign);
        const energy = Math.abs(h + vis) + Math.abs(v) * 0.05;
        let alpha = Math.min(0.9, baseA * (0.72 + Math.min(1.6, energy * 0.85)) + baseA * donePulse * 0.9);
        let burst = 0;
        if (fullPage && !reducedMotion) {
          const px = x0 + (c+.5)*CELL_W, cy = py + CELL_H/2;
          const grain=.55+.25*Math.sin((px-seconds*8)/100+cy/85)+.20*Math.cos(cy/56-px/74+seconds*.23);
          const breath=.68+.32*Math.sin((px+cy)/280+seconds*.51);
          let light=0;
          for(const cloud of clouds){
            const w=1-((px-cssW*cloud[0])/width)**2-((cy-bandH*cloud[1])/depth)**2;
            if(w>0)light+=w*w*cloud[2];
          }
          alpha=alpha*(.3+grain)+ambient*light*(.45+grain)*breath;
          if (skim.active && nowMs-skim.at<550) {
            const d = (px-skim.x)**2 + (cy-skim.y)**2;
            burst = Math.max(0,1-d/11000) * (1-(nowMs-skim.at)/550)*.23;
          }
          for (const ring of rings) {
            const age = Math.max(0,nowMs-ring.at)/1050;
            const radius = 255*age*(1.8-.8*age);
            if (Math.abs(py-ring.y)>radius+35) continue;
            const delta = Math.sqrt((px-ring.x)**2+(cy-ring.y)**2)-radius;
            const a = Math.max(0,1-Math.abs(delta)/22) + .5*Math.max(0,1-Math.abs(delta+42)/14);
            burst += a*(1-age)*.65;
          }
          alpha = Math.min(.78,alpha + burst + Math.min(.23,Math.abs(h)*.21));
        }
        if (alpha < (fullPage ? .003:.012)) continue;
        const accent = fullPage ? burst > .06 || Math.abs(h)>.32 : energy > 0.62;
        if (accent) anyAccent = true;
        const gi = glyphIdx[i];
        const atlas = accent ? atlasAccent : atlasInk;
        const yOff = Math.max(-3, Math.min(3, -(h + vis) * 2.2));
        ctx.globalAlpha = alpha;
        ctx.drawImage(atlas, gi * cw, 0, cw, ch, x0 + c * CELL_W, py + yOff, CELL_W, CELL_H);
      }
    }
    ctx.globalAlpha = 1;
    if (fullPage) return anyAccent;
    // soft horizon accent line at 66%
    const hy = Math.round(cssH * anchor) + 0.5;
    const pulse = state === "done" ? 0.5 + 0.5 * donePulse : state === "working" ? 0.5 + 0.5 * Math.sin(t * 1.8) : 0.42;
    ctx.strokeStyle = themeCfg().accent;
    ctx.globalAlpha = 0.10 * alphaScale * (0.6 + 0.4 * pulse);
    ctx.beginPath();
    ctx.moveTo(cssW * 0.08, hy);
    ctx.lineTo(cssW * 0.92, hy);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return anyAccent;
  }
  let stateEnteredAt = now();

  function shouldRun(nowMs) {
    if (disposed || pendingGrid || paused || doc.hidden) return false;
    if (reducedMotion || ambient <= 0.001) return false;
    if (fullPage) return true;
    if (!compact && state === "idle") {
      if (waveEnergy() < 0.04 && nowMs - lastActivity > 1200) return false;
    }
    return true;
  }
  function schedule() {
    if (raf || disposed || pendingGrid || paused || doc.hidden) return;
    if (reducedMotion || ambient <= 0.001) return;
    raf = win.requestAnimationFrame(frame);
  }
  function frame(nowMs) {
    raf = 0;
    if (disposed || pendingGrid || paused || doc.hidden) return;
    if (!shouldRun(nowMs)) { sleeping = true; return; }
    const resting=fullPage&&nowMs-lastActivity>2200&&!rings.length;
    const gap = fullPage ? (resting?96:33) : compact && nowMs - lastActivity > 1000 ? 49 : intervalCap();
    if (gap > 0 && lastTick && nowMs - lastTick < gap) { schedule(); return; }
    const dt = lastTick ? Math.min(0.05, Math.max(0.001, (nowMs - lastTick) / 1000)) : 0.016;
    lastTick = nowMs;
    // advance simulation in fixed steps
    accum = resting?0:Math.min(0.05, accum + dt);
    let steps = 0;
    while (accum >= FIXED_DT && steps < 4) { substep(FIXED_DT); accum -= FIXED_DT; steps++; }
    if (steps === 4) accum = 0;
    if (resting && !wasResting) { height.fill(0); velocity.fill(0); }
    wasResting = resting;
    clock += resting ? .096 : dt;
    // state-driven ambient impulses
    if (!resting && state === "working" && Math.random() < dt * 2.2) inject(Math.random() * cols, Math.random() * rows, 0.55, 2.6);
    else if (!resting && state === "waiting" && Math.random() < dt * 0.9) inject(cols * 0.5 + (Math.random() - 0.5) * cols * 0.4, rows * 0.5, 0.35, 4.5);
    else if (!resting && state === "error" && Math.random() < dt * 1.2) inject(Math.random() * cols, rows * 0.6, -0.45, 2.0);
    render(nowMs);
    schedule();
  }
  function wake(fromPointer = false) {
    if (disposed) return;
    const t = now();
    if (!fromPointer) lastActivity = t;
    sleeping = false;
    if (reducedMotion || ambient <= 0.001) return;
    if (!raf) schedule();
  }
  function renderStatic() {
    if (disposed || paused) return;
    if (reducedMotion || ambient <= 0.001) {
      render(now());
      return;
    }
    lastActivity = now();
    render(now());
    schedule();
  }

  rebuildGrid();
  ctx = canvas.getContext("2d");
  lastActivity = now();
  stateEnteredAt = lastActivity;
  render(lastActivity);
  if (!reducedMotion && ambient > 0.001) schedule();

  return {
    setState(next, force = false) {
      if (disposed) return;
      const valid = ["idle", "working", "waiting", "done", "error"].includes(next) ? next : "idle";
      if (valid === state && !force) return;
      state = valid;
      stateEnteredAt = now();
      lastActivity = stateEnteredAt;
      sleeping = false;
      if (rows > 0 && cols > 0) {
        if (valid === "done") inject(cols * 0.5, rows * 0.5, 1.1, 4.6);
        else if (valid === "error") inject(cols * 0.5, rows * 0.5, -0.9, 3.8);
        else if (valid === "waiting") inject(cols * 0.5, rows * 0.5, 0.45, 5.0);
        else if (valid === "working") inject(cols * 0.35, rows * 0.5, 0.5, 3.4);
      }
      if (reducedMotion) render(now());
      else wake(true);
    },
    setTheme(next) {
      if (disposed || next === themeId) return;
      if (!RIPPLE_THEMES[next]) return;
      themeId = next;
      atlasKeyInk = ""; atlasKeyAccent = "";
      renderStatic();
    },
    setAmbientIntensity(value) {
      if (disposed) return;
      const next = Math.max(0, Math.min(1, Number(value) || 0));
      if (next === ambient) return;
      ambient = next;
      if (ambient <= 0.001) {
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
        render(now());
        return;
      }
      renderStatic();
    },
    setPerformanceMode(mode) {
      if (disposed) return;
      const next = mode === "performance" || mode === "quality" ? mode : "balanced";
      if (next === perfMode) return;
      perfMode = next;
      // While hidden/paused defer the backing-store reallocation; resume()/resize() re-measures.
      if (paused || doc.hidden) {
        pendingGrid = true;
        return;
      }
      if (rebuildGrid()) renderStatic();
    },
    setReducedMotion(on) {
      if (disposed) return;
      const next = !!on;
      if (next === reducedMotion) return;
      reducedMotion = next;
      if (reducedMotion) {
        rings.length=0;
        skim.active=false;
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
        render(now());
      } else wake(true);
    },
    pointerMove,
    pointerDown,
    pointerLeave,
    wake() { wake(false); },
    resize() {
      if (disposed) return;
      if (paused || doc.hidden) {
        pendingGrid = true;
        return;
      }
      if (!rebuildGrid()) return; // zero-size: wait until measured
      if (reducedMotion) render(now());
      else { render(now()); wake(true); }
    },
    pause() {
      if (disposed) return;
      paused = true;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
      try { canvas.width = 0; canvas.height = 0; } catch { /* ignore */ }
    },
    resume() {
      if (disposed) return;
      paused = false;
      if (!rebuildGrid()) return; // still hidden/zero-sized; next resize re-measures
      renderStatic();
    },
    getDims() { return { cssW, cssH, dpr, cols, rows, cellWidth: CELL_W, cellHeight: CELL_H, atlasKeyInk, atlasKeyAccent }; },
    getWaveEnergy() { return waveEnergy(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
      height = new Float32Array(0); velocity = new Float32Array(0);
      atlasInk = null; atlasAccent = null; ctx = null;
      try { canvas.width = 0; canvas.height = 0; } catch { /* ignore */ }
    },
  };
}
