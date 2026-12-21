// Obsidian Prism for Orca — Prism Stage orchestrator.
// Reads settings/storage, requests the worker snapshot, listens to stage.state pushes and theme
// changes, and keeps the aurora / ripple / mascot rig / vial / rim modules in sync. Also hosts a
// restrained preview menu for the five states, feeding and vial water when no real events exist.

import { createAuroraController, STATE_META } from "./prism-aurora.js";
import { createRippleField } from "./prism-ripple.js";
import { createVialTube } from "./vial-tube.js";
import { createRimController } from "./rim-canvas.js";
import { mountDualMascotStage } from "./mascot-rig.js";
import { normalizeTotalTokens, resolveSnapshotRevision, mergeSnapshotSettings, isBridgeFallbackResult } from "./stage-state.js";

const THEME_LIST = [
  { id: "obsidian-horizon", label: "Obsidian Horizon", short: "Horizon", dot: "#669DF6", accentKey: "cobalt", rimTone: "default", palette: "obsidian" },
  { id: "horizon-light", label: "Horizon Light", short: "Light", dot: "#EEF3F9", accentKey: "cobalt", rimTone: "default", palette: "obsidian" },
];
const THEME_IDS = THEME_LIST.map((t) => t.id);
const CAMP_LIST = [
  { id: "c", name: "Clawd", color: "#d97757" },
  { id: "k", name: "Cat", color: "#947fd6" },
  { id: "d", name: "Dragon", color: "#8fb4e8" },
  { id: "w", name: "Whale", color: "#4e6fff" },
];
const CAMP_TO_NAME = { c: "claude", k: "gemini", d: "gpt", w: "deepseek" };
const STATE_LIST = ["idle", "working", "waiting", "done", "error"];
const AMBIENT_ORDER = ["0", "35", "70", "100"];
const AMBIENT_LABELS = { "0": "关闭", "35": "柔和 35", "70": "平衡 70", "100": "浓郁 100" };
const MOTION_ORDER = ["auto", "off", "on"];
const MOTION_LABELS = { auto: "跟随系统", on: "强制开启", off: "关闭" };
const DEFAULT_SETTINGS = {
  activeTheme: "obsidian-horizon",
  ambientIntensity: "70",
  performanceMode: "balanced",
  motion: "auto",
  activeMascots: "k,d,w",
  homeGlow: true,
  homeRipple: true,
  showVial: true,
  showMascots: true,
  rimMode: "orbit",
  cornerStyle: "balanced",
  orcaWhale: false,
  showHabitats: true,
  rainbowCoat: false,
};
const CONTEXT_MAX_FALLBACK = 512000;
const STARTUP_TIMEOUT_MS = 2600;
const SETTINGS_TIMEOUT_MS = 1500;

const orca = typeof window !== "undefined" && window.orca ? window.orca : null;
const bridge = orca && orca.plugin ? orca.plugin : null;
const doc = document;
const html = doc.documentElement;

const $ = (id) => doc.getElementById(id);

// ── DOM references ───────────────────────────────────────────────────────────
const stage = $("stage");
let auroraCanvas = $("aurora-canvas");
const rippleCanvas = $("ripple-canvas");
const mascotLayer = $("mascot-layer");
const vialEl = $("vial");
const vialCanvas = $("vial-canvas");
const vialTip = $("vial-tip");
const rimEdge = $("rim-edge");
const stateBadge = $("state-badge");
const stateLabel = $("state-label");
const workspaceLine = $("workspace-line");
const menuToggle = $("menu-toggle");
const previewMenu = $("preview-menu");
const statePreviewRow = $("state-preview-row");
const previewAutoBtn = $("preview-auto");
const themeDotsEl = $("theme-dots");
const campTogglesEl = $("camp-toggles");
const ctlIntensity = $("ctl-intensity");
const ctlMotion = $("ctl-motion");
const ctlCoat = $("ctl-coat");
const toastEl = $("toast");
const srLive = $("sr-live");

// ── Local state ──────────────────────────────────────────────────────────────
let destroyed = false;
let settings = { ...DEFAULT_SETTINGS };
let confirmedSettings = { ...DEFAULT_SETTINGS };
let workerSnapshot = null;
let workspaceInfo = null;
let activeCamp = null;
let lastSnapshotRevision = 0;
let lastVisualPulseId = -1;
let latestPulseId = 0;
let settingsRequestSeq = 0;
let settingsAppliedSeq = 0;
let optimisticSeq = 0;
const pendingOptimistic = new Map();
let realState = "idle";
let effectiveState = "idle";
let previewState = null;
let reducedMotion = false;
let themeId = "obsidian-horizon";
let aurora = null, ripple = null, vial = null, rim = null, rig = null;
const cleanups = [];
let toastTimer = 0;
let shakeTimer = 0;
let resizeRaf = 0;
let ready = false;
let storageAdapter = null;
let uiPrefs = { menuUsed: false };
let bridgeErrorLogged = false;

const mq = typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

// ── Pure helpers ─────────────────────────────────────────────────────────────
function parseMascotSpec(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 32) return null;
  const set = new Set();
  for (const part of trimmed.split(",")) {
    const key = part.trim().toLowerCase();
    if (!/^[ckdw]$/.test(key)) return null;
    set.add(key);
  }
  if (!set.size) return null;
  return ["c", "k", "d", "w"].filter((k) => set.has(k)).join(",");
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const bool = (v, fb) => (typeof v === "boolean" ? v : fb);
  return {
    activeTheme: THEME_IDS.includes(src.activeTheme) ? src.activeTheme : DEFAULT_SETTINGS.activeTheme,
    ambientIntensity: AMBIENT_ORDER.includes(src.ambientIntensity) ? src.ambientIntensity : DEFAULT_SETTINGS.ambientIntensity,
    performanceMode: ["balanced", "performance", "quality"].includes(src.performanceMode) ? src.performanceMode : DEFAULT_SETTINGS.performanceMode,
    motion: MOTION_ORDER.includes(src.motion) ? src.motion : DEFAULT_SETTINGS.motion,
    activeMascots: parseMascotSpec(src.activeMascots) || DEFAULT_SETTINGS.activeMascots,
    homeGlow: bool(src.homeGlow, DEFAULT_SETTINGS.homeGlow),
    homeRipple: bool(src.homeRipple, DEFAULT_SETTINGS.homeRipple),
    showVial: bool(src.showVial, DEFAULT_SETTINGS.showVial),
    showMascots: bool(src.showMascots, DEFAULT_SETTINGS.showMascots),
    rimMode: src.rimMode === "pointer" || src.rimMode === "off" ? src.rimMode : "orbit",
    cornerStyle: src.cornerStyle === "soft" || src.cornerStyle === "sharp" ? src.cornerStyle : "balanced",
    orcaWhale: bool(src.orcaWhale, DEFAULT_SETTINGS.orcaWhale),
    showHabitats: bool(src.showHabitats, DEFAULT_SETTINGS.showHabitats),
    rainbowCoat: bool(src.rainbowCoat, DEFAULT_SETTINGS.rainbowCoat),
  };
}

