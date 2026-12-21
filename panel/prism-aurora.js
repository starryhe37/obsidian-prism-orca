// Obsidian Prism for Orca — panel horizon aurora (WebGL2 + 2D fallback).
// Ported from RMvdesi/obsidian-prism `ripple-core.js` (horizon shader: fBm noise, aurora curtains,
// linear-light mixing, TPDF dithering, perspective halftone) and `conv-aura.js` (state optics),
// adapted to a vertical 260–380px stage with a five-state visual language.

export const STATE_META = {
  idle: { id: "idle", label: "Idle", zh: "静谧", rgb: [143, 184, 250], colorA: [0.52, 0.68, 0.96], colorB: [0.38, 0.52, 0.82], prismA: [0.40, 0.54, 0.86], prismB: [0.56, 0.74, 0.96] },
  working: { id: "working", label: "Working", zh: "运转", rgb: [102, 157, 246], colorA: [0.40, 0.62, 0.96], colorB: [0.36, 0.78, 0.99], prismA: [0.40, 0.62, 0.96], prismB: [0.36, 0.78, 0.99] },
  waiting: { id: "waiting", label: "Waiting", zh: "等待", rgb: [242, 184, 102], colorA: [0.95, 0.72, 0.40], colorB: [0.91, 0.78, 0.48], prismA: [0.95, 0.62, 0.36], prismB: [0.93, 0.82, 0.54] },
  done: { id: "done", label: "Done", zh: "完成", rgb: [92, 224, 184], colorA: [0.36, 0.88, 0.72], colorB: [0.45, 0.92, 0.82], prismA: [0.36, 0.90, 0.80], prismB: [0.62, 0.96, 0.88] },
  error: { id: "error", label: "Error", zh: "异常", rgb: [217, 107, 107], colorA: [0.85, 0.42, 0.42], colorB: [0.72, 0.36, 0.38], prismA: [0.80, 0.42, 0.44], prismB: [0.62, 0.32, 0.36] },
};

export const AURORA_THEMES = {
  "obsidian-horizon": { dark: true, accent: [0.36, 0.78, 0.99], iris: [0.61, 0.45, 0.80] },
  "horizon-light": { dark: false, accent: [0.02, 0.52, 0.86], iris: [0.49, 0.23, 0.93] },
};

