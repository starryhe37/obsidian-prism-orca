// Obsidian Prism for Orca — pointer-following prism rim light for interactive cards, the control
// bar and the stage edge. Ported from RMvdesi/obsidian-prism `prism-rim-canvas.js`
// (radial-gradient rounded-rect stroke, ghost/eave reflection trimmed) with idle 1.8s shrink and
// automatic off in performance / reduced-motion modes. Zero style recalcs on the host DOM.

const RIM_PALETTES = {
  "obsidian-horizon": { dark: ["rgba(255,255,255,.96)", "#4285F4", "#9B72CB", "#5CC6FC", "rgba(92,198,252,0)"], light: ["#2563EB", "#7C3AED", "#0284C7", "rgba(2,132,199,0)"] },
  "horizon-light": { dark: ["#1D4ED8", "#2563EB", "#0284C7", "#38BDF8", "rgba(56,189,248,0)"], light: ["#1D4ED8", "#2563EB", "#0284C7", "#38BDF8", "rgba(56,189,248,0)"] },
};
const STOP_POSITIONS = {
  "obsidian-horizon": { dark: [0, 0.24, 0.5, 0.74, 1], light: [0, 0.32, 0.64, 0.88, 1] },
  "horizon-light": { dark: [0, 0.32, 0.64, 0.88, 1], light: [0, 0.32, 0.64, 0.88, 1] },
};
const STATE_COLOR = {
  idle: "#8FB8FA",
  working: "#669DF6",
  waiting: "#F2B866",
  done: "#5CE0B8",
  error: "#D96B6B",
};