function rigMascotSpec() {
  const parts = ["c", "k", "d", "w"].filter((k) => settings.activeMascots.split(",").includes(k)).map((k) => `${k}1`);
  if (parts.length === 0) return "off";
  return `r:${parts.join(",")}`;
}

function themeMeta(id = themeId) {
  return THEME_LIST.find((t) => t.id === id) || THEME_LIST[0];
}

function computeReducedMotion() {
  if (settings.motion === "off") return true;
  if (settings.motion === "on") return false;
  return !!(mq && mq.matches);
}

function ambientScale() {
  return Math.max(0, Math.min(1, Number(settings.ambientIntensity) / 100 || 0));
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}
function makeStorageAdapter() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const probe = "__prism_probe__";
      window.localStorage.setItem(probe, "1");
      window.localStorage.removeItem(probe);
      return window.localStorage;
    }
  } catch { /* fall through */ }
  return createMemoryStorage();
}

function showToast(message) {
  if (!toastEl || destroyed) return;
  toastEl.textContent = String(message);
  toastEl.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastTimer = 0;
    if (!destroyed && toastEl) toastEl.hidden = true;
  }, 2200);
}

function announce(text) {
  if (!srLive) return;
  srLive.textContent = "";
  window.setTimeout(() => { if (!destroyed && srLive) srLive.textContent = text; }, 30);
}

// ── Theme / settings → DOM attributes and modules ────────────────────────────
function updateHtmlAttributes() {
  const meta = themeMeta();
  html.dataset.prismTheme = themeId === "horizon-light" ? "light" : "dark";
  html.dataset.prismPerfMode = settings.performanceMode;
  html.dataset.prismAccent = meta.accentKey;
  html.dataset.prismPalette = meta.palette;
  if (settings.motion === "on") {
    html.dataset.prismIgnoreRm = "1";
    delete html.dataset.prismMotion;
  } else if (settings.motion === "off") {
    html.dataset.prismMotion = "off";
    delete html.dataset.prismIgnoreRm;
  } else {
    delete html.dataset.prismIgnoreRm;
    delete html.dataset.prismMotion;
  }
}

function applyTheme(id, opts = {}) {
  const next = THEME_IDS.includes(id) ? id : "obsidian-horizon";
  const changed = next !== themeId;
  themeId = next;
  settings.activeTheme = next;
  if (stage) stage.dataset.theme = next;
  updateHtmlAttributes();
  if (aurora) aurora.setTheme(next);
  if (ripple) ripple.setTheme(next);
  if (vial) vial.setTheme(next);
  if (rim) rim.setTheme(next);
  updateThemeControls();
  updateAmbientRim();
  if (changed && opts.announce !== false && ready) {
    const m = themeMeta(next);
    announce(`主题已切换为 ${m.label}`);
  }
}