const HORIZON_FROM_BOTTOM = 0.34; // horizon anchored at 66% from the top of the stage
const VERT_SHADER = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG_SHADER = `#version 300 es
precision highp float;
uniform highp vec2 uRes;
uniform float uDpr;
uniform highp float uTime;
uniform float uDark;
uniform float uReach;
uniform float uIntensity;
uniform float uPresence;
uniform float uPresenceBelow;
uniform float uPrism;
uniform float uSurge;
uniform float uSpeed;
uniform float uHorizon;
uniform vec3 uBaseA;
uniform vec3 uBaseB;
uniform vec3 uPrismA;
uniform vec3 uPrismB;
out vec4 outColor;

float hash(highp vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float ign(highp vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
float noise(highp vec2 p) {
  highp vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm3(highp vec2 p) {
  float v = 0.0625, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
float halftone(highp vec2 px, highp vec2 res, float y, highp float t, float cell, float msk) {
  float persp = 1.0 / (0.55 + y);
  highp vec2 g = vec2((px.x - res.x * 0.5) * persp, res.y * log(0.55 + y));
  g.y += 10.0 * sin(g.x * 0.007 + t * 0.42) + 3.2 * sin(g.x * 0.019 - t * 0.28) - t * 1.5;
  vec2 c = fract(g / cell) - 0.5;
  float dist = length(c);
  float aa = clamp(fwidth(dist) * 1.15, 0.035, 0.14);
  float r = 0.08 + 0.16 * msk;
  return (1.0 - smoothstep(r - aa, r + aa * 0.35, dist)) * msk;
}
highp vec3 lmix(highp vec3 a, highp vec3 b, highp float f) {
  return sqrt(max(mix(a * a, b * b, clamp(f, 0.0, 1.0)), vec3(0.0)));
}
void main() {
  highp vec2 uv = gl_FragCoord.xy / max(uRes, vec2(1.0));
  highp float t = uTime * uSpeed;
  highp vec2 px = gl_FragCoord.xy / max(uDpr, 0.5);
  highp vec2 res = uRes / max(uDpr, 0.5);
  highp vec2 p = (px - res * 0.5) / max(res.y, 1.0);
  float yRel = (uv.y - uHorizon) / max(uReach, 0.05);
  if (yRel > 0.95) { outColor = vec4(0.0); return; }
  highp float waveA = sin(uv.x * 5.2 - t * 0.68);
  highp float waveB = sin(uv.x * 8.6 + t * 0.46 + 1.4);
  highp float jutWave = (waveA * 0.65 + waveB * 0.35) * 0.24;
  highp float jut = (fbm3(vec2(px.x / 180.0 + t * 0.18, t * 0.11)) - 0.5) * 0.68 + jutWave;
  highp float hUp = max(yRel - 0.085 * jut, 0.0);
  highp float hDn = max(-yRel - 0.045, 0.0);
  highp float xEdge = mix(0.55, 1.0, smoothstep(0.0, 0.30, uv.x) * (1.0 - smoothstep(0.70, 1.0, uv.x)));
  highp float curtain = 0.5 + 0.32 * waveA + 0.18 * waveB;
  highp float glowUp = exp(-hUp * hUp * 7.0) * (0.72 + 0.42 * curtain) * xEdge;
  highp float topFeather = 1.0 - smoothstep(0.40, 0.84, yRel);
  highp float glow = glowUp * topFeather + exp(-hDn * hDn * 10.0) * uPresenceBelow * xEdge;
  if (glow < 0.0008) { outColor = vec4(0.0); return; }
  highp float n = fbm3(p * 3.0 + t * 0.16);
  highp float field = (1.0 - exp(-1.7 * glow * (0.75 + 0.45 * n))) / 1.1304178;
  highp float pPhase = uv.x * 1.18 - t * 0.18 + 0.28 * fbm3(p * 2.1 + vec2(0.0, t * 0.12)) + 0.14 * yRel;
  vec3 prismCol = lmix(uPrismA, uPrismB, 0.5 + 0.5 * sin(pPhase * 6.2831853));
  vec3 baseCol = lmix(uBaseA, uBaseB, 0.5 + 0.5 * sin((uv.x * 0.9 + t * 0.15 + yRel * 0.35) * 6.2831853));
  if (abs(uSurge) > 0.0001) {
    float sp = clamp(uSurge, 0.0, 1.0), cp = clamp(-uSurge, 0.0, 1.0);
    float xRel = (uv.x - 0.5) * 2.0;
    float frontY = -0.02 - 0.10 * xRel * xRel + 0.06 * jut;
    float dy = yRel - frontY;
    float arc = (dy >= 0.0 ? exp(-dy * dy * 22.0) : exp(-dy * dy * 5.0)) * smoothstep(0.0, 0.22, uv.x) * (1.0 - smoothstep(0.78, 1.0, uv.x));
    float k = sp + cp * 0.75;
    field = clamp(field + arc * 0.42 * k, 0.0, 1.0);
    baseCol = mix(baseCol, prismCol, clamp(arc * 0.55 * k, 0.0, 0.8));
  }
  vec3 col = mix(baseCol, prismCol, clamp(uPrism * 1.35, 0.0, 1.0));
  float hot = 0.75 * smoothstep(0.62, 1.0, field);
  float grain = hash(px + fract(t * 7.0) * 91.0) - 0.5;
  float band = smoothstep(0.28, 0.52, field) * (1.0 - smoothstep(0.66, 0.96, field)) * (1.0 - smoothstep(0.14, 0.42, yRel));
  float dA = band > 0.04 ? halftone(px, res, uv.y, t, 7.0, clamp(band * 0.8, 0.0, 0.9)) : 0.0;
  vec3 c; float a; vec3 dc; float da;
  if (uDark > 0.5) {
    vec3 fill = col * (1.0 + 0.28 * hot) * mix(0.92, 1.22, uIntensity) + grain * 0.022;
    a = clamp(field * 0.46 * mix(0.68, 1.22, clamp(uIntensity, 0.0, 1.0)) * uPresence, 0.0, 0.9);
    da = clamp(dA * sqrt(a) * 0.46, 0.0, 0.78);
    dc = min(mix(col, prismCol, 0.45) * 1.15 + 0.05, vec3(1.0));
    c = fill;
  } else {
    vec3 inkCol = mix(col, col * 0.82, 0.55);
    c = clamp(inkCol * (0.86 + 0.20 * hot) + grain * 0.018, 0.0, 1.0);
    a = clamp(field * 0.42 * mix(0.65, 1.15, clamp(uIntensity, 0.0, 1.0)) * uPresence, 0.0, 0.56);
    da = clamp(dA * sqrt(a) * 0.40, 0.0, 0.5);
    dc = clamp(mix(inkCol, prismCol * 0.9, 0.5), 0.0, 1.0);
  }
  highp float outA = clamp(a + da * (1.0 - a), 0.0, 1.0);
  highp vec3 premul = clamp(c, 0.0, 1.0) * a * (1.0 - da) + clamp(dc, 0.0, 1.0) * da;
  if (outA > 0.0006) {
    highp vec2 dp = gl_FragCoord.xy + fract(t * 1.7) * vec2(37.0, 19.0);
    highp vec3 d3 = vec3(
      ign(dp) - ign(dp.yx + vec2(11.3, 27.1)),
      ign(dp + vec2(17.1, 31.7)) - ign(dp.yx + vec2(43.9, 7.3)),
      ign(dp + vec2(53.3, 13.9)) - ign(dp.yx + vec2(29.7, 61.1))
    );
    highp float dF = smoothstep(0.0006, 0.008, outA);
    outA = clamp(outA + d3.x * (0.85 / 255.0) * dF, 0.0, 1.0);
    premul = clamp(premul + d3 * (1.15 / 255.0) * dF, vec3(0.0), vec3(outA));
  }
  outColor = clamp(vec4(premul, outA), 0.0, 1.0);
}`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("could not create shader");
  try {
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader compile failed");
    return sh;
  } catch (error) {
    gl.deleteShader(sh);
    throw error;
  }
}

