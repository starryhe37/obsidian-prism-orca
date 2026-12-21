// Obsidian Prism for Orca — slim right-wall water vial (512K context gauge).
// Ported from RMvdesi/obsidian-prism `vial-core.js` (24-node damped 1D shallow-water wave,
// stabilometer tilt pendulum, fill approach, bubbles) into a 12px-wide vertical glass tube
// hugging the right edge at 45% stage height. Hover shows token / 512K; >80% fires high-water.

const WAVE_NODES = 24;
const TUBE_OUT_R = 6.6; // 13.2px outer diameter → within the 10–14px brief
const TUBE_WALL = 1.6;
const TUBE_IN_R = TUBE_OUT_R - TUBE_WALL;
const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 4;

const VIAL_THEMES = {
  "obsidian-horizon": { top: [102, 157, 246], mid: [92, 198, 252], deep: [36, 72, 148], glass: [188, 214, 255], spark: [190, 235, 255] },
  "horizon-light": { top: [56, 152, 236], mid: [37, 99, 235], deep: [17, 58, 148], glass: [96, 130, 180], spark: [125, 211, 252] },
};
const STATE_TINT = {
  idle: [143, 184, 250],
  working: [102, 157, 246],
  waiting: [242, 184, 102],
  done: [92, 224, 184],
  error: [217, 107, 107],
};