function updateThemeControls() {
  if (!themeDotsEl) return;
  for (const btn of themeDotsEl.querySelectorAll("button[data-theme-id]")) {
    const active = btn.getAttribute("data-theme-id") === themeId;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function updateCampControls() {
  if (!campTogglesEl) return;
  const active = new Set(settings.activeMascots.split(","));
  for (const btn of campTogglesEl.querySelectorAll("button[data-camp]")) {
    const on = active.has(btn.getAttribute("data-camp"));
    btn.classList.toggle("is-on", on);
    btn.classList.toggle("is-off", !on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  }
}

function updateMiscControls() {
  if (ctlIntensity) {
    ctlIntensity.dataset.level = settings.ambientIntensity;
    ctlIntensity.title = `环境光强度：${AMBIENT_LABELS[settings.ambientIntensity]}`;
    ctlIntensity.setAttribute("aria-label", `切换环境光强度，当前${AMBIENT_LABELS[settings.ambientIntensity]}`);
    ctlIntensity.classList.toggle("is-active", settings.ambientIntensity !== "0");
  }
  if (ctlMotion) {
    ctlMotion.dataset.mode = settings.motion;
    ctlMotion.title = `动效：${MOTION_LABELS[settings.motion]}`;
    ctlMotion.setAttribute("aria-label", `切换动效模式，当前${MOTION_LABELS[settings.motion]}`);
    ctlMotion.classList.toggle("is-active", settings.motion === "on");
    ctlMotion.classList.toggle("is-off", settings.motion === "off");
  }
  if (ctlCoat) {
    ctlCoat.classList.toggle("is-active", settings.rainbowCoat);
    ctlCoat.setAttribute("aria-pressed", settings.rainbowCoat ? "true" : "false");
    ctlCoat.title = `彩虹披风：${settings.rainbowCoat ? "开启" : "关闭"}`;
  }
}

function updateAmbientRim() {
  if (!rig) return;
  const meta = STATE_META[effectiveState] || STATE_META.idle;
  const scale = ambientScale();
  if (scale <= 0.01) {
    rig.setAmbientRim(null);
    return;
  }
  rig.setAmbientRim({ active: true, rgb: meta.rgb, strength: Math.max(0.25, scale), side: 1 });
}

function applyMotionSetting() {
  reducedMotion = computeReducedMotion();
  if (stage) {
    stage.dataset.reduced = reducedMotion ? "1" : "0";
    stage.dataset.forceMotion = settings.motion === "on" ? "1" : "0";
  }
  updateHtmlAttributes();
  if (aurora) aurora.setReducedMotion(reducedMotion);
  if (ripple) ripple.setReducedMotion(reducedMotion);
  if (vial) vial.setReducedMotion(reducedMotion);
  if (rim) rim.setReducedMotion(reducedMotion);
  if (rig) rig.setState({ reducedMotion });
  updateMiscControls();
}

function applySetting(key) {
  switch (key) {
    case "activeTheme":
      applyTheme(settings.activeTheme);
      break;
    case "ambientIntensity": {
      const scale = ambientScale();
      if (aurora) aurora.setAmbientIntensity(scale);
      if (ripple) ripple.setAmbientIntensity(scale);
      if (vial) vial.setAmbientIntensity(scale);
      if (rim) rim.setAmbientIntensity(scale);
      if (stage) {
        stage.dataset.ambient = settings.ambientIntensity;
        stage.style.setProperty("--pr-ambient", String(scale));
      }
      updateAmbientRim();
      updateMiscControls();
      break;
    }
    case "performanceMode":
      if (aurora) aurora.setPerformanceMode(settings.performanceMode);
      if (ripple) ripple.setPerformanceMode(settings.performanceMode);
      if (vial) vial.setPerformanceMode(settings.performanceMode);
      if (rim) rim.setPerformanceMode(settings.performanceMode);
      updateHtmlAttributes();
      updateMiscControls();
      break;
    case "motion":
      applyMotionSetting();
      break;
    case "activeMascots":
      if (rig) rig.setState({ mascot: rigMascotSpec(), miniPileEnabled: false });
      updateCampControls();
      break;
    case "orcaWhale":
      if (rig) rig.setOrcaWhale(settings.orcaWhale);
      break;
    case "showHabitats":
      if (rig) rig.setHabitatsVisible(settings.showHabitats);
      break;
    case "rainbowCoat":
      if (rig) rig.setChromaticCoat(settings.rainbowCoat);
      updateMiscControls();
      break;
    default:
      break;
  }
}

let effectsPaused = false;
function syncEffects(force = false) {
  if (stage) {
    stage.dataset.rim = settings.rimMode;
    stage.dataset.corners = settings.cornerStyle;
  }
  rim?.setEnabled(settings.rimMode === "pointer");
  for (const [el, controller, enabled] of [
    [auroraCanvas, aurora, settings.homeGlow],
    [rippleCanvas, ripple, settings.homeRipple],
    [vialEl, vial, settings.showVial],
  ]) {
    if (!force && el && el.hidden === !enabled) continue;
    if (el) el.hidden = !enabled;
    if (!enabled || effectsPaused || doc.hidden) controller?.pause();
    else controller?.resume();
  }
  if (mascotLayer && (force || mascotLayer.hidden !== !settings.showMascots)) {
    mascotLayer.hidden = !settings.showMascots;
    rig?.park?.(!settings.showMascots || effectsPaused || doc.hidden);
  }
}

function applyAllSettings() {
  // settings.activeTheme is the single source of truth (worker snapshots, Settings UI changes and
  // hash preview all update settings first); never let a stale module-level themeId override it.
  const wantedTheme = THEME_IDS.includes(settings.activeTheme) ? settings.activeTheme : "obsidian-horizon";
  settings.activeTheme = wantedTheme;
  themeId = wantedTheme;
  applyTheme(wantedTheme, { announce: false });
  syncEffects();
  for (const key of ["ambientIntensity", "performanceMode", "motion", "activeMascots", "orcaWhale", "showHabitats", "rainbowCoat"]) {
    applySetting(key);
  }
  if (rig) rig.setState({ mascot: rigMascotSpec(), miniPileEnabled: false });
  updateCampControls();
  updateMiscControls();
}

function mergeSettings(patch) {
  settings = normalizeSettings({ ...settings, ...patch });
}

// ── Five-state visual language ───────────────────────────────────────────────
function setStageStateVisual(state, opts = {}) {
  if (!STATE_META[state]) state = "idle";
  const rawPulse = Number(opts.pulseId);
  const pulseId = Number.isFinite(rawPulse) ? rawPulse : latestPulseId;
  // A new worker pulseId while already in `done` restarts the done animation even though the
  // state string is unchanged (e.g. a second completion inside the same pulse window).
  const pulseRestart = !previewState && state === "done" && pulseId !== lastVisualPulseId && lastVisualPulseId !== -1;
  const changed = state !== effectiveState || pulseRestart;
  effectiveState = state;
  if (!previewState) lastVisualPulseId = pulseId;
  if (!previewState && Number.isFinite(rawPulse)) latestPulseId = pulseId;
  const meta = STATE_META[state];
  if (stateLabel) stateLabel.textContent = previewState ? `${meta.label} · 预览` : meta.label;
  if (stateBadge) stateBadge.title = `状态：${meta.zh}（${meta.label}）${previewState ? " · 本地预览" : ""}`;
  if (changed || opts.force) {
    if (stage) {
      stage.dataset.state = state;
      if (pulseRestart) {
        // Force one-shot CSS animations (done pulse / rim) to restart.
        stage.removeAttribute("data-state");
        void stage.offsetWidth;
        stage.setAttribute("data-state", state);
      }
      if (pulseId >= 0) stage.dataset.pulse = String(pulseId);
    }
    const forceRestart = pulseRestart || opts.force === true;
    if (aurora) aurora.setState(state, forceRestart);
    if (ripple) ripple.setState(state, forceRestart);
    if (vial) vial.setState(state, forceRestart);
    if (rim) rim.setState(state);
    updateAmbientRim();
    if (rig) {
      rig.notify("five-state", { state, pulseId, restart: pulseRestart });
      rig.setState({ streaming: state === "working", hasError: state === "error" });
    }
    if (state === "error" && !reducedMotion && !previewState) triggerErrorShake();
    if (!previewState) announce(`状态：${meta.zh}`);
  }
}

function triggerErrorShake() {
  if (!stage || reducedMotion) return;
  stage.classList.remove("is-shaking");
  // Force a reflow so the one-shot animation restarts on a repeated error.
  void stage.offsetWidth;
  stage.classList.add("is-shaking");
  if (shakeTimer) clearTimeout(shakeTimer);
  shakeTimer = window.setTimeout(() => {
    shakeTimer = 0;
    if (stage) stage.classList.remove("is-shaking");
  }, 400);
}

// ── Snapshot handling ────────────────────────────────────────────────────────
function buildLocalSnapshot() {
  return {
    state: realState,
    stateStartedAt: Date.now(),
    theme: settings.activeTheme,
    appliedTheme: settings.activeTheme,
    settings: { ...settings },
    workspace: workspaceInfo,
    agents: [],
    activeCamp: null,
    totalTokens: null,
    contextMax: CONTEXT_MAX_FALLBACK,
    donePulseUntil: 0,
    pulseId: 0,
    revision: 0,
    receivedAt: Date.now(),
  };
}

function updateWorkspaceLine() {
  if (!workspaceLine) return;
  if (workspaceInfo && (workspaceInfo.displayName || workspaceInfo.branch)) {
    const name = workspaceInfo.displayName || workspaceInfo.workspaceId || "";
    workspaceLine.textContent = workspaceInfo.branch ? `${name} · ${workspaceInfo.branch}` : name;
    workspaceLine.title = `${name}${workspaceInfo.branch ? ` (${workspaceInfo.branch})` : ""}`;
    workspaceLine.hidden = false;
  } else {
    workspaceLine.hidden = true;
    workspaceLine.textContent = "";
  }
}

function pendingOverrides() {
  return [...pendingOptimistic.values()];
}

function beginOptimistic(patch) {
  const opId = ++optimisticSeq;
  for (const [key, value] of Object.entries(patch || {})) {
    pendingOptimistic.set(`${opId}:${key}`, { opId, key, value });
  }
  return { opId, keys: Object.keys(patch || {}) };
}

function clearOptimistic(opId, confirmed = false) {
  const keys = new Set(pendingOverrides().filter(e => e.opId === opId).map(e => e.key));
  for (const [mapKey, entry] of [...pendingOptimistic.entries()]) {
    if (entry.opId === opId || (confirmed && entry.opId < opId && keys.has(entry.key))) pendingOptimistic.delete(mapKey);
  }
}

function recomputeSettingsFromConfirmed() {
  const overrides = {};
  for (const entry of pendingOverrides()) overrides[entry.key] = entry.value;
  settings = normalizeSettings({ ...confirmedSettings, ...overrides });
  themeId = settings.activeTheme;
  applyAllSettings();
  updateCampControls();
  updateMiscControls();
}

function syncVialTokensFromSnapshot(snap) {
  if (!vial) return;
  const tokens = normalizeTotalTokens(snap ? snap.totalTokens : null);
  const rawMax = Number(snap && snap.contextMax);
  vial.setTokens(tokens, Number.isFinite(rawMax) && rawMax > 0 ? rawMax : CONTEXT_MAX_FALLBACK);
}

function applySnapshot(snap, opts = {}) {
  if (destroyed || !snap || typeof snap !== "object") return false;
  // Monotonic revision guard: old stage.state pushes or late request responses must never
  // overwrite a newer snapshot. Stale snapshots are rejected before any state is touched.
  const decision = resolveSnapshotRevision(lastSnapshotRevision, snap, opts);
  if (!decision.accept) return false;

  // Derive the full next state before committing so settings/theme/workspace/tokens/state move together.
  // settings.activeTheme is authoritative (snap.theme is only a fallback); pending optimistic changes
  // are overlaid so an equal-revision merge cannot clobber an unconfirmed control change.
  const nextConfirmed = normalizeSettings(mergeSnapshotSettings(snap, confirmedSettings, []));
  const nextSettings = normalizeSettings(mergeSnapshotSettings(snap, confirmedSettings, pendingOverrides()));
  const nextWorkspace = snap.workspace && typeof snap.workspace === "object"
    ? {
      workspaceId: String(snap.workspace.workspaceId || ""),
      branch: String(snap.workspace.branch || ""),
      displayName: String(snap.workspace.displayName || ""),
    }
    : null;
  const nextTokens = normalizeTotalTokens(snap.totalTokens);
  const nextContextRaw = Number(snap.contextMax);
  const nextContextMax = Number.isFinite(nextContextRaw) && nextContextRaw > 0 ? nextContextRaw : CONTEXT_MAX_FALLBACK;
  const nextState = STATE_LIST.includes(snap.state) ? snap.state : "idle";
  const nextCamp = snap.activeCamp || null;
  const nextPulseRaw = Number(snap.pulseId);
  const nextPulseId = Number.isFinite(nextPulseRaw) && nextPulseRaw >= 0 ? Math.floor(nextPulseRaw) : latestPulseId;
  const prevWsId = workspaceInfo ? workspaceInfo.workspaceId : null;
  const nextWsId = nextWorkspace ? nextWorkspace.workspaceId : null;

  // Commit
  settingsRequestSeq++;
  lastSnapshotRevision = decision.nextRevision;
  workerSnapshot = snap;
  confirmedSettings = nextConfirmed;
  settings = nextSettings;
  workspaceInfo = nextWorkspace;
  activeCamp = nextCamp;
  latestPulseId = nextPulseId;
  updateWorkspaceLine();
  if (rig && activeCamp && CAMP_TO_NAME[activeCamp]) rig.setState({ camp: CAMP_TO_NAME[activeCamp] });
  applyAllSettings(); // syncs themeId from settings.activeTheme, then applies theme + settings
  if (vial) {
    if (prevWsId !== nextWsId) vial.resetHighWater?.();
    vial.setTokens(nextTokens, nextContextMax);
  }
  realState = nextState;
  if (previewState === null) {
    setStageStateVisual(realState, { force: opts.force || opts.forceState === true, pulseId: nextPulseId });
  }
  return true;
}

// ── Worker bridge ────────────────────────────────────────────────────────────
function extractSnapshot(result) {
  if (!result || result.status !== "ok") return null;
  const value = result.value;
  if (value && typeof value === "object" && typeof value.state === "string") return value;
  return null;
}

/** Structured bridge call: {status:"ok",value} | {status:"error",code,message} | {status:"missing"}. */
async function bridgeRequest(name, input) {
  if (!bridge || typeof bridge.request !== "function") return { status: "missing" };
  try {
    const value = await bridge.request(name, input);
    return { status: "ok", value };
  } catch (error) {
    const code = error && error.code ? String(error.code) : "action_failed";
    const message = error && error.message ? String(error.message) : code;
    if (!bridgeErrorLogged && (code === "unavailable" || code === "unknown_method")) {
      bridgeErrorLogged = true;
      showToast(`Worker 暂不可用（${code}），已切换本地状态`);
    }
    return { status: "error", code, message };
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => { if (!done) { done = true; resolve(null); } }, ms);
    Promise.resolve(promise).then((value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    }, () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(null);
    });
  });
}