export function createRimController({ root, host = document, options = {} }) {
  const doc = host.ownerDocument || document;
  const win = doc.defaultView || window;
  const overlay = doc.createElement("canvas");
  overlay.className = "prism-rim-overlay";
  overlay.setAttribute("aria-hidden", "true");
  root.appendChild(overlay);

  let ctx = overlay.getContext("2d");
  let disposed = false;
  let paused = false;
  let enabled = true;
  let ambient = 0.7;
  let perfMode = "balanced";
  let reducedMotion = false;
  let themeId = options.theme || "obsidian-horizon";
  let state = options.state || "idle";
  let raf = 0;
  let lastMove = 0;
  let lastTick = 0;
  let cssW = 0, cssH = 0, dpr = 1.5;
  let pointer = { x: -9999, y: -9999, active: false };
  let rimSig = "";
  let lastComposerEmit = 0;
  let frameIntervals = { performance: 16.7, balanced: 5.6, quality: 0 };
  let measured = [];

  const now = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());
  const isLight = () => themeId === "horizon-light";

  function canDraw() {
    return !disposed && !paused && enabled && !doc.hidden && !reducedMotion && perfMode !== "performance" && ambient > 0.001;
  }

  function resize() {
    const rect = root.getBoundingClientRect();
    if (!canDraw() || !(rect.width > 0 && rect.height > 0)) { shrink(); return; }
    cssW = Math.min(4096, Math.max(1, Math.round(rect.width)));
    cssH = Math.min(4096, Math.max(1, Math.round(rect.height)));
    dpr = Math.min(perfMode === "quality" ? 2 : 1.5, Math.sqrt(4_000_000 / (cssW * cssH)));
    const pw = Math.max(1, Math.floor(cssW * dpr)), ph = Math.max(1, Math.floor(cssH * dpr));
    if (overlay.width !== pw || overlay.height !== ph) {
      overlay.width = pw;
      overlay.height = ph;
    }
    if (overlay.style) {
      overlay.style.width = cssW + "px";
      overlay.style.height = cssH + "px";
      overlay.style.display = "block";
    }
    ctx = overlay.getContext("2d");
  }

  function shrink() {
    pointer.active = false;
    ctx = null;
    if (raf) { win.cancelAnimationFrame(raf); raf = 0; }
    try { if (overlay.width) { overlay.width = 0; overlay.height = 0; } } catch { /* ignore */ }
    if (overlay.style) overlay.style.display = "none";
    measured = [];
    emitComposerRim(false);
  }

  function roundRectPath(c, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.arcTo(x + w, y, x + w, y + rr, rr);
    c.lineTo(x + w, y + h - rr);
    c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    c.lineTo(x + rr, y + h);
    c.arcTo(x, y + h, x, y + h - rr, rr);
    c.lineTo(x, y + rr);
    c.arcTo(x, y, x + rr, y, rr);
    c.closePath();
  }

  function readTargets() {
    const rootRect = root.getBoundingClientRect();
    const list = [];
    // stage inner edge (always present)
    list.push({ el: root, kind: "edge", x: 0, y: 0, w: cssW, h: cssH, r: 10 });
    const nodes = root.querySelectorAll('[data-prism-rim="1"]');
    for (const el of nodes) {
      if (!el || el === root || el.hidden) continue;
      const cs = win.getComputedStyle ? win.getComputedStyle(el) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden")) continue;
      const r = el.getBoundingClientRect();
      const x = r.left - rootRect.left, y = r.top - rootRect.top;
      if (r.width < 8 || r.height < 8 || x > cssW || y > cssH || x + r.width < 0 || y + r.height < 0) continue;
      let radius = 12;
      if (cs) {
        const pr = parseFloat(cs.borderTopLeftRadius || cs.borderRadius || "12");
        radius = Number.isFinite(pr) ? pr : 12;
      }
      list.push({ el, kind: "box", x, y, w: r.width, h: r.height, r: radius });
    }
    return list;
  }

  function draw(nowMs) {
    if (!pointer.active || !canDraw()) return;
    if (!ctx) ctx = overlay.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (!pointer.active || ambient <= 0.001) return;
    let targets = measured;
    if (!targets.length) { targets = readTargets(); measured = targets; }
    const pal = RIM_PALETTES[themeId] || RIM_PALETTES["obsidian-horizon"];
    const stops = (STOP_POSITIONS[themeId] || STOP_POSITIONS["obsidian-horizon"])[isLight() ? "light" : "dark"];
    const colors = pal[isLight() ? "light" : "dark"];
    const stateColor = STATE_COLOR[state] || STATE_COLOR.idle;
    const px = pointer.x, py = pointer.y;
    let composerEmit = { active: false, strength: 0, side: 1, localX: 0 };

    for (const t of targets) {
      // nearest point on the rounded rect
      const nx = Math.max(t.x, Math.min(px, t.x + t.w));
      const ny = Math.max(t.y, Math.min(py, t.y + t.h));
      const inside = px >= t.x && px <= t.x + t.w && py >= t.y && py <= t.y + t.h;
      const dist = inside ? 0 : Math.hypot(px - nx, py - ny);
      const reach = t.kind === "edge" ? 130 : 110;
      const proximity = Math.exp(-dist / reach);
      if (proximity < 0.04) continue;
      const strength = Math.min(1, proximity * ambient);
      const radius = t.kind === "edge" ? 140 : Math.min(170, Math.max(80, Math.min(t.w, t.h) * 1.1));
      const grad = ctx.createRadialGradient(px, py, 0, px, py, radius);
      for (let i = 0; i < colors.length; i++) {
        let col = colors[i];
        if (i === 1) col = stateColor;
        grad.addColorStop(stops[i], col);
      }
      ctx.save();
      ctx.globalAlpha = strength * (isLight() ? 0.9 : 0.85);
      roundRectPath(ctx, t.x + 0.75, t.y + 0.75, Math.max(1, t.w - 1.5), Math.max(1, t.h - 1.5), Math.max(0, t.r - 0.75));
      // soft glow pass
      ctx.globalCompositeOperation = isLight() ? "source-over" : "lighter";
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4.5;
      ctx.globalAlpha = strength * 0.24;
      ctx.stroke();
      // crisp 1px prism rim
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = strength * 0.95;
      ctx.lineWidth = 1.15;
      ctx.strokeStyle = grad;
      ctx.stroke();
      ctx.restore();
      if (t.kind === "box" && t.el && (t.el.id === "controls" || t.el.id === "preview-menu")) {
        const localX = (px - (t.x + t.w / 2)) / Math.max(1, t.w / 2);
        if (strength > composerEmit.strength) {
          composerEmit = { active: true, strength: Math.min(1, strength * 1.15), side: localX >= 0 ? 1 : -1, localX: Math.max(-1, Math.min(1, localX)) };
        }
      }
    }
    // emit only when the rounded signature changes, throttled
    const sig = composerEmit.active ? `1|${Math.round(composerEmit.localX * 8)}|${Math.round(composerEmit.strength * 10)}|${composerEmit.side}` : "0";
    if (sig !== rimSig && nowMs - lastComposerEmit >= 60) {
      rimSig = sig;
      lastComposerEmit = nowMs;
      emitComposerRim(true, composerEmit);
    }
    // idle 1.8s → shrink & sleep
    if (nowMs - lastMove > 1800) shrink();
  }

  function emitComposerRim(active, spec) {
    try {
      if (!options.onComposerRim) return;
      if (!active) options.onComposerRim({ active: false, strength: 0, side: 1, localX: 0, toneKey: "default", dark: !isLight() });
      else options.onComposerRim({ active: true, strength: spec.strength, side: spec.side, localX: spec.localX, toneKey: "default", dark: !isLight() });
    } catch { /* ignore */ }
  }

  function schedule() {
    if (raf || !canDraw() || !pointer.active) return;
    raf = win.requestAnimationFrame(frame);
  }
  function frame(nowMs) {
    raf = 0;
    if (!canDraw() || !pointer.active) return;
    if (nowMs - lastMove > 1800) { shrink(); return; }
    const gap = frameIntervals[perfMode] ?? 0;
    if (gap > 0 && nowMs - lastTick < gap) { schedule(); return; }
    lastTick = nowMs;
    draw(nowMs);
    if (raf === 0 && pointer.active && canDraw() && nowMs - lastMove <= 1800) schedule();
  }

  const onPointerMove = (ev) => {
    if (!canDraw()) return;
    const rect = root.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    if (x < -24 || y < -24 || x > rect.width + 24 || y > rect.height + 24) {
      if (pointer.active) { pointer.active = false; shrink(); }
      return;
    }
    const wasInactive = !pointer.active;
    pointer.x = x; pointer.y = y; pointer.active = true;
    lastMove = now();
    if (wasInactive || !overlay.width) {
      resize();
      measured = readTargets();
    }
    schedule();
  };
  const onPointerLeave = () => {
    pointer.active = false;
    shrink();
  };
  const onVisibility = () => {
    if (doc.hidden) shrink();
  };
  win.addEventListener("pointermove", onPointerMove, { passive: true });
  doc.addEventListener("pointerleave", onPointerLeave, { passive: true });
  doc.addEventListener("visibilitychange", onVisibility);

  return {
    setTheme(next) {
      if (disposed || next === themeId) return;
      if (!RIM_PALETTES[next]) return;
      themeId = next;
      if (pointer.active && canDraw()) { resize(); measured = readTargets(); draw(now()); }
    },
    setState(next) {
      if (disposed || next === state) return;
      state = ["idle", "working", "waiting", "done", "error"].includes(next) ? next : "idle";
      if (pointer.active && canDraw()) draw(now());
    },
    setAmbientIntensity(v) {
      if (disposed) return;
      const next = Math.max(0, Math.min(1, Number(v) || 0));
      if (next === ambient) return;
      ambient = next;
      if (ambient <= 0.001) shrink();
      else if (pointer.active) { resize(); measured = readTargets(); draw(now()); }
    },
    setPerformanceMode(mode) {
      if (disposed) return;
      const next = mode === "performance" || mode === "quality" ? mode : "balanced";
      if (next === perfMode) return;
      perfMode = next;
      if (perfMode === "performance") shrink();
      else if (pointer.active) { resize(); measured = readTargets(); draw(now()); }
    },
    setReducedMotion(on) {
      if (disposed) return;
      const next = !!on;
      if (next === reducedMotion) return;
      reducedMotion = next;
      if (reducedMotion) shrink();
    },
    setEnabled(on) {
      enabled = !!on;
      if (!enabled) shrink();
    },
    wake() { lastMove = now(); },
    resize() {
      if (disposed) return;
      measured = [];
      if (pointer.active && canDraw()) { resize(); measured = readTargets(); draw(now()); }
    },
    pause() {
      paused = true;
      shrink();
    },
    resume() {
      if (disposed) return;
      paused = false;
      measured = [];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      shrink();
      win.removeEventListener("pointermove", onPointerMove);
      doc.removeEventListener("pointerleave", onPointerLeave);
      doc.removeEventListener("visibilitychange", onVisibility);
      ctx = null;
      try { overlay.remove(); } catch { /* ignore */ }
    },
  };
}