export function createVialTube(canvas, tipEl, container, options = {}) {
  const doc = canvas.ownerDocument || document;
  const win = doc.defaultView || window;
  const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clampFillVal = (v) => clampNum(Number.isFinite(+v) ? +v : 0.46, 0.06, 0.95);

  let disposed = false;
  let paused = false;
  let state = options.state || "idle";
  let themeId = options.theme || "obsidian-horizon";
  let ambient = 0.7;
  let perfMode = "balanced";
  let reducedMotion = options.reducedMotion === true || options.reduced === true;
  let raf = 0;
  let lastTick = 0;
  let clock = 0;
  let lastActivity = 0;
  let cssW = 0, cssH = 0, dpr = 1.5;
  let ctx = canvas.getContext("2d");
  let totalTokens = null;
  let contextMax = 512000;
  let placeholder = true;
  let highWaterLatched = false;
  let highWaterCount = 0;
  let previewActive = false;
  let previewFill = null;
  let pendingPerfApply = false;
  let pendingSizeApply = false;

  // ── Physics state (ported from vial-core.js) ──────────────────────────────
  const waveH = new Float32Array(WAVE_NODES);
  const waveV = new Float32Array(WAVE_NODES);
  let fill = 0.22, targetFill = 0.22;
  let tiltAngle = 0, tiltVel = 0, tiltAcc = 0;
  let streaming = false, streamClock = 0, accum = 0;
  const bubbles = [];

  const sampleWaveAt = (nx) => {
    const t = clampNum((nx + 1) * 0.5, 0, 1) * (WAVE_NODES - 1);
    const i0 = Math.min(WAVE_NODES - 2, Math.floor(t)), f = t - i0;
    return waveH[i0] * (1 - f) + waveH[i0 + 1] * f;
  };
  const computeEnergy = () => {
    let e = 0;
    for (let i = 0; i < WAVE_NODES; i++) e += Math.abs(waveH[i]) + Math.abs(waveV[i]) * 0.05;
    return e + Math.abs(tiltAngle) * 8 + Math.abs(tiltVel) * 0.4;
  };
  function injectWaveRange(cN, wN, aV) {
    const idxF = clampNum(((cN + 1) * 0.5) * (WAVE_NODES - 1), 0, WAVE_NODES - 1);
    for (let i = 0; i < WAVE_NODES; i++) {
      const d = Math.abs(i - idxF);
      if (d <= wN) waveV[i] = clampNum(waveV[i] + aV * 0.5 * (1 + Math.cos((d / Math.max(1, wN)) * Math.PI)), -65, 65);
    }
  }
  function spawnBubbles(normX, count, gentle = false) {
    for (let i = 0; i < count; i++) {
      if (bubbles.length >= 8) bubbles.shift();
      bubbles.push({
        x: normX * (TUBE_IN_R - 1.6) + (Math.random() - 0.5) * 2.4,
        yNorm: gentle ? 0.35 + Math.random() * 0.4 : 0.62 + Math.random() * 0.26,
        r: gentle ? 0.5 + Math.random() * 0.4 : 0.7 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        vy: gentle ? 0.10 + Math.random() * 0.08 : 0.18 + Math.random() * 0.16,
        gentle,
      });
    }
  }
  function injectSlosh(impulse = 1.6) {
    const s = clampNum(Number(impulse) || 0, -3.8, 3.8);
    tiltVel += s * 1.85;
    for (let i = 0; i < WAVE_NODES; i++) {
      const nm = (i / (WAVE_NODES - 1)) * 2 - 1;
      waveV[i] += nm * s * 18.0 + Math.sin(nm * 4.2) * Math.abs(s) * 4.2;
    }
    if (Math.abs(s) > 0.85) spawnBubbles(s > 0 ? 0.25 : -0.25, 2, false);
    lastActivity = now();
    wake(true);
  }
  function injectFingerPoke(normX = 0, normY = 0.5, vx = 0, vy = 0) {
    const nx = clampNum(normX, -1, 1), pushX = clampNum(vx * 0.14, -2.6, 2.6);
    if (Math.abs(normY - (1 - fill)) < 0.24) {
      injectWaveRange(nx, 4.5, -24 + vy * 1.4);
      tiltVel += pushX * 0.62;
      spawnBubbles(nx * 0.7, 2, false);
    } else {
      injectWaveRange(nx, 3.2, -11.5);
      tiltVel += (pushX || nx * 0.4) * 0.44;
    }
    lastActivity = now();
    wake(true);
  }
  function subStep(dt) {
    const diffFill = targetFill - fill;
    if (Math.abs(diffFill) < 0.00018) fill = targetFill;
    else fill += diffFill * Math.min(1, dt * 6.0);

    // damped stabilometer pendulum
    const omegaT = 7.2, zetaT = 0.40;
    let streamTorque = 0;
    if (streaming) {
      streamClock += dt;
      streamTorque = Math.sin(streamClock * 1.55) * 0.22 + Math.sin(streamClock * 2.7 + 1.1) * 0.09;
    }
    const accT = -2 * zetaT * omegaT * tiltVel - omegaT * omegaT * tiltAngle + streamTorque;
    tiltAcc = accT;
    tiltVel += accT * dt;
    tiltAngle = clampNum(tiltAngle + tiltVel * dt, -0.48, 0.48);
    if (!streaming && Math.abs(tiltAngle) < 0.00035 && Math.abs(tiltVel) < 0.0012) { tiltAngle = 0; tiltVel = 0; tiltAcc = 0; }

    // 24-node 1D damped shallow water
    const c2 = 380.0, damp = 2.65, restore = 26.0, tiltPump = -tiltAcc * 0.30;
    for (let i = 0; i < WAVE_NODES; i++) {
      const hL = i > 0 ? waveH[i - 1] : waveH[0];
      const hR = i < WAVE_NODES - 1 ? waveH[i + 1] : waveH[WAVE_NODES - 1];
      const lap = hL + hR - 2 * waveH[i];
      const norm = (i / (WAVE_NODES - 1)) * 2 - 1;
      const acc = c2 * lap - damp * waveV[i] - restore * waveH[i] + tiltPump * norm;
      waveV[i] += acc * dt;
    }
    let sumH = 0;
    for (let i = 0; i < WAVE_NODES; i++) {
      waveH[i] = clampNum(waveH[i] + waveV[i] * dt, -10, 10);
      sumH += waveH[i];
    }
    const meanFix = (sumH / WAVE_NODES) * 0.025;
    let restEnergy = 0;
    for (let i = 0; i < WAVE_NODES; i++) {
      waveH[i] -= meanFix;
      restEnergy += Math.abs(waveH[i]) + Math.abs(waveV[i]) * 0.05;
    }
    if (!streaming && tiltAngle === 0 && tiltVel === 0 && restEnergy < 0.05) {
      waveH.fill(0); waveV.fill(0);
    }
    // bubbles
    if (streaming && fill > 0.14 && Math.random() < dt * (0.9 + (state === "working" ? 1.4 : 0))) {
      spawnBubbles((Math.random() - 0.5) * 1.1, 1, true);
    }
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.phase += dt * (b.gentle ? 3.8 : 5.6);
      b.yNorm -= b.vy * dt;
      b.x = clampNum(b.x + Math.sin(b.phase) * 1.6 * dt, -TUBE_IN_R + b.r, TUBE_IN_R - b.r);
      if (b.yNorm <= (1 - fill) + 0.02) bubbles.splice(i, 1);
    }
  }
  function step(dtRaw) {
    accum = Math.min(0.05, accum + clampNum(Number(dtRaw) || 0.016, 0.001, 0.05));
    let n = 0;
    while (accum >= FIXED_DT && n < MAX_SUBSTEPS) { subStep(FIXED_DT); accum -= FIXED_DT; n++; }
    if (n >= MAX_SUBSTEPS) accum = 0;
  }
  const isSettled = () =>
    !streaming && bubbles.length === 0 && Math.abs(targetFill - fill) < 0.001 &&
    Math.abs(tiltAngle) < 0.005 && Math.abs(tiltVel) < 0.015 && computeEnergy() < 1.0;

  // ── High-water trigger ────────────────────────────────────────────────────
  function clearHighWaterLatch() {
    highWaterLatched = false;
  }
  function checkHighWater() {
    if (placeholder && !previewActive) {
      highWaterLatched = false;
      return;
    }
    const displayed = targetFill;
    if (displayed > 0.8 && !highWaterLatched) {
      highWaterLatched = true;
      highWaterCount += 1;
      try { options.onHighWater?.({ fill: displayed, totalTokens: displayedTotal(), count: highWaterCount, preview: previewActive }); } catch { /* ignore */ }
      injectSlosh(1.4);
    } else if (displayed < 0.72 && highWaterLatched) {
      highWaterLatched = false;
    }
  }
  function displayedTotal() {
    if (previewActive && previewFill !== null) return Math.round(previewFill * contextMax);
    if (placeholder || totalTokens === null) return null;
    return totalTokens;
  }
  function applyRealTarget() {
    if (placeholder || totalTokens === null) {
      targetFill = 0.22;
      streaming = false;
      highWaterLatched = false;
    } else {
      targetFill = clampFillVal(totalTokens / Math.max(1, contextMax));
      streaming = state === "working";
    }
  }

  // ── Sizing & rendering ────────────────────────────────────────────────────
  function applySize() {
    if (disposed) return false;
    if (paused || doc.hidden) { pendingSizeApply = true; return false; }
    const rect = container ? container.getBoundingClientRect() : canvas.getBoundingClientRect();
    const w = Math.round(rect.width || 0), h = Math.round(rect.height || 0);
    if (w <= 0 || h <= 0) {
      // Hidden/zero-size: defer any backing-store reallocation until the panel is measured again.
      pendingSizeApply = true;
      return false;
    }
    pendingSizeApply = false;
    // Clamp abnormal sizes and cap the total pixel count.
    cssW = Math.max(18, Math.min(256, w));
    cssH = Math.max(60, Math.min(1600, h));
    let nextDpr = perfMode === "performance" ? 1 : perfMode === "quality" ? 2 : 1.5;
    if (cssW * cssH * nextDpr * nextDpr > 2_000_000) nextDpr = Math.sqrt(2_000_000 / (cssW * cssH));
    dpr = nextDpr;
    const pw = Math.max(1, Math.floor(cssW * dpr)), ph = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    return true;
  }
  function geometry() {
    const cx = cssW / 2;
    const topY = 5;
    const botY = cssH - 6;
    const topInner = topY + TUBE_WALL + 0.8;
    const botInner = botY - TUBE_WALL - 0.8;
    const surfaceInner = (f) => botInner - clampFillVal(f) * (botInner - topInner);
    return { cx, topY, botY, topInner, botInner, surfaceInner };
  }
  function rgba(arr, a) { return `rgba(${arr[0]},${arr[1]},${arr[2]},${a.toFixed(3)})`; }

  function draw(nowMs) {
    if (pendingSizeApply || paused || doc.hidden) return;
    if (!ctx) ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (canvas.width < 2 || canvas.height < 2) return;
    const w = cssW, h = cssH;
    const { cx, topY, botY, topInner, botInner, surfaceInner } = geometry();
    const pal = VIAL_THEMES[themeId] || VIAL_THEMES["obsidian-horizon"];
    const tint = STATE_TINT[state] || STATE_TINT.idle;
    const lightTheme = themeId === "horizon-light";
    const aScale = Math.max(0.25, ambient);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const rOut = Math.min(TUBE_OUT_R, w / 2 - 0.5);
    const rIn = Math.max(2.5, rOut - TUBE_WALL);
    const radius = rOut;
    const roundRectPath = (r) => {
      ctx.beginPath();
      ctx.moveTo(cx - r, topY + r);
      ctx.arcTo(cx - r, topY, cx, topY, r);
      ctx.arcTo(cx + r, topY, cx + r, topY + r, r);
      ctx.lineTo(cx + r, botY - r);
      ctx.arcTo(cx + r, botY, cx, botY, r);
      ctx.arcTo(cx - r, botY, cx - r, botY - r, r);
      ctx.lineTo(cx - r, topY + r);
      ctx.closePath();
    };

    // glass body
    roundRectPath(rOut);
    const gGlass = ctx.createLinearGradient(cx - rOut, 0, cx + rOut, 0);
    gGlass.addColorStop(0, rgba(pal.glass, lightTheme ? 0.16 : 0.10));
    gGlass.addColorStop(0.35, rgba(pal.glass, lightTheme ? 0.06 : 0.035));
    gGlass.addColorStop(0.7, rgba(pal.glass, lightTheme ? 0.10 : 0.06));
    gGlass.addColorStop(1, rgba(pal.glass, lightTheme ? 0.18 : 0.12));
    ctx.fillStyle = gGlass;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = rgba(pal.glass, lightTheme ? 0.42 : 0.34);
    ctx.stroke();

    // water clipped to inner bore
    ctx.save();
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(cx - rIn, topY + TUBE_WALL + 0.4, rIn * 2, (botY - topY) - TUBE_WALL * 2 - 0.8, Math.max(1.5, rIn - 1.4)) : ctx.rect(cx - rIn, topY + TUBE_WALL + 0.4, rIn * 2, (botY - topY) - TUBE_WALL * 2 - 0.8);
    ctx.clip();

    const surfY = surfaceInner(fill);
    const tanT = Math.tan(tiltAngle);
    const surfaceAt = (px) => surfY + tanT * (px - cx) - sampleWaveAt((px - cx) / TUBE_IN_R) * 0.85;
    // water body
    ctx.beginPath();
    ctx.moveTo(cx - rIn - 1, botInner + 2);
    const steps = 18;
    for (let i = 0; i <= steps; i++) {
      const px = cx - rIn - 1 + ((rIn + 1) * 2 * i) / steps;
      const py = surfaceAt(px);
      if (i === 0) ctx.lineTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.lineTo(cx + rIn + 1, botInner + 2);
    ctx.closePath();
    const gWater = ctx.createLinearGradient(0, Math.max(topY, surfY - 4), 0, botInner);
    gWater.addColorStop(0, rgba(pal.top, 0.86 * aScale));
    gWater.addColorStop(0.38, rgba(pal.mid, 0.82 * aScale));
    gWater.addColorStop(1, rgba(pal.deep, 0.88 * aScale));
    ctx.fillStyle = gWater;
    ctx.fill();

    // caustic shimmer on the surface
    const shimmer = 0.5 + 0.5 * Math.sin(clock * 1.7 + (state === "error" ? clock * 2.3 : 0));
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const gCaustic = ctx.createRadialGradient(cx, surfaceAt(cx) + 2, 0, cx, surfaceAt(cx) + 2, rIn * 1.5);
    gCaustic.addColorStop(0, rgba(pal.spark, (0.42 + 0.22 * shimmer) * aScale));
    gCaustic.addColorStop(0.55, rgba(pal.spark, 0.16 * aScale));
    gCaustic.addColorStop(1, rgba(pal.spark, 0));
    ctx.fillStyle = gCaustic;
    ctx.fillRect(cx - rIn - 1, Math.max(0, surfaceAt(cx) - 7), (rIn + 1) * 2, 14);
    // state tint edge glint
    const gTint = ctx.createLinearGradient(cx - rIn, 0, cx + rIn, 0);
    gTint.addColorStop(0, rgba(tint, 0.34 * aScale));
    gTint.addColorStop(0.5, rgba(tint, 0.0));
    gTint.addColorStop(1, rgba(tint, 0.26 * aScale));
    ctx.fillStyle = gTint;
    ctx.fillRect(cx - rIn, Math.max(0, surfaceAt(cx) - 3), rIn * 2, 5);
    ctx.restore();

    // meniscus highlight
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const px = cx - rIn + (rIn * 2 * i) / steps;
      const py = surfaceAt(px);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = rgba(pal.spark, 0.82 * aScale);
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // bubbles
    for (const b of bubbles) {
      const by = topY + TUBE_WALL + 1 + (1 - b.yNorm) * ((botInner - topInner));
      ctx.beginPath();
      ctx.arc(cx + b.x, by, b.r, 0, Math.PI * 2);
      ctx.fillStyle = rgba(pal.spark, 0.55 * aScale);
      ctx.fill();
    }
    ctx.restore();

    // glass specular line
    ctx.strokeStyle = rgba(pal.spark, lightTheme ? 0.42 : 0.30);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - rOut + 2.1, topY + 5);
    ctx.lineTo(cx - rOut + 2.1, botY - 8);
    ctx.stroke();

    // graduation ticks (25% / 50% / 75% / 80% high-water marker)
    const mark = (pct, strong) => {
      const y = surfaceInner(pct);
      ctx.strokeStyle = rgba(pal.glass, strong ? 0.55 : 0.32);
      ctx.lineWidth = strong ? 1.1 : 0.8;
      ctx.beginPath();
      ctx.moveTo(cx + rOut - 4.2, y);
      ctx.lineTo(cx + rOut - 0.8, y);
      ctx.stroke();
    };
    mark(0.25, false); mark(0.5, false); mark(0.75, false); mark(0.8, true);
    void botInner;
  }

  // ── Loop ──────────────────────────────────────────────────────────────────
  const now = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());
  const intervalCap = () => (perfMode === "performance" ? 16.7 : perfMode === "balanced" ? 5.6 : 0);
  function shouldAnimate() {
    return !disposed && !pendingSizeApply && !paused && !doc.hidden && !reducedMotion && (streaming || !isSettled() || Math.abs(targetFill - fill) > 0.0005);
  }
  function schedule() {
    if (raf || disposed || paused || doc.hidden) return;
    if (reducedMotion) return;
    if (!shouldAnimate()) return;
    raf = win.requestAnimationFrame(frame);
  }
  function frame(nowMs) {
    raf = 0;
    if (disposed || paused || doc.hidden) return;
    const gap = intervalCap();
    if (gap > 0 && lastTick && nowMs - lastTick < gap) { schedule(); return; }
    const dt = lastTick ? Math.min(0.05, Math.max(0.001, (nowMs - lastTick) / 1000)) : 0.016;
    lastTick = nowMs;
    clock += dt;
    step(dt);
    checkHighWater();
    draw(nowMs);
    if (shouldAnimate()) schedule();
  }
  function wake() {
    if (disposed) return;
    lastActivity = now();
    if (reducedMotion) { draw(now()); return; }
    if (!raf && shouldAnimate()) schedule();
  }
  function tipLabel() {
    if (previewActive && previewFill !== null) {
      const total = Math.round(previewFill * contextMax);
      const fmt = (n) => Math.round(n).toLocaleString("en-US");
      return `预览水位：${(previewFill * 100).toFixed(1)}% · ${fmt(total)} / ${fmt(contextMax)} tokens（非真实数据）`;
    }
    if (placeholder || totalTokens === null) {
      return "Token 水位：暂无会话数据 · 仅示意，读取需会话历史权限";
    }
    const pct = Math.max(0, Math.min(1, totalTokens / Math.max(1, contextMax)));
    const fmt = (n) => Math.round(n).toLocaleString("en-US");
    return `${fmt(totalTokens)} / ${fmt(contextMax)} tokens · ${(pct * 100).toFixed(1)}%${highWaterLatched ? " · 高水位" : ""}`;
  }
  function updateTip() {
    const label = tipLabel();
    if (tipEl) tipEl.textContent = label;
    if (container && typeof container.setAttribute === "function") {
      container.setAttribute("aria-label", `上下文 token 水位试管，${label}`);
    }
  }

  // ── Pointer handlers ──────────────────────────────────────────────────────
  const showTip = () => { updateTip(); if (tipEl) tipEl.hidden = false; lastActivity = now(); };
  const hideTip = () => { if (tipEl) tipEl.hidden = true; };
  const onEnter = () => showTip();
  const onLeave = () => hideTip();
  const onFocus = () => showTip();
  const onBlur = () => hideTip();
  const onDown = (ev) => {
    if (disposed) return;
    const rect = (container || canvas).getBoundingClientRect();
    const x = (ev.clientX - rect.left) / Math.max(1, rect.width); // 0..1
    const y = (ev.clientY - rect.top) / Math.max(1, rect.height); // 0..1 (top-down)
    const normX = clampNum((x - 0.5) * 2.2, -1, 1);
    injectFingerPoke(normX, y, x < 0.5 ? -1 : 1, 0);
    updateTip();
    ev.preventDefault?.();
  };
  if (container) {
    container.addEventListener("pointerenter", onEnter);
    container.addEventListener("pointerleave", onLeave);
    container.addEventListener("pointerdown", onDown);
    container.addEventListener("focus", onFocus);
    container.addEventListener("blur", onBlur);
  }

  // ── Tokens / state setters ────────────────────────────────────────────────
  function applyTokens(total, max) {
    const m = Number.isFinite(Number(max)) && Number(max) > 0 ? Number(max) : 512000;
    contextMax = m;
    const invalid = total === null || total === undefined || typeof total !== "number" || !Number.isFinite(total) || total < 0;
    if (invalid) {
      placeholder = true;
      totalTokens = null;
      if (!previewActive) highWaterLatched = false;
    } else {
      placeholder = false;
      totalTokens = total;
    }
    if (!previewActive) {
      applyRealTarget();
      checkHighWater();
      if (reducedMotion) {
        fill = targetFill;
        waveH.fill(0); waveV.fill(0); tiltAngle = 0; tiltVel = 0; bubbles.length = 0;
        checkHighWater();
        draw(now());
      } else {
        wake();
      }
    }
    updateTip();
  }

  applySize();
  fill = targetFill;
  lastActivity = now();
  draw(lastActivity);
  updateTip();

  function setPreviewFractionInner(fraction) {
    if (fraction === null || fraction === undefined) {
      if (!previewActive) return;
      previewActive = false;
      previewFill = null;
      clearHighWaterLatch();
      applyRealTarget();
      checkHighWater();
      if (reducedMotion) {
        fill = targetFill;
        waveH.fill(0); waveV.fill(0); tiltAngle = 0; tiltVel = 0; bubbles.length = 0;
        draw(now());
      } else {
        injectSlosh(targetFill > fill ? 0.8 : -0.6);
        wake();
      }
      updateTip();
      return;
    }
    if (!Number.isFinite(fraction)) return;
    const f = clampFillVal(fraction);
    if (!previewActive) clearHighWaterLatch();
    previewActive = true;
    previewFill = f;
    targetFill = f;
    streaming = false;
    checkHighWater();
    if (reducedMotion) {
      fill = targetFill;
      waveH.fill(0); waveV.fill(0); tiltAngle = 0; tiltVel = 0; bubbles.length = 0;
      checkHighWater();
      draw(now());
    } else {
      injectSlosh(f > fill ? 1.2 : -1.0);
      wake();
    }
    updateTip();
  }

  return {
    setTokens(total, max) {
      if (disposed) return;
      const prevFill = targetFill;
      const valid = typeof total === "number" && Number.isFinite(total) && total >= 0;
      applyTokens(valid ? total : null, max);
      if (!previewActive) {
        if (!placeholder && Math.abs(targetFill - prevFill) > 0.08) injectSlosh(targetFill > prevFill ? 0.9 : -0.7);
      }
      if (tipEl && !tipEl.hidden) updateTip();
    },
    setContextMax(max) { if (!disposed) applyTokens(placeholder ? null : totalTokens, max); },
    /** Preview water level is separate from real token data; pass null to exit preview and replay real data. */
    setPreviewFraction(fraction) { if (!disposed) setPreviewFractionInner(fraction); },
    getDisplayedFraction() { return previewActive && previewFill !== null ? previewFill : targetFill; },
    getTargetFill() { return targetFill; },
    isPreviewActive() { return previewActive; },
    resetHighWater() { clearHighWaterLatch(); },
    /** Diagnostics for tests/debug: layout, backing-store DPR and preview state. */
    getMetrics() {
      return {
        cssW, cssH, dpr, fill, targetFill, placeholder, previewActive, previewFill,
        highWaterLatched, highWaterCount, pendingPerfApply, pendingSizeApply,
        canvasWidth: canvas.width, canvasHeight: canvas.height,
      };
    },
    setState(next, force = false) {
      if (disposed) return;
      const valid = ["idle", "working", "waiting", "done", "error"].includes(next) ? next : "idle";
      if (valid === state && !force) return;
      state = valid;
      streaming = valid === "working" && !placeholder && !previewActive;
      if (valid === "done") injectSlosh(1.0);
      else if (valid === "error") injectSlosh(-0.9);
      else if (valid === "waiting") injectSlosh(0.35);
      if (reducedMotion) { if (force && valid === "done") { fill = targetFill; } draw(now()); } else wake();
      updateTip();
    },
    setTheme(next) {
      if (disposed || next === themeId) return;
      if (!VIAL_THEMES[next]) return;
      themeId = next;
      if (reducedMotion) draw(now()); else { draw(now()); wake(); }
    },
    setAmbientIntensity(value) {
      if (disposed) return;
      ambient = Math.max(0, Math.min(1, Number(value) || 0));
      draw(now());
    },
    setPerformanceMode(mode) {
      if (disposed) return;
      const next = mode === "performance" || mode === "quality" ? mode : "balanced";
      if (next === perfMode) return;
      perfMode = next;
      if (paused || doc.hidden) {
        pendingPerfApply = true; // defer backing-store reallocation until visible again
        return;
      }
      if (applySize()) {
        draw(now());
        wake();
      }
    },
    setReducedMotion(on) {
      if (disposed) return;
      const next = !!on;
      if (next === reducedMotion) return;
      reducedMotion = next;
      if (reducedMotion) {
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
        fill = targetFill; waveH.fill(0); waveV.fill(0); tiltAngle = 0; tiltVel = 0; bubbles.length = 0;
        checkHighWater();
        draw(now());
      } else wake();
    },
    /** Compatibility helper: nudges the preview water level (real token data stays untouched). */
    nudge(delta) {
      if (disposed) return;
      const cur = previewActive && previewFill !== null ? previewFill : targetFill;
      setPreviewFractionInner(clampFillVal(cur + Number(delta || 0)));
    },
    injectSlosh,
    getFill() { return fill; },
    isHighWater() { return highWaterLatched; },
    resize() {
      if (disposed) return;
      if (paused || doc.hidden) {
        pendingSizeApply = true;
        return;
      }
      if (applySize()) {
        draw(now());
        wake();
      }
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
      const applied = applySize();
      if (!applied && pendingSizeApply) return; // still zero-sized/hidden; wait for resize
      if (pendingPerfApply) {
        pendingPerfApply = false;
      }
      draw(now());
      wake();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
      if (container) {
        container.removeEventListener("pointerenter", onEnter);
        container.removeEventListener("pointerleave", onLeave);
        container.removeEventListener("pointerdown", onDown);
        container.removeEventListener("focus", onFocus);
        container.removeEventListener("blur", onBlur);
      }
      bubbles.length = 0;
      ctx = null;
      try { canvas.width = 0; canvas.height = 0; } catch { /* ignore */ }
    },
  };
}