/**
 * Fetches the initial snapshot with a timeout. If the worker answers after the timeout, the late
 * result is still applied through the revision guard (so a slow cold start never loses its data).
 */
function fetchBootSnapshot() {
  if (!bridge || typeof bridge.request !== "function") return Promise.resolve(null);
  const req = bridgeRequest("stage.getSnapshot");
  let timedOut = false;
  req.then((res) => {
    if (destroyed || !timedOut) return;
    const snap = extractSnapshot(res);
    if (!snap) return;
    applySnapshot(snap);
  }, () => undefined);
  return withTimeout(req, STARTUP_TIMEOUT_MS).then((res) => {
    if (res === null) {
      timedOut = true;
      return null;
    }
    return extractSnapshot(res);
  });
}

async function refreshSnapshotFromWorker() {
  const res = await withTimeout(bridgeRequest("stage.getSnapshot"), STARTUP_TIMEOUT_MS);
  if (destroyed) return null;
  const snap = extractSnapshot(res);
  if (snap) {
    return applySnapshot(snap) ? snap : null;
  }
  return null;
}

function bindWorkerBridge() {
  if (!bridge || typeof bridge.on !== "function") return;
  try {
    const disp = bridge.on("stage.state", (payload) => {
      if (!destroyed) applySnapshot(payload);
    });
    if (disp && typeof disp.dispose === "function") cleanups.push(() => disp.dispose());
  } catch { /* bridge optional */ }
}

function bindOrcaEvents() {
  if (orca && typeof orca.on === "function") {
    try {
      const disp = orca.on("theme", (payload) => {
        if (destroyed) return;
        const scheme = payload && payload.colorScheme === "light" ? "light" : "dark";
        html.dataset.hostScheme = scheme;
      });
      if (disp && typeof disp.dispose === "function") cleanups.push(() => disp.dispose());
    } catch { /* older hosts */ }
  }
  if (orca && orca.settings && typeof orca.settings.onDidChange === "function") {
    try {
      const disp = orca.settings.onDidChange(() => {
        if (destroyed) return;
        void refreshSettingsFromHost();
      });
      if (disp && typeof disp.dispose === "function") cleanups.push(() => disp.dispose());
    } catch { /* optional */ }
  }
}