const UNIFORM_NAMES = [
  "uRes", "uDpr", "uTime", "uDark", "uReach", "uIntensity", "uPresence", "uPresenceBelow", "uPrism",
  "uSurge", "uSpeed", "uHorizon", "uBaseA", "uBaseB", "uPrismA", "uPrismB",
];
const LOST_RECOVERY_MS = 1200;
const MAX_CANVAS_PIXELS = 4_000_000;

function normalizePerfMode(mode) {
  return mode === "performance" || mode === "quality" ? mode : "balanced";
}

export function createAuroraController(initialCanvas, options = {}) {
  const doc = initialCanvas.ownerDocument || document;
  const win = doc.defaultView || window;
  let canvas = initialCanvas;
  let disposed = false;
  let paused = false;
  let state = STATE_META[options.state] ? options.state : "idle";
  let themeId = AURORA_THEMES[options.theme] ? options.theme : "obsidian-horizon";
  let ambient = 0.7;
  let perfMode = normalizePerfMode(options.perfMode || "balanced");
  let reducedMotion = options.reducedMotion === true || options.reduced === true;
  let raf = 0;
  let lastTick = 0;
  let clock = 0;
  let lastActiveAt = 0;
  let sleeping = false;
  let stateEntered = 0;
  let pendingRendererApply = false;
  let sizePending = false;
  let cssW = 0, cssH = 0, dpr = 1.5;

  /** "none" | "gl" | "2d" — which renderer the current canvas node hosts. */
  let rendererKind = "none";
  let canvasHasGL = false;
  let gl = null;
  let program = null;
  let uniformLoc = {};
  let glLost = false;
  let lostRecoveryTimer = 0;
  let ctx2d = null;

  const now = () => (win.performance && win.performance.now ? win.performance.now() : Date.now());
  const intervalCap = () => (perfMode === "performance" ? 16.7 : perfMode === "balanced" ? 5.6 : 0);

  function computeOptics(nowMs) {
    const s = STATE_META[state] || STATE_META.idle;
    const theme = AURORA_THEMES[themeId] || AURORA_THEMES["obsidian-horizon"];
    const dark = theme.dark ? 1 : 0;
    const t = clock;
    const elapsed = Math.max(0, (nowMs - stateEntered) / 1000);
    let presence = 0.96, prism = 0.38, surge = 0, speed = 1.0, breathe = 0.80 + 0.20 * Math.sin((Math.PI * 2 * t) / 4.6);
    let presenceBelow = 0.18;
    if (state === "working") {
      presence = 1.0; prism = 0.56; speed = 1.5; // 1.5× flow
      breathe = 0.88 + 0.12 * Math.sin((Math.PI * 2 * t) / 3.2);
      surge = 0.09 + 0.06 * Math.sin((Math.PI * 2 * t) / 4.0);
      presenceBelow = 0.24;
    } else if (state === "waiting") {
      presence = 0.94; prism = 0.26; speed = 0.55; // slow converging breath
      breathe = 0.70 + 0.30 * Math.pow(0.5 + 0.5 * Math.sin((Math.PI * 2 * t) / 4.8 - Math.PI / 2), 1.4);
      presenceBelow = 0.15;
    } else if (state === "done") {
      presence = 0.92; prism = 0.52; speed = 1.25;
      const p = Math.min(1, elapsed / 1.5);
      const pulse = Math.sin(p * Math.PI); // single 1.5s mint pulse
      presence = 0.78 + 0.34 * pulse;
      surge = 0.65 * pulse;
      breathe = 0.86 + 0.14 * Math.sin(p * Math.PI);
      presenceBelow = 0.18 + 0.22 * pulse;
    } else if (state === "error") {
      presence = 1.0; prism = 0.34; speed = 0.35; // low-saturation coral edge glow
      breathe = 0.80 + 0.20 * Math.sin((Math.PI * 2 * t) / 5.2);
      surge = -0.10 - 0.03 * Math.sin((Math.PI * 2 * t) / 3.0);
      presenceBelow = 0.14;
    }
    presence = Math.min(1, presence * breathe);
    const inten = (state === "error" ? 0.82 : state === "waiting" ? 0.86 : 1.0) * (0.55 + 0.45 * ambient);
    const alpha = dark ? Math.sqrt(ambient) : ambient;
    const a = s.colorA, b = s.colorB;
    const pa = s.prismA, pb = dark ? theme.accent : theme.iris;
    const blend = state === "idle" || state === "waiting" ? 0.35 : 0.5;
    return {
      dark, presence: presence * alpha, intensity: inten, prism, surge, speed, presenceBelow: presenceBelow * alpha,
      baseA: a, baseB: b,
      prismA: [pa[0] * (1 - blend) + theme.accent[0] * blend, pa[1] * (1 - blend) + theme.accent[1] * blend, pa[2] * (1 - blend) + theme.accent[2] * blend],
      prismB: [pb[0], pb[1], pb[2]],
      stateMeta: s, theme,
    };
  }

  // ── Canvas / renderer lifecycle ───────────────────────────────────────────
  function removeGlListeners(node = canvas) {
    try {
      node.removeEventListener("webglcontextlost", onContextLost, false);
      node.removeEventListener("webglcontextrestored", onContextRestored, false);
    } catch { /* ignore */ }
  }
  function attachGlListeners() {
    try {
      canvas.addEventListener("webglcontextlost", onContextLost, false);
      canvas.addEventListener("webglcontextrestored", onContextRestored, false);
    } catch { /* ignore */ }
  }
  function zeroCanvas(node) {
    try { node.width = 0; node.height = 0; } catch { /* ignore */ }
  }
  function clearLostTimer() {
    if (lostRecoveryTimer) {
      try { win.clearTimeout ? win.clearTimeout(lostRecoveryTimer) : clearTimeout(lostRecoveryTimer); } catch { /* ignore */ }
      lostRecoveryTimer = 0;
    }
  }
  function disposeGL(releaseContext = true) {
    removeGlListeners();
    clearLostTimer();
    if (gl) {
      try { if (program) gl.deleteProgram(program); } catch { /* ignore */ }
      if (releaseContext) {
        try { gl.getExtension("WEBGL_lose_context")?.loseContext?.(); } catch { /* ignore */ }
      }
    }
    gl = null;
    program = null;
    uniformLoc = {};
    glLost = false;
  }
  /** Replace the active canvas node: old listeners/context/backing store are released first. */
  function swapCanvas() {
    const old = canvas;
    removeGlListeners(old);
    disposeGL(true);
    ctx2d = null;
    canvasHasGL = false;
    zeroCanvas(old);
    let fresh = null;
    try { fresh = old.cloneNode(false); } catch { fresh = null; }
    if (!fresh) {
      fresh = doc.createElement("canvas");
      if (old.id) fresh.id = old.id;
      if (old.className) fresh.className = old.className;
    }
    try { if (old.parentNode) old.parentNode.replaceChild(fresh, old); } catch { /* detached */ }
    canvas = fresh;
    try { options.onCanvasReplaced?.(canvas); } catch { /* ignore */ }
    return canvas;
  }
  /** Build the WebGL program on the current canvas. Always cleans up intermediate objects on failure. */
  function initGL() {
    let context = null, vs = null, fs = null, prog = null;
    try {
      const attrs = { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: "low-power" };
      context = canvas.getContext("webgl2", attrs);
      if (!context) return false;
      vs = compileShader(context, context.VERTEX_SHADER, VERT_SHADER);
      fs = compileShader(context, context.FRAGMENT_SHADER, FRAG_SHADER);
      prog = context.createProgram();
      if (!prog) throw new Error("could not create program");
      context.attachShader(prog, vs);
      context.attachShader(prog, fs);
      context.linkProgram(prog);
      if (!context.getProgramParameter(prog, context.LINK_STATUS)) throw new Error("program link failed");
      context.deleteShader(vs);
      context.deleteShader(fs);
      vs = null;
      fs = null;
      gl = context;
      program = prog;
      glLost = false;
      uniformLoc = {};
      for (const name of UNIFORM_NAMES) uniformLoc[name] = context.getUniformLocation(prog, name);
      return true;
    } catch {
      try { if (vs && context) context.deleteShader(vs); } catch { /* ignore */ }
      try { if (fs && context) context.deleteShader(fs); } catch { /* ignore */ }
      try { if (prog && context) context.deleteProgram(prog); } catch { /* ignore */ }
      try { context?.getExtension("WEBGL_lose_context")?.loseContext?.(); } catch { /* ignore */ }
      gl = null;
      program = null;
      uniformLoc = {};
      glLost = false;
      return false;
    }
  }
  /** (Re)initialize the renderer for the current perfMode, safely replacing the canvas node as needed. */
  function setupRenderer(preferred) {
    clearLostTimer();
    if (preferred === "gl" && perfMode !== "performance") {
      // A canvas that already owns a 2d or lost context can never become a fresh WebGL canvas.
      if (ctx2d || canvasHasGL || rendererKind !== "none") {
        swapCanvas();
        ctx2d = null;
      } else {
        removeGlListeners(canvas);
      }
      canvasHasGL = true;
      attachGlListeners();
      if (initGL()) {
        rendererKind = "gl";
        applySize();
        return "gl";
      }
      // GL creation/compile/link failed: release context + node and fall back to 2D.
      disposeGL(true);
      swapCanvas();
      ctx2d = null;
      canvasHasGL = false;
    }
    if (rendererKind === "gl" || canvasHasGL) {
      disposeGL(true);
      swapCanvas();
      ctx2d = null;
      canvasHasGL = false;
    } else {
      disposeGL(true);
    }
    rendererKind = "2d";
    ctx2d = canvas.getContext("2d");
    if (!ctx2d) {
      swapCanvas();
      ctx2d = canvas.getContext("2d");
    }
    applySize();
    return "2d";
  }
  function applySize() {
    if (disposed) return false;
    if (paused || doc.hidden) { sizePending = true; return false; }
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { width: 0, height: 0 };
    const w = Math.round(rect.width || 0), h = Math.round(rect.height || 0);
    if (w <= 0 || h <= 0) {
      sizePending = true;
      return false;
    }
    sizePending = false;
    cssW = Math.min(w, 4096);
    cssH = Math.min(h, 4096);
    let nextDpr = perfMode === "performance" ? 1 : perfMode === "quality" ? 2 : 1.5;
    if (cssW * cssH * nextDpr * nextDpr > MAX_CANVAS_PIXELS) {
      nextDpr = Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH));
    }
    dpr = nextDpr;
    const pw = Math.max(1, Math.floor(cssW * dpr)), ph = Math.max(1, Math.floor(cssH * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    if (gl && !glLost) gl.viewport(0, 0, pw, ph);
    return true;
  }

  function clearCanvas() {
    if (!mode2dActive() && gl && !glLost) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else if (ctx2d) {
      ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
    }
  }
  const mode2dActive = () => rendererKind === "2d" && !gl;

  function drawGL(opt) {
    gl.useProgram(program);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const u = (name, v) => { const loc = uniformLoc[name]; if (loc) gl.uniform1f(loc, v); };
    const u2 = (name, a, b) => { const loc = uniformLoc[name]; if (loc) gl.uniform2f(loc, a, b); };
    const u3 = (name, arr) => { const loc = uniformLoc[name]; if (loc) gl.uniform3f(loc, arr[0], arr[1], arr[2]); };
    u2("uRes", canvas.width, canvas.height);
    u("uDpr", dpr);
    u("uTime", clock);
    u("uDark", opt.dark);
    u("uReach", 0.42); // concentrates the glow around the 52–68% horizon band; top ≥35% stays open night sky
    u("uHorizon", HORIZON_FROM_BOTTOM);
    u("uIntensity", opt.intensity);
    u("uPresence", opt.presence);
    u("uPresenceBelow", opt.presenceBelow);
    u("uPrism", opt.prism);
    u("uSurge", opt.surge);
    u("uSpeed", opt.speed);
    u3("uBaseA", opt.baseA);
    u3("uBaseB", opt.baseB);
    u3("uPrismA", opt.prismA);
    u3("uPrismB", opt.prismB);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function draw2D(opt) {
    const c = ctx2d;
    if (!c) return;
    const w = canvas.width, h = canvas.height;
    if (w < 2 || h < 2) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    if (opt.presence <= 0.002) return;
    const horizonY = h * (1 - HORIZON_FROM_BOTTOM);
    const col = opt.stateMeta.rgb;
    const col2 = opt.prismB.map((v) => Math.round(v * 255));
    const rgb = (arr, a) => `rgba(${Math.round(arr[0] * 255)},${Math.round(arr[1] * 255)},${Math.round(arr[2] * 255)},${a.toFixed(3)})`;
    c.save();
    c.globalCompositeOperation = opt.dark ? "screen" : "source-over";
    const wobble = Math.sin(clock * opt.speed * 0.6) * h * 0.008;
    const glow = (cx, cy, rx, ry, colorArr, alpha) => {
      c.save();
      c.translate(cx, cy);
      c.scale(1, ry / rx);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, rgb(colorArr, alpha));
      g.addColorStop(0.45, rgb(colorArr, alpha * 0.42));
      g.addColorStop(1, rgb(colorArr, 0));
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, rx, 0, Math.PI * 2);
      c.fill();
      c.restore();
    };
    const base = opt.presence * (0.55 + 0.45 * opt.intensity);
    const rx = Math.max(w * 0.72, 80), ry = Math.max(h * 0.16, 48);
    glow(w * 0.5, horizonY + wobble, rx * 1.15, ry * 1.25, col2, base * opt.prism * 0.55);
    glow(w * 0.5, horizonY + wobble * 0.6, rx, ry, col, base * 0.62);
    for (let band = 0; band < 3; band++) {
      const amp = h * (0.012 + band * 0.008) * (0.6 + 0.4 * opt.intensity);
      const yBase = horizonY - band * h * 0.028 + wobble * (band + 1) * 0.5;
      const alpha = base * (0.34 - band * 0.09) * (0.8 + 0.2 * Math.sin(clock * opt.speed * 0.9 + band * 1.7));
      if (alpha <= 0.004) continue;
      c.beginPath();
      for (let x = 0; x <= w; x += Math.max(4, w / 48)) {
        const u = x / w;
        const y = yBase + Math.sin(u * 5.2 + clock * opt.speed * (0.68 + band * 0.2) + band) * amp;
        if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.strokeStyle = rgb(band === 1 ? col2 : col, alpha);
      c.lineWidth = Math.max(1, dpr * (1.4 - band * 0.3));
      c.stroke();
    }
    if (!opt.dark) {
      const g2 = c.createLinearGradient(0, horizonY - h * 0.05, 0, h * 0.52);
      g2.addColorStop(0, rgb(col, base * 0.16));
      g2.addColorStop(1, rgb(col, 0));
      c.fillStyle = g2;
      c.fillRect(0, horizonY - h * 0.05, w, h * 0.52);
    }
    c.restore();
  }

  function renderFrame(nowMs) {
    if (disposed || paused || doc.hidden || sizePending) return;
    if (glLost && rendererKind === "gl") return; // waiting for restore or bounded 2D degrade
    if (ambient <= 0.001) {
      clearCanvas();
      return;
    }
    if (canvas.width < 2 || canvas.height < 2) return;
    const opt = computeOptics(nowMs);
    if (mode2dActive() || !gl) draw2D(opt);
    else drawGL(opt);
  }

  function isSleepingNow(nowMs) {
    return state === "idle" && nowMs - lastActiveAt > 1200;
  }
  function schedule() {
    if (raf || disposed || paused || sizePending) return;
    if (doc.hidden) return;
    if (reducedMotion || ambient <= 0.001) return;
    if (glLost && rendererKind === "gl") return;
    raf = win.requestAnimationFrame(frame);
  }
  function frame(nowMs) {
    raf = 0;
    if (disposed || paused || doc.hidden) return;
    if (glLost && rendererKind === "gl") return;
    if (ambient <= 0.001) { clearCanvas(); return; }
    if (sizePending && !applySize()) return;
    const gap = intervalCap();
    if (gap > 0 && lastTick && nowMs - lastTick < gap) {
      schedule();
      return;
    }
    const dt = lastTick ? Math.min(0.05, Math.max(0, (nowMs - lastTick) / 1000)) : 0.016;
    lastTick = nowMs;
    clock += dt;
    if (isSleepingNow(nowMs)) {
      sleeping = true;
      return; // idle 1.2s → sleep at 0 fps, last frame stays
    }
    renderFrame(nowMs);
    schedule();
  }
  function wake(force = false) {
    if (disposed) return;
    const t = now();
    if (force || sleeping || state !== "idle") {
      lastActiveAt = t;
      sleeping = false;
    } else if (state === "idle") {
      lastActiveAt = t;
      sleeping = false;
    }
    if (reducedMotion || ambient <= 0.001) {
      renderFrame(t);
      return;
    }
    if (glLost && rendererKind === "gl") return; // recovery timer or restore event will resume
    if (sizePending && !applySize()) return;
    schedule();
  }
  function refreshStatic() {
    if (disposed || paused) return;
    if (reducedMotion) {
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
      renderFrame(now());
      return;
    }
    if (ambient <= 0.001) { clearCanvas(); return; }
    sleeping = false;
    lastActiveAt = now();
    if (sizePending && !applySize()) return;
    renderFrame(lastActiveAt);
    schedule();
  }

  // ── WebGL context loss/restore + bounded auto-degrade ─────────────────────
  function onContextLost(ev) {
    ev?.preventDefault?.();
    if (disposed || rendererKind !== "gl" || mode2dActive()) return;
    glLost = true;
    if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
    clearLostTimer();
    const timerFn = win.setTimeout ? win.setTimeout.bind(win) : setTimeout;
    lostRecoveryTimer = timerFn(() => {
      lostRecoveryTimer = 0;
      if (disposed || rendererKind !== "gl") return;
      // Host never restored the context within the grace period: degrade to a fresh 2D canvas.
      glLost = false;
      setupRenderer("2d");
      refreshStatic();
    }, LOST_RECOVERY_MS);
    try { lostRecoveryTimer.unref?.(); } catch { /* browser ids */ }
  }
  function onContextRestored() {
    if (disposed || rendererKind !== "gl") return;
    clearLostTimer();
    // Rebuild program state on the restored context (the old program handle is invalid).
    try { if (program && gl) gl.deleteProgram(program); } catch { /* ignore */ }
    program = null;
    uniformLoc = {};
    glLost = false;
    if (gl) {
      if (initGL()) {
        rendererKind = "gl";
        applySize();
        wake(true);
        return;
      }
    }
    gl = null;
    setupRenderer("2d");
    refreshStatic();
  }

  function rebindRendererForMode() {
    const wantGL = perfMode !== "performance";
    if (wantGL) {
      if (rendererKind === "gl" && gl && !glLost) { applySize(); return; }
      setupRenderer("gl");
    } else {
      if (rendererKind === "2d" && ctx2d) { applySize(); return; }
      setupRenderer("2d");
    }
  }

  // ── Init ──────────────────────────────────────────────────────────────────
  setupRenderer(perfMode === "performance" ? "2d" : "gl");
  stateEntered = now();
  lastActiveAt = stateEntered;
  renderFrame(stateEntered);
  if (!reducedMotion && ambient > 0.001) schedule();

  return {
    /** Update the five-state visual language; `force` restarts the done pulse for a new pulseId. */
    setState(next, force = false) {
      if (disposed) return;
      const valid = STATE_META[next] ? next : "idle";
      if (valid === state && !force) return;
      state = valid;
      stateEntered = now();
      sleeping = false;
      lastActiveAt = stateEntered;
      if (reducedMotion) { renderFrame(stateEntered); return; }
      renderFrame(stateEntered);
      wake(true);
    },
    setTheme(next) {
      if (disposed || next === themeId) return;
      if (!AURORA_THEMES[next]) return;
      themeId = next;
      refreshStatic();
    },
    setAmbientIntensity(value) {
      if (disposed) return;
      const next = Math.max(0, Math.min(1, Number(value) || 0));
      if (next === ambient) return;
      ambient = next;
      if (ambient <= 0.001) {
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
        clearCanvas();
        return;
      }
      refreshStatic();
    },
    setPerformanceMode(mode) {
      if (disposed) return;
      const next = normalizePerfMode(mode);
      if (next === perfMode) return;
      perfMode = next;
      if (paused || doc.hidden) {
        // Defer canvas node/backing-store changes until the panel is visible again.
        pendingRendererApply = true;
        return;
      }
      pendingRendererApply = false;
      rebindRendererForMode();
      refreshStatic();
    },
    setReducedMotion(on) {
      if (disposed) return;
      const next = !!on;
      if (next === reducedMotion) return;
      reducedMotion = next;
      if (reducedMotion) {
        if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
        renderFrame(now());
      } else {
        wake(true);
      }
    },
    /** Pointer activity: wake from idle sleep. */
    wake() { wake(false); },
    resize() {
      if (disposed) return;
      if (paused || doc.hidden) { sizePending = true; return; }
      const prevW = cssW, prevH = cssH;
      const sized = applySize();
      if (sized && (cssW !== prevW || cssH !== prevH || reducedMotion)) {
        renderFrame(now());
        if (!reducedMotion) wake(true);
      } else if (sized && !raf && !reducedMotion) {
        renderFrame(now());
        wake(true);
      }
    },
    pause() {
      if (disposed) return;
      paused = true;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
      zeroCanvas(canvas);
    },
    resume() {
      if (disposed) return;
      paused = false;
      if (pendingRendererApply) {
        pendingRendererApply = false;
        rebindRendererForMode();
      }
      applySize();
      refreshStatic();
    },
    getMode() { return rendererKind === "gl" && gl ? "webgl2" : "2d"; },
    getCanvas() { return canvas; },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) { win.cancelAnimationFrame(raf); raf = 0; lastTick = 0; }
      removeGlListeners(canvas);
      disposeGL(true);
      ctx2d = null;
      zeroCanvas(canvas);
      rendererKind = "none";
    },
  };
}