async function refreshSettingsFromHost() {
  if (!orca || !orca.settings || typeof orca.settings.get !== "function") return;
  const seq = ++settingsRequestSeq;
  const revAtStart = lastSnapshotRevision;
  let raw;
  try {
    raw = await withTimeout(Promise.resolve().then(() => orca.settings.get()), SETTINGS_TIMEOUT_MS);
  } catch { return; }
  if (destroyed || raw === null || raw === undefined) return;
  // Drop out-of-order settings reads, and never let a settings read that raced a newer snapshot
  // overwrite that snapshot's authoritative settings.
  if (seq !== settingsRequestSeq || seq < settingsAppliedSeq) return;
  if (lastSnapshotRevision > revAtStart) return;
  settingsAppliedSeq = seq;
  const next = normalizeSettings(raw);
  confirmedSettings = { ...next };
  const merged = normalizeSettings(mergeSnapshotSettings({ settings: next }, confirmedSettings, pendingOverrides()));
  if (JSON.stringify(merged) === JSON.stringify(settings)) return;
  settings = merged;
  themeId = settings.activeTheme; // keep themeId in lock-step with the source of truth
  applyAllSettings();
  updateCampControls();
  updateMiscControls();
}

// ── User actions ─────────────────────────────────────────────────────────────
let directWrites = Promise.resolve();
function writeSettingsDirect(patch, opId) {
  const task = directWrites.then(async () => {
    const active = new Set(pendingOverrides().filter(e => e.opId === opId).map(e => e.key));
    const current = Object.fromEntries(Object.entries(patch).filter(([key]) => active.has(key)));
    if (destroyed || !Object.keys(current).length) return null;
    return persistDirect(current);
  });
  directWrites = task.catch(() => undefined);
  return task;
}
async function persistDirect(patch) {
  if (!orca || !orca.settings || typeof orca.settings.set !== "function") return { supported: false, ok: false, failed: [] };
  const failed = [];
  for (const [key, value] of Object.entries(patch || {})) {
    try { await orca.settings.set(key, value); } catch { failed.push(key); }
  }
  return { supported: true, ok: failed.length === 0, failed, patch };
}

async function requestTheme(id) {
  if (!THEME_IDS.includes(id)) return;
  const op = beginOptimistic({ activeTheme: id });
  themeId = id;
  settings = normalizeSettings({ ...settings, activeTheme: id });
  applyAllSettings();
  const result = await bridgeRequest("stage.setTheme", { theme: id });
  if (destroyed) return;
  if (result.status === "ok") {
    clearOptimistic(op.opId, true);
    if (result.value?.stageOnly) showToast("舞台配色已切换。聊天背景请在设置 → 外观中选择。");
    const snap = result.value && result.value.snapshot;
    if (snap && typeof snap === "object") {
      if (!applySnapshot(snap)) recomputeSettingsFromConfirmed();
    } else {
      if (!await refreshSnapshotFromWorker() && !destroyed) recomputeSettingsFromConfirmed();
    }
    return;
  }
  if (isBridgeFallbackResult(result)) {
    // Bridge missing/unavailable only: fall back to direct host settings write (or standalone).
    if (orca && orca.settings && typeof orca.settings.set === "function") {
      const direct = await writeSettingsDirect({ activeTheme: id }, op.opId);
      if (destroyed || !direct) return;
      clearOptimistic(op.opId, direct.ok);
      if (direct.ok) {
        confirmedSettings = normalizeSettings({ ...confirmedSettings, activeTheme: id });
      } else {
        showToast("主题切换失败：无法写入设置");
      }
      recomputeSettingsFromConfirmed();
    } else {
      // Standalone preview (no Orca host at all): the local change is the confirmed state.
      clearOptimistic(op.opId, true);
      confirmedSettings = normalizeSettings({ ...confirmedSettings, activeTheme: id });
      recomputeSettingsFromConfirmed();
      announce(`主题：${themeMeta(id).label}`);
    }
    return;
  }
  // Business failure: revert the optimistic theme and resync from the worker.
  clearOptimistic(op.opId);
  recomputeSettingsFromConfirmed();
  showToast(`主题切换失败：${result.message || result.code}`);
  void refreshSnapshotFromWorker();
}

async function updateSettingsPatch(patch) {
  if (!patch || typeof patch !== "object" || Object.keys(patch).length === 0) return;
  const op = beginOptimistic(patch);
  recomputeSettingsFromConfirmed();
  updateCampControls();
  updateMiscControls();
  const result = await bridgeRequest("stage.updateSettings", { patch });
  if (destroyed) return;
  if (result.status === "ok") {
    clearOptimistic(op.opId, true);
    const snap = result.value && result.value.snapshot;
    if (snap && typeof snap === "object") {
      if (!applySnapshot(snap)) recomputeSettingsFromConfirmed();
    } else {
      if (!await refreshSnapshotFromWorker() && !destroyed) recomputeSettingsFromConfirmed();
    }
    return;
  }
  if (isBridgeFallbackResult(result)) {
    if (orca && orca.settings && typeof orca.settings.set === "function") {
      const direct = await writeSettingsDirect(patch, op.opId);
      if (destroyed || !direct) return;
      clearOptimistic(op.opId, direct.ok);
      if (direct.ok) {
        confirmedSettings = normalizeSettings({ ...confirmedSettings, ...direct.patch });
      } else {
        showToast(`设置保存失败：${direct.failed.join(", ")}`);
      }
      recomputeSettingsFromConfirmed();
    } else {
      clearOptimistic(op.opId, true);
      confirmedSettings = normalizeSettings({ ...confirmedSettings, ...patch });
      recomputeSettingsFromConfirmed();
    }
    return;
  }
  // Business failure (action_failed / invalid_params / ...): revert and resync real state.
  clearOptimistic(op.opId);
  recomputeSettingsFromConfirmed();
  showToast(`设置更新失败：${result.message || result.code}`);
  void refreshSnapshotFromWorker();
}

function toggleCamp(id) {
  const cur = new Set(settings.activeMascots.split(",").filter(Boolean));
  if (cur.has(id)) {
    if (cur.size <= 1) { showToast("至少保留一只上阵桌宠"); return; }
    cur.delete(id);
  } else {
    cur.add(id);
  }
  const next = ["c", "k", "d", "w"].filter((k) => cur.has(k)).join(",");
  void updateSettingsPatch({ activeMascots: next });
  showToast(`上阵桌宠：${next.toUpperCase().split(",").join(" ")}`);
}

function cycleAmbient() {
  const idx = AMBIENT_ORDER.indexOf(settings.ambientIntensity);
  const next = AMBIENT_ORDER[(idx + 1) % AMBIENT_ORDER.length];
  void updateSettingsPatch({ ambientIntensity: next });
  showToast(`环境光强度：${AMBIENT_LABELS[next]}`);
}

function cycleMotion() {
  const idx = MOTION_ORDER.indexOf(settings.motion);
  const next = MOTION_ORDER[(idx + 1) % MOTION_ORDER.length];
  void updateSettingsPatch({ motion: next });
  showToast(`动效：${MOTION_LABELS[next]}`);
}

function toggleCoat() {
  const next = !settings.rainbowCoat;
  void updateSettingsPatch({ rainbowCoat: next });
  showToast(`彩虹披风：${next ? "开启" : "关闭"}`);
}

function setPreviewState(state) {
  if (state === null) {
    previewState = null;
    if (vial && typeof vial.setPreviewFraction === "function") vial.setPreviewFraction(null);
    if (workerSnapshot) syncVialTokensFromSnapshot(workerSnapshot);
    setStageStateVisual(realState, { force: true, pulseId: latestPulseId });
    updatePreviewButtons();
    showToast("跟随真实状态");
    return;
  }
  if (!STATE_LIST.includes(state)) return;
  previewState = state;
  setStageStateVisual(state, { force: false });
  updatePreviewButtons();
  const meta = STATE_META[state];
  showToast(`预览五态：${meta.zh} (${meta.label})`);
  announce(`预览状态 ${meta.zh}`);
}

function updatePreviewButtons() {
  if (!statePreviewRow) return;
  for (const btn of statePreviewRow.querySelectorAll("button[data-preview-state]")) {
    const active = btn.getAttribute("data-preview-state") === previewState;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }
  if (previewAutoBtn) previewAutoBtn.classList.toggle("is-active", previewState === null);
}

function runDemo(kind) {
  if (!rig) return;
  try { rig.triggerDemo(kind); } catch { /* ignore */ }
  const labels = {
    feedDonut: "投喂甜甜圈", feedCoffee: "投喂热咖啡", poke: "连戳", theater: "自动小剧场",
    doze: "打个盹", stack: "叠塔", unstack: "散开", toss: "抛掷", campSwitch: "切换阵营", bump: "贴贴",
  };
  showToast(labels[kind] || "舞台互动");
  pulseRippleCenter();
}

function pulseRippleCenter() {
  if (!ripple || !stage) return;
  const w = stage.clientWidth || 300;
  ripple.pointerDown(w * 0.5, (stage.clientHeight || 520) * 0.62, 0.7);
}

function nudgeWater(spec) {
  if (!vial) return;
  // Water preview is a separate display layer; real token values are never mutated or lost.
  const cur = typeof vial.getDisplayedFraction === "function"
    ? vial.getDisplayedFraction()
    : typeof vial.getTargetFill === "function" ? vial.getTargetFill() : vial.getFill();
  let next;
  if (spec === "to:0.86") {
    next = 0.86;
  } else {
    const delta = Number(spec);
    if (!Number.isFinite(delta)) return;
    next = Math.min(1, Math.max(0.06, cur + delta));
  }
  if (typeof vial.setPreviewFraction === "function") vial.setPreviewFraction(next);
  showToast(`预览水位：${Math.round(next * 100)}%（点“跟随真实状态”退出预览）`);
}

// ── Controls construction (createElement + textContent only; no HTML string injection) ──
function buildControls() {
  if (themeDotsEl) {
    for (const t of THEME_LIST) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "prism-theme-dot";
      btn.setAttribute("data-theme-id", t.id);
      btn.setAttribute("aria-label", `舞台配色：${t.label}`);
      btn.title = t.label;
      btn.style.setProperty("--dot-color", t.dot);
      btn.addEventListener("click", () => { void requestTheme(t.id); });
      themeDotsEl.appendChild(btn);
    }
  }
  if (campTogglesEl) {
    for (const c of CAMP_LIST) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "prism-camp-btn";
      btn.setAttribute("data-camp", c.id);
      btn.textContent = c.id.toUpperCase();
      btn.setAttribute("aria-label", `${c.name} 上阵开关`);
      btn.title = `${c.name} 上阵开关`;
      btn.style.setProperty("--camp-color", c.color);
      btn.addEventListener("click", () => toggleCamp(c.id));
      campTogglesEl.appendChild(btn);
    }
  }
  if (statePreviewRow) {
    for (const st of STATE_LIST) {
      const meta = STATE_META[st];
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "prism-menu-btn";
      btn.setAttribute("data-preview-state", st);
      btn.textContent = `${meta.label} · ${meta.zh}`;
      btn.setAttribute("aria-pressed", "false");
      btn.addEventListener("click", () => setPreviewState(st));
      statePreviewRow.appendChild(btn);
    }
  }
}

function bindUiEvents() {
  const on = (el, type, handler, opts) => {
    if (!el) return;
    el.addEventListener(type, handler, opts);
    cleanups.push(() => el.removeEventListener(type, handler, opts));
  };
  on(menuToggle, "click", (ev) => {
    ev.stopPropagation();
    if (!previewMenu) return;
    const open = previewMenu.hidden;
    previewMenu.hidden = !open;
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) persistUiPrefs();
  });
  on(previewAutoBtn, "click", () => setPreviewState(null));
  if (previewMenu) {
    on(previewMenu, "click", (ev) => {
      const target = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!target) return;
      const demo = target.getAttribute("data-demo");
      if (demo) { runDemo(demo); return; }
      const water = target.getAttribute("data-water");
      if (water) { nudgeWater(water); return; }
    });
  }
  on(ctlIntensity, "click", () => cycleAmbient());
  on(ctlMotion, "click", () => cycleMotion());
  on(ctlCoat, "click", () => toggleCoat());
  on(doc, "keydown", (ev) => {
    if (ev.key === "Escape" && previewMenu && !previewMenu.hidden) {
      previewMenu.hidden = true;
      menuToggle?.setAttribute("aria-expanded", "false");
      menuToggle?.focus?.();
    }
  });
  on(doc, "pointerdown", (ev) => {
    if (!previewMenu || previewMenu.hidden) return;
    const t = ev.target;
    if (previewMenu.contains(t) || (menuToggle && menuToggle.contains(t))) return;
    previewMenu.hidden = true;
    menuToggle?.setAttribute("aria-expanded", "false");
  }, { passive: true });
  on(stage, "contextmenu", (ev) => {
    const t = ev.target;
    if (t && t.closest && t.closest(".prism-mascot-actor, .prism-mini-crab-canvas, .prism-vial, button")) return;
    ev.preventDefault();
    if (previewMenu && menuToggle) {
      previewMenu.hidden = false;
      menuToggle.setAttribute("aria-expanded", "true");
      persistUiPrefs();
    }
  });
  // bfcache-aware lifecycle: persisted pagehide only pauses; real unload cleans up.
  on(window, "pagehide", (ev) => {
    if (ev && ev.persisted === true) {
      pauseAll();
      return;
    }
    cleanup();
  });
  on(window, "pageshow", (ev) => {
    if (ev && ev.persisted === true && !destroyed) {
      if (!doc.hidden) { resumeAll(); requestResize(); }
      void refreshSnapshotFromWorker();
    }
  });
}

function persistUiPrefs() {
  if (uiPrefs.menuUsed) return;
  uiPrefs.menuUsed = true;
  const payload = { menuUsed: true };
  if (bridge) {
    void bridgeRequest("stage.setStorage", { key: "stage.prefs", value: payload });
  } else if (orca && orca.storage && typeof orca.storage.set === "function") {
    orca.storage.set("stage.prefs", payload).catch(() => undefined);
  }
}

// ── Pointer / visibility / resize ────────────────────────────────────────────
function bindStagePointer() {
  let lastX = 0, lastY = 0, lastT = 0;
  const onMove = (ev) => {
    if (destroyed) return;
    const rect = stage.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    const t = performance.now();
    const dt = Math.max(1, t - lastT);
    const vx = (x - lastX) / dt, vy = (y - lastY) / dt;
    lastX = x; lastY = y; lastT = t;
    if (aurora) aurora.wake();
    if (ripple) ripple.pointerMove(x, y, vx * 16, vy * 16);
    if (rim) rim.wake();
  };
  const onDown = (ev) => {
    if (destroyed) return;
    const rect = stage.getBoundingClientRect();
    const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
    if (aurora) aurora.wake();
    if (ripple) ripple.pointerDown(x, y, 1);
  };
  const onLeave = () => { if (ripple) ripple.pointerLeave(); };
  stage.addEventListener("pointermove", onMove, { passive: true });
  stage.addEventListener("pointerdown", onDown, { passive: true });
  stage.addEventListener("pointerleave", onLeave, { passive: true });
  cleanups.push(() => {
    stage.removeEventListener("pointermove", onMove);
    stage.removeEventListener("pointerdown", onDown);
    stage.removeEventListener("pointerleave", onLeave);
  });
}

let requestResize = () => {};

function pauseAll() {
  effectsPaused = true;
  aurora?.pause();
  ripple?.pause();
  vial?.pause();
  rim?.pause();
  try { rig?.park?.(true); } catch { /* ignore */ }
}

function resumeAll() {
  effectsPaused = false;
  rim?.resume();
  syncEffects(true);
}

function bindVisibility() {
  const onVis = () => {
    if (destroyed) return;
    if (doc.hidden) {
      pauseAll();
    } else {
      resumeAll();
      requestResize(); // re-measure once after backing stores were released while hidden
    }
  };
  doc.addEventListener("visibilitychange", onVis);
  cleanups.push(() => doc.removeEventListener("visibilitychange", onVis));
}

function bindResize() {
  let pending = false;
  const doResize = () => {
    resizeRaf = 0;
    if (destroyed || doc.hidden) return;
    if (stage && (stage.clientWidth <= 0 || stage.clientHeight <= 0)) return; // deferred until visible/measured
    aurora?.resize();
    ripple?.resize();
    vial?.resize();
    rim?.resize();
  };
  const scheduleResize = () => {
    if (pending || destroyed) return;
    pending = true;
    resizeRaf = window.requestAnimationFrame(() => { pending = false; doResize(); });
  };
  requestResize = scheduleResize;
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(stage);
    cleanups.push(() => ro.disconnect());
  }
  window.addEventListener("resize", scheduleResize);
  cleanups.push(() => window.removeEventListener("resize", scheduleResize));
}

// ── Module initialization ────────────────────────────────────────────────────
function initModules() {
  reducedMotion = computeReducedMotion();
  if (stage) {
    stage.dataset.reduced = reducedMotion ? "1" : "0";
    stage.dataset.forceMotion = settings.motion === "on" ? "1" : "0";
    stage.dataset.theme = themeId;
    stage.dataset.ambient = settings.ambientIntensity;
    stage.style.setProperty("--pr-ambient", String(ambientScale()));
  }
  updateHtmlAttributes();
  storageAdapter = makeStorageAdapter();

  try {
    aurora = createAuroraController(auroraCanvas, {
      theme: themeId,
      state: effectiveState,
      perfMode: settings.performanceMode,
      reducedMotion,
      onCanvasReplaced: (nextCanvas) => { auroraCanvas = nextCanvas; nextCanvas.hidden = !settings.homeGlow; },
    });
    aurora.setPerformanceMode(settings.performanceMode);
    aurora.setAmbientIntensity(ambientScale());
    aurora.setReducedMotion(reducedMotion);
  } catch (error) {
    console.warn("aurora init failed", error);
    aurora = null;
  }

  try {
    ripple = createRippleField(rippleCanvas, { theme: themeId, state: effectiveState });
    ripple.setPerformanceMode(settings.performanceMode);
    ripple.setAmbientIntensity(ambientScale());
    ripple.setReducedMotion(reducedMotion);
  } catch (error) {
    console.warn("ripple init failed", error);
    ripple = null;
  }

  try {
    vial = createVialTube(vialCanvas, vialTip, vialEl, {
      theme: themeId,
      state: effectiveState,
      onHighWater: () => {
        if (destroyed) return;
        showToast("水位 > 80% · 高水位预警");
        try { rig?.notify?.("water-high", {}); } catch { /* ignore */ }
        pulseRippleCenter();
      },
    });
    vial.setPerformanceMode(settings.performanceMode);
    vial.setAmbientIntensity(ambientScale());
    vial.setReducedMotion(reducedMotion);
  } catch (error) {
    console.warn("vial init failed", error);
    vial = null;
  }

  try {
    rim = createRimController({
      root: stage,
      host: window,
      options: {
        theme: themeId,
        state: effectiveState,
        onComposerRim: (spec) => {
          if (!rig) return;
          try {
            if (spec.active) {
              rig.setRimLight({ active: true, strength: spec.strength * 0.85, toneKey: themeMeta().rimTone, dark: themeId !== "horizon-light", localX: (spec.side || 1) * 80 });
            } else {
              rig.setRimLight(null);
            }
          } catch { /* ignore */ }
        },
      },
    });
    rim.setPerformanceMode(settings.performanceMode);
    rim.setAmbientIntensity(ambientScale());
    rim.setReducedMotion(reducedMotion);
    // preview menu is also a rim target
    if (previewMenu) previewMenu.setAttribute("data-prism-rim", "1");
  } catch (error) {
    console.warn("rim init failed", error);
    rim = null;
  }

  try {
    rig = mountDualMascotStage(mascotLayer, {
      mascot: rigMascotSpec(),
      camp: activeCamp && CAMP_TO_NAME[activeCamp] ? CAMP_TO_NAME[activeCamp] : "gemini",
      storage: storageAdapter,
      miniPileEnabled: false,
      quadEnabled: true,
      streaming: false,
      hasError: false,
      reducedMotion,
      orcaWhale: settings.orcaWhale,
      showHabitats: settings.showHabitats,
      rightReserveWidth: 30, // single reservation for the right-wall vial (CSS host has no extra right margin)
      leftReserveWidth: 0,
      popoverRightWidth: 0,
      habitatSeed: 7,
      onCoatChange: (on) => {
        if (destroyed) return;
        if (settings.rainbowCoat !== !!on) void updateSettingsPatch({ rainbowCoat: !!on });
      },
    });
    if (rig) {
      rig.setHabitatsVisible(settings.showHabitats);
      rig.setOrcaWhale(settings.orcaWhale);
      rig.setChromaticCoat(settings.rainbowCoat);
      rig.setState({ mascot: rigMascotSpec(), miniPileEnabled: false });
    }
  } catch (error) {
    console.warn("mascot rig init failed", error);
    rig = null;
  }
}

// ── Cleanup (idempotent) ─────────────────────────────────────────────────────
function cleanup() {
  if (destroyed) return;
  destroyed = true;
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
  if (shakeTimer) { clearTimeout(shakeTimer); shakeTimer = 0; }
  if (resizeRaf) { window.cancelAnimationFrame(resizeRaf); resizeRaf = 0; }
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try { fn(); } catch { /* keep cleaning */ }
  }
  try { rig?.dispose?.(); } catch { /* ignore */ }
  try { rim?.dispose?.(); } catch { /* ignore */ }
  try { vial?.dispose?.(); } catch { /* ignore */ }
  try { ripple?.dispose?.(); } catch { /* ignore */ }
  try { aurora?.dispose?.(); } catch { /* ignore */ }
  rig = null; rim = null; vial = null; ripple = null; aurora = null;
  lastSnapshotRevision = 0;
  lastVisualPulseId = -1;
  latestPulseId = 0;
  pendingOptimistic.clear();
  workerSnapshot = null;
  if (previewMenu) previewMenu.hidden = true;
  if (toastEl) toastEl.hidden = true;
}

// Standalone preview hook (no Orca host): e.g. index.html#state=working&theme=horizon-light&menu=1
// Lets reviewers screenshot the five states/themes outside Orca; ignored inside the real panel.
function applyHashPreview() {
  if (orca) return;
  try {
    const rawHash = String(window.location.hash || "").replace(/^#/, "");
    if (!rawHash) return;
    const q = new URLSearchParams(rawHash);
    const hTheme = q.get("theme");
    if (THEME_IDS.includes(hTheme)) settings = { ...settings, activeTheme: hTheme };
    const hState = q.get("state");
    if (STATE_LIST.includes(hState)) previewState = hState;
    const hMotion = q.get("motion");
    if (MOTION_ORDER.includes(hMotion)) settings = { ...settings, motion: hMotion };
    const hAmbient = q.get("ambient");
    if (AMBIENT_ORDER.includes(hAmbient)) settings = { ...settings, ambientIntensity: hAmbient };
    if (q.get("menu") === "1") uiPrefs.openMenu = true;
    if (q.get("habitats") === "0") settings = { ...settings, showHabitats: false };
    if (q.get("whale") === "blue") settings = { ...settings, orcaWhale: false };
    if (q.get("coat") === "1") settings = { ...settings, rainbowCoat: true };
    const hMascots = q.get("mascots");
    if (hMascots) {
      const parsed = parseMascotSpec(hMascots);
      if (parsed) settings = { ...settings, activeMascots: parsed };
    }
  } catch { /* ignore malformed hash */ }
}

// ── Boot ─────────────────────────────────────────────────────────────────────
async function boot() {
  buildControls();
  bindUiEvents();
  bindStagePointer();
  bindResize();
  // Listen before requesting the snapshot so an early worker push is never missed.
  bindWorkerBridge();
  bindOrcaEvents();

  // Startup reads run in parallel and share one overall time budget, so a hung settings/storage
  // read can never block mounting the stage forever.
  const bootSettingsSeq = ++settingsRequestSeq;
  const settingsP = orca && orca.settings && typeof orca.settings.get === "function"
    ? withTimeout(Promise.resolve().then(() => orca.settings.get()).catch(() => null), STARTUP_TIMEOUT_MS)
    : Promise.resolve(null);
  const prefsP = orca && orca.storage && typeof orca.storage.get === "function"
    ? withTimeout(Promise.resolve().then(() => orca.storage.get("stage.prefs")).catch(() => null), STARTUP_TIMEOUT_MS)
    : Promise.resolve(null);
  const snapshotP = fetchBootSnapshot();
  const [rawSettings, prefs, snapValue] = await Promise.all([settingsP, prefsP, snapshotP]);
  if (destroyed) return;

  applyHashPreview();
  // Only trust the host settings read when no newer worker snapshot already won the race.
  if (bootSettingsSeq === settingsRequestSeq && lastSnapshotRevision === 0 && rawSettings && typeof rawSettings === "object") {
    confirmedSettings = normalizeSettings(rawSettings);
    settings = normalizeSettings(mergeSnapshotSettings(null, confirmedSettings, pendingOverrides()));
  } else if (lastSnapshotRevision === 0 && !pendingOptimistic.size) {
    confirmedSettings = { ...settings };
  }
  themeId = settings.activeTheme;
  if (prefs && typeof prefs === "object" && !Array.isArray(prefs)) {
    uiPrefs.menuUsed = prefs.menuUsed === true;
  }
  if (snapValue && typeof snapValue === "object" && typeof snapValue.state === "string") {
    applySnapshot(snapValue);
  }
  if (!workerSnapshot) applySnapshot(buildLocalSnapshot(), { force: true, local: true });
  effectiveState = realState;
  initModules();
  ready = true;
  bindVisibility();
  if (mq) {
    const onMq = () => { if (!destroyed && settings.motion === "auto") applyMotionSetting(); };
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onMq);
      cleanups.push(() => mq.removeEventListener("change", onMq));
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onMq);
      cleanups.push(() => mq.removeListener(onMq));
    }
  }
  applyAllSettings();
  setStageStateVisual(previewState || effectiveState, { force: true, pulseId: latestPulseId });
  syncVialTokensFromSnapshot(workerSnapshot);
  updatePreviewButtons();
  updateWorkspaceLine();
  const openMenu = !!uiPrefs.openMenu;
  uiPrefs.openMenu = false;
  if (menuToggle) menuToggle.setAttribute("aria-expanded", openMenu ? "true" : "false");
  if (previewMenu) previewMenu.hidden = !openMenu;
  if (doc.hidden) pauseAll();
}

boot().catch((error) => {
  console.warn("Prism Stage failed to boot", error);
  showToast("Prism Stage 初始化失败，已降级显示静态舞台");
});
