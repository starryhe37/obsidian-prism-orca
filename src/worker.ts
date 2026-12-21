import fs from "node:fs";
import path from "node:path";
import { Buffer } from "node:buffer";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { JsonValue, OrcaWorkerApi } from "orca/worker";

/**
 * Obsidian Prism for Orca — trusted worker.
 * Ported from RMvdesi/obsidian-prism (GPL-3.0-only) to the Orca official plugin API.
 * Handles theme application, commands, status bar, five-state aggregation, and panel requests.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ── Public constants / contracts ─────────────────────────────────────────────
export const THEME_IDS = ["obsidian-horizon", "horizon-light"] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export const AMBIENT_VALUES = ["0", "35", "70", "100"] as const;
export type AmbientValue = (typeof AMBIENT_VALUES)[number];
export const PERF_MODES = ["balanced", "performance", "quality"] as const;
export type PerfMode = (typeof PERF_MODES)[number];
export const MOTION_VALUES = ["auto", "on", "off"] as const;
export type MotionValue = (typeof MOTION_VALUES)[number];
export type CampId = "c" | "k" | "d" | "w" | null;
export type AggState = "idle" | "working" | "waiting" | "done" | "error";
export type AgentState = "working" | "blocked" | "waiting" | "done" | "error";
export const CONTEXT_MAX = 512000;
export const DONE_PULSE_MS = 2500;
const MAX_AGENTS = 64;

export interface ThemePreset {
  id: ThemeId;
  shortLabel: string;
  title: string;
  appPath: string;
  terminalPath: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "obsidian-horizon", shortLabel: "OP · Horizon", title: "Obsidian Horizon", appPath: "themes/obsidian-horizon.json", terminalPath: "terminal/obsidian-horizon.json" },
  { id: "horizon-light", shortLabel: "OP · Light", title: "Horizon Light", appPath: "themes/horizon-light.json", terminalPath: "terminal/horizon-light.json" },
];

export interface PluginSettings {
  activeTheme: ThemeId;
  ambientIntensity: AmbientValue;
  performanceMode: PerfMode;
  motion: MotionValue;
  activeMascots: string;
  homeGlow: boolean;
  homeRipple: boolean;
  showVial: boolean;
  showMascots: boolean;
  rimMode: "orbit" | "pointer" | "off";
  cornerStyle: "balanced" | "soft" | "sharp";
  orcaWhale: boolean;
  language: string;
  followUpdates: boolean;
  overview: boolean;
  expandStats: boolean;
  edgeGlow: boolean;
  eventLog: boolean;
  showHabitats: boolean;
  rainbowCoat: boolean;
}

export const DEFAULT_SETTINGS: PluginSettings = {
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
  language: "en",
  followUpdates: false,
  overview: true,
  expandStats: false,
  edgeGlow: true,
  eventLog: true,
  showHabitats: true,
  rainbowCoat: false,
};

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof PluginSettings)[];

export interface WorkspaceInfo {
  workspaceId: string;
  branch: string;
  displayName: string;
}

export interface AgentRecord {
  workspaceId: string | null;
  terminalId: string | null;
  title: string | null;
  agent: string | null;
  camp: CampId;
  state: AgentState;
  stateStartedAt: number;
  sessionId: string | null;
  task: string | null;
}

export interface SnapshotAgent extends AgentRecord {
  camp: CampId;
}

export interface Snapshot {
  state: AggState;
  stateStartedAt: number;
  theme: ThemeId;
  /** Theme whose appearance payload was last successfully applied (may lag settings.activeTheme on failure). */
  appliedTheme: ThemeId;
  settings: PluginSettings;
  workspace: WorkspaceInfo | null;
  agents: SnapshotAgent[];
  activeCamp: CampId;
  totalTokens: number | null;
  contextMax: number;
  donePulseUntil: number;
  /** Increments every time a new done pulse is armed; lets the panel restart its done animation. */
  pulseId: number;
  revision: number;
  receivedAt: number;
}

// ── Pure logic (exported for tests) ──────────────────────────────────────────
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

export function getPreset(id: unknown): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

export function nextThemeId(current: unknown): ThemeId {
  const idx = THEME_PRESETS.findIndex((p) => p.id === current);
  return THEME_PRESETS[(idx + 1) % THEME_PRESETS.length].id;
}

/** auto → off → on → auto */
export function nextMotion(current: unknown): MotionValue {
  if (current === "auto") return "off";
  if (current === "off") return "on";
  return "auto";
}

/** Canonical species order c,k,d,w; returns null for any invalid combination. */
export function parseMascotSpec(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > 32) return null;
  const set = new Set<string>();
  for (const part of trimmed.split(",")) {
    const key = part.trim().toLowerCase();
    if (!/^[ckdw]$/.test(key)) return null;
    set.add(key);
  }
  if (set.size === 0) return null;
  return ["c", "k", "d", "w"].filter((k) => set.has(k)).join(",");
}

export function mapAgentKind(agent: unknown): CampId {
  if (typeof agent !== "string") return null;
  const a = agent.trim().toLowerCase();
  if (!a) return null;
  if (a === "claude" || a === "codex-not" || a.startsWith("claude")) return a.startsWith("claude") ? "c" : null;
  if (a === "gemini" || a === "antigravity" || a.startsWith("gemini") || a.startsWith("antigravity")) return "k";
  if (a === "codex" || a === "gpt" || a === "openai" || a.startsWith("codex") || a.startsWith("gpt")) return "d";
  if (a === "dsh" || a === "deepseek" || a.startsWith("dsh") || a.startsWith("deepseek")) return "w";
  return null;
}

const LANGUAGE_VALUES: readonly string[] = ["en","auto","zh","zh-Hant","ko","ja","es","fr","pt","ru","tr","de"];
export function normalizeSettings(raw: unknown): PluginSettings {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const activeTheme = src.activeTheme === "daylight-caustics" ? "horizon-light" : isThemeId(src.activeTheme) ? src.activeTheme : DEFAULT_SETTINGS.activeTheme;
  const ambientIntensity = typeof src.ambientIntensity === "string" && (AMBIENT_VALUES as readonly string[]).includes(src.ambientIntensity)
    ? (src.ambientIntensity as AmbientValue)
    : DEFAULT_SETTINGS.ambientIntensity;
  const performanceMode = typeof src.performanceMode === "string" && (PERF_MODES as readonly string[]).includes(src.performanceMode)
    ? (src.performanceMode as PerfMode)
    : DEFAULT_SETTINGS.performanceMode;
  const motion = typeof src.motion === "string" && (MOTION_VALUES as readonly string[]).includes(src.motion)
    ? (src.motion as MotionValue)
    : DEFAULT_SETTINGS.motion;
  const activeMascots = parseMascotSpec(src.activeMascots) ?? DEFAULT_SETTINGS.activeMascots;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    activeTheme,
    ambientIntensity,
    performanceMode,
    motion,
    activeMascots,
    homeGlow: bool(src.homeGlow, DEFAULT_SETTINGS.homeGlow),
    homeRipple: bool(src.homeRipple, DEFAULT_SETTINGS.homeRipple),
    showVial: bool(src.showVial, DEFAULT_SETTINGS.showVial),
    showMascots: bool(src.showMascots, DEFAULT_SETTINGS.showMascots),
    rimMode: src.rimMode === "pointer" || src.rimMode === "off" ? src.rimMode : "orbit",
    cornerStyle: src.cornerStyle === "soft" || src.cornerStyle === "sharp" ? src.cornerStyle : "balanced",
    orcaWhale: bool(src.orcaWhale, DEFAULT_SETTINGS.orcaWhale),
    language: typeof src.language === "string" && LANGUAGE_VALUES.includes(src.language) ? src.language : DEFAULT_SETTINGS.language,
    followUpdates: bool(src.followUpdates, DEFAULT_SETTINGS.followUpdates),
    overview: bool(src.overview, DEFAULT_SETTINGS.overview),
    expandStats: bool(src.expandStats, DEFAULT_SETTINGS.expandStats),
    edgeGlow: bool(src.edgeGlow, DEFAULT_SETTINGS.edgeGlow),
    eventLog: bool(src.eventLog, DEFAULT_SETTINGS.eventLog),
    showHabitats: bool(src.showHabitats, DEFAULT_SETTINGS.showHabitats),
    rainbowCoat: bool(src.rainbowCoat, DEFAULT_SETTINGS.rainbowCoat),
  };
}

export type PatchResult = { ok: true; value: Partial<PluginSettings> } | { ok: false; message: string };

/** Validates a settings patch from the panel; rejects unknown keys and out-of-range values. */
export function parseSettingsPatch(patch: unknown): PatchResult {
  if (patch === undefined || patch === null) return { ok: true, value: {} };
  if (typeof patch !== "object" || Array.isArray(patch)) return { ok: false, message: "patch must be an object" };
  const out: Partial<PluginSettings> = {};
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    switch (key) {
      case "ambientIntensity":
        if (typeof value !== "string" || !(AMBIENT_VALUES as readonly string[]).includes(value)) {
          return { ok: false, message: "ambientIntensity must be one of 0, 35, 70, 100" };
        }
        out.ambientIntensity = value as AmbientValue;
        break;
      case "performanceMode":
        if (typeof value !== "string" || !(PERF_MODES as readonly string[]).includes(value)) {
          return { ok: false, message: "performanceMode must be one of balanced, performance, quality" };
        }
        out.performanceMode = value as PerfMode;
        break;
      case "language":
        if (typeof value !== "string" || !LANGUAGE_VALUES.includes(value)) return {ok:false,message:"Unsupported language"};
        out.language = value;
        break;
      case "motion":
        if (typeof value !== "string" || !(MOTION_VALUES as readonly string[]).includes(value)) {
          return { ok: false, message: "motion must be one of auto, on, off" };
        }
        out.motion = value as MotionValue;
        break;
      case "activeMascots": {
        const norm = parseMascotSpec(value);
        if (!norm) return { ok: false, message: "activeMascots must be a comma combination of c, k, d, w" };
        out.activeMascots = norm;
        break;
      }
      case "rimMode":
        if (value !== "orbit" && value !== "pointer" && value !== "off") return { ok: false, message: "Invalid rimMode" };
        out.rimMode = value;
        break;
      case "cornerStyle":
        if (value !== "balanced" && value !== "soft" && value !== "sharp") return { ok: false, message: "Invalid cornerStyle" };
        out.cornerStyle = value;
        break;
      case "homeGlow":
      case "homeRipple":
      case "showVial":
      case "showMascots":
      case "orcaWhale":
      case "followUpdates":
      case "overview":
      case "expandStats":
      case "edgeGlow":
      case "eventLog":
      case "showHabitats":
      case "rainbowCoat":
        if (typeof value !== "boolean") return { ok: false, message: `${key} must be a boolean` };
        out[key] = value;
        break;
      default:
        return { ok: false, message: `unknown or read-only setting: ${key.slice(0, 40)}` };
    }
  }
  return { ok: true, value: out };
}

/** Maps a raw agent.status.changed payload state (+ mainAgent outcome) to our agent state. */
export function resolveAgentEventState(baseState: unknown, outcome?: unknown, rawState?: unknown): AgentState | null {
  let state: AgentState | null = null;
  switch (baseState) {
    case "working": state = "working"; break;
    case "blocked": state = "blocked"; break;
    case "waiting": state = "waiting"; break;
    case "done": state = "done"; break;
    case "error": state = "error"; break;
    default: state = null;
  }
  // `failure` and `interruption` are error signals (README: error includes interruption);
  // a done/interrupted main agent must not light up the calm "done" pulse.
  if (outcome === "failure" || outcome === "interruption" || rawState === "error") return "error";
  return state;
}

/**
 * Five-state aggregation priority:
 * error > waiting (blocked/waiting) > working > done (pulse) > idle.
 * With `doneExpired`, a finished agent no longer holds the done pulse and falls back to idle.
 */
export function computeAggregateState(
  agents: ReadonlyArray<{ state?: string | null }>,
  opts?: { doneExpired?: boolean }
): AggState {
  let hasError = false, hasWaiting = false, hasWorking = false, hasDone = false;
  for (const a of agents) {
    const s = a?.state;
    if (s === "error") hasError = true;
    else if (s === "blocked" || s === "waiting") hasWaiting = true;
    else if (s === "working") hasWorking = true;
    else if (s === "done") hasDone = true;
  }
  if (hasError) return "error";
  if (hasWaiting) return "waiting";
  if (hasWorking) return "working";
  if (hasDone && !opts?.doneExpired) return "done";
  return "idle";
}

/** Active camp = camp of the highest-priority agent (error > waiting > working > done). */
export function pickActiveCamp(agents: ReadonlyArray<{ state?: string | null; camp?: CampId }>): CampId {
  const order = ["error", "waiting", "blocked", "working", "done"];
  for (const state of order) {
    for (const a of agents) {
      if (a?.state === state && a.camp) return a.camp;
    }
  }
  return null;
}

export interface SessionLike {
  workspaceId?: string | null;
  totalTokens?: number | null;
  running?: boolean;
  updatedAt?: number | null;
}

/**
 * Picks the token count for the vial: the sum of running sessions of the workspace when any,
 * otherwise the most recently updated session's totalTokens; null when there is no data.
 */
export function pickTotalTokens(sessions: ReadonlyArray<SessionLike> | null | undefined, workspaceId: string | null): number | null {
  // Without a known workspace id we must never aggregate machine-wide session history.
  if (typeof workspaceId !== "string" || workspaceId.trim().length === 0) return null;
  if (!Array.isArray(sessions) || sessions.length === 0) return null;
  const rows = sessions.filter((s) => {
    if (!s || typeof s !== "object") return false;
    if (s.workspaceId !== workspaceId) return false;
    // Strict: null / strings / booleans are not token counts (Number(null) === 0 must not slip through).
    return typeof s.totalTokens === "number" && Number.isFinite(s.totalTokens) && s.totalTokens >= 0;
  });
  if (rows.length === 0) return null;
  const running = rows.filter((s) => s.running === true);
  if (running.length > 0) {
    const total = running.reduce((sum, s) => sum + (s.totalTokens as number), 0);
    return Number.isFinite(total) ? Math.round(total) : null;
  }
  let latest = rows[0];
  for (const s of rows) {
    if (Number(s.updatedAt ?? 0) > Number(latest.updatedAt ?? 0)) latest = s;
  }
  return Math.round(latest.totalTokens as number);
}

export function validateStorageKey(key: unknown): string | null {
  if (typeof key !== "string" || key.length === 0 || key.length > 64) return null;
  return /^[A-Za-z0-9._-]+$/.test(key) ? key : null;
}

export function isValidJsonValue(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (value === null) return true;
  const t = typeof value;
  if (t === "string") return (value as string).length <= 16384;
  if (t === "number") return Number.isFinite(value as number);
  if (t === "boolean") return true;
  if (Array.isArray(value)) return value.length <= 512 && value.every((v) => isValidJsonValue(v, depth + 1));
  if (t === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length <= 128 && entries.every(([k, v]) => k.length <= 128 && !k.startsWith("__") && isValidJsonValue(v, depth + 1));
  }
  return false;
}

/** Error whose `code` reaches the panel through plugin.request. */
export class PrismPluginError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "PrismPluginError";
    this.code = code;
  }
}

const invalidParams = (message: string) => new PrismPluginError("invalid_params", message);

// ── Worker runtime ───────────────────────────────────────────────────────────
function hostErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}
const errMessage = (error: unknown): string => (typeof error === "object" && error && "message" in error ? String(error.message) : String(error));

const cleanText = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
};

type InternalAgentRecord = AgentRecord & {
  paneKey?: string;
  /** where the current state came from; events win ties over older agents.list snapshots */
  stateSource?: "event" | "list";
  /** true once this completion's done pulse has expired; prevents re-pulsing the same completion */
  pulseConsumed?: boolean;
  /** true while this completion is covered by the currently armed done pulse */
  pulseActive?: boolean;
  /** true when the record was reported by an agents.list refresh (vs. event-only) */
  listed?: boolean;
  /** Local monotonic receipt time, independent of remote clocks. */
  receivedMono?: number;
};

const MAX_CONFLICT_RETRIES = 3;
const EVENT_ONLY_TTL_DEFAULT = 10 * 60_000;

let disposed = false;
let activationEpoch = 0;
let initDone = false;
let initBarrier: Promise<void> = Promise.resolve();
let resolveInitBarrier: (() => void) | null = null;
let settings: PluginSettings = { ...DEFAULT_SETTINGS };
let appliedTheme: ThemeId = DEFAULT_SETTINGS.activeTheme;
let lastSettingsJson = "";
let workspace: WorkspaceInfo | null = null;
let workspaceTerminals: string[] | null = null;
let workspaceKey = "";
let totalTokens: number | null = null;
let aggregate: AggState = "idle";
let stateStartedAt = Date.now();
let activeCamp: CampId = null;
let donePulseUntil = 0;
let pulseId = 0;
let revision = 0;
let lastEventAt = Date.now();
let lastPushedSignature = "";
let statusTooltip = "";

let records = new Map<string, InternalAgentRecord>();
const disposables: { dispose(): void }[] = [];
let doneTimer: ReturnType<typeof setTimeout> | undefined;
let doneGeneration = 0;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let agentsRefreshTimer: ReturnType<typeof setTimeout> | undefined;
let tokenTimer: ReturnType<typeof setTimeout> | undefined;
let tokenDebounce: ReturnType<typeof setTimeout> | undefined;
let eventPruneTimer: ReturnType<typeof setTimeout> | undefined;
let eventPruneAt = 0;
let eventOnlyTtlMs = EVENT_ONLY_TTL_DEFAULT;
let tokenInFlight = false;
let tokenUnavailableLogged = false;
let workspaceEpoch = 0;
let agentEventSeq = 0;
let agentsRequestSeq = 0;
let agentsRequestApplied = 0;
let tokenRequestSeq = 0;
let tokenAppliedSeq = 0;
let tokenPendingRefresh = false;
let queue: Promise<unknown> = Promise.resolve();
let orcaRef: OrcaWorkerApi | null = null;

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

function bumpRevision(): void {
  revision += 1;
  // Force the next flush to publish even if a coalesced caller did not await a signature change.
  lastPushedSignature = "";
}

function clearEventPruneTimer(): void {
  if (eventPruneTimer !== undefined) {
    clearTimeout(eventPruneTimer);
    eventPruneTimer = undefined;
  }
  eventPruneAt = 0;
}

// A stalled settings bridge must not hold the mutation queue indefinitely.
async function boundedRead<T>(read: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("host read timed out")), ms);
    })]);
  } finally { clearTimeout(timer); }
}

async function readSettingsFromHost(orca: OrcaWorkerApi, fallback = settings): Promise<PluginSettings> {
  const epoch = activationEpoch;
  try {
    if (orca.settings?.get) {
      const raw = await boundedRead(() => orca.settings.get(), 1800);
      if (raw && typeof raw === "object") return normalizeSettings(raw);
    }
  } catch { /* try the host API */ }
  if (isDeadEpoch(epoch)) return fallback;
  try {
    const res = await boundedRead(() => orca.host.call("settings.get", {}), 600);
    if (res?.settings && typeof res.settings === "object") return normalizeSettings(res.settings);
  } catch {
    orca.log("Settings unavailable, retaining last confirmed values");
  }
  return { ...fallback };
}

async function writeSettingToHost(orca: OrcaWorkerApi, key: keyof PluginSettings, value: string | boolean): Promise<boolean> {
  if (orca.settings && typeof orca.settings.set === "function") {
    try {
      await orca.settings.set(key, value);
      return true;
    } catch (error) {
      orca.log(`settings.set(${key}) failed: ${errMessage(error)}`);
      return false;
    }
  }
  try {
    await orca.host.call("settings.set", { key, value });
    return true;
  } catch (error) {
    orca.log(`settings.set(${key}) failed: ${errMessage(error)}`);
    return false;
  }
}

let repairHint = "";
async function syncUpdateCheck(orca: OrcaWorkerApi, epoch: number): Promise<void> {
  if (settings.followUpdates) return checkLocalUpgrade(orca,epoch);
  repairHint = "";
  if (!isDeadEpoch(epoch)) await updateStatusBar(orca,getPreset(appliedTheme),epoch);
}
async function checkLocalUpgrade(orca: OrcaWorkerApi, epoch: number): Promise<void> {
  if (process.platform !== "win32" || !settings.followUpdates || isDeadEpoch(epoch)) return;
  try {
    const installer = await import(pathToFileURL(path.join(PLUGIN_ROOT,"tools","chat-renderer.mjs")).href);
    if (isDeadEpoch(epoch) || !settings.followUpdates) return;
    const result: string = installer.followUpdate();
    orca.log("Horizon update check: " + result);
    if (result.startsWith("current ") && !repairHint) return;
    repairHint = result.startsWith("current ") ? "" : result.startsWith("restored ") ? "Reload Orca" : "Run Install.cmd first";
  } catch(error) {
    orca.log("Horizon update skipped: " + errMessage(error));
    repairHint = "Check compatibility";
  }
  if (!isDeadEpoch(epoch)) await updateStatusBar(orca,getPreset(appliedTheme),epoch);
}

async function updateStatusBar(orca: OrcaWorkerApi, preset: ThemePreset, epoch = activationEpoch): Promise<void> {
  // Always reflect the *applied* theme and current motion; if either changes while the host call
  // is in flight, converge with a follow-up call so a stale status bar can never win.
  let target = preset;
  for (let attempt = 0; attempt < 3; attempt++) {
    const motion = settings.motion;
    const hint = repairHint;
    const tooltip = (hint ? hint + " · " : "") + `Theme · ${target.title} · Click to switch light/dark · Motion ${motion}`;
    statusTooltip = tooltip;
    try {
      await orca.host.call("statusBar.update", {
        id: "prism-theme-switcher",
        text: hint ? "OP · " + hint : target.shortLabel,
        icon: "star",
        tone: "accent",
        tooltip,
        visible: true,
      });
    } catch {
      return; /* older hosts / missing item: harmless */
    }
    if (disposed || epoch !== activationEpoch) return;
    const latest = getPreset(appliedTheme);
    if (latest.id === target.id && settings.motion === motion && hint === repairHint) return;
    target = latest;
  }
}

function isBackgroundFieldError(error: unknown): boolean {
  const code = hostErrorCode(error);
  if (code !== "invalid_params" && code !== "invalid_request" && code !== "action_failed") return false;
  // Only a schema rejection of the app background permits destructive degradation.
  // A terminal colour, --background token, or a background service failure does not.
  const msg = errMessage(error).replace(/["'\x60]/g, " ").replace(/\s+/g, " ").trim();
  if (/terminal|tokens?\.|--background|permission|denied|timeout|service|process/i.test(msg)) return false;
  const field = "(?:app[./])?background(?:[./](?:path|videoPath|opacity|size|position))?";
  const invalid = "(?:unknown|unsupported|unrecognized|unexpected|invalid|not (?:accepted|allowed|supported|recognized)|disallowed)";
  return /unrecognized key\(s\) in object: (?:app\.)?background$/i.test(msg)
    || new RegExp("\\b" + invalid + "(?: (?:app|field|property|key|parameter|option))*[ :/]+" + field + "(?: (?:field|property|key|value))?(?=$|[,:;]|[.]($| ))", "i").test(msg)
    || new RegExp("(?:^|[ :/])" + field + "(?: (?:field|property|key))?(?: is)?[ :]+" + "(?:" + invalid + "|must be|expected)\\b", "i").test(msg);
}

async function applyAppearancePayload(
  orca: OrcaWorkerApi,
  appJson: string,
  terminalJson: string
): Promise<{ ok: boolean; strippedBackground: boolean; stageOnly?: boolean; message: string }> {
  const epoch = activationEpoch;
  // Returns null on success, or the apply-phase error (conflict retries always keep the payload intact;
  // appearance.read failures are thrown directly and never downgraded to background-stripping).
  const applyWithRetry = async (appStr: string): Promise<unknown | null> => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
      if (isDeadEpoch(epoch)) throw new Error("plugin deactivated");
      const res = (await orca.host.call("appearance.read", {})) as { revision?: string };
      if (isDeadEpoch(epoch)) throw new Error("plugin deactivated");
      try {
        await orca.host.call("appearance.apply", {
          expectedRevision: res?.revision ?? "",
          app: appStr,
          terminal: terminalJson,
        });
        return null;
      } catch (error) {
        lastError = error;
        if (hostErrorCode(error) === "conflict" && attempt < MAX_CONFLICT_RETRIES) continue;
        return error ?? new Error("appearance.apply rejected");
      }
    }
    return lastError;
  };
  try {
    const firstError = await applyWithRetry(appJson);
    if (firstError === null) return { ok: true, strippedBackground: false, message: "applied" };
    // Orca 1.4.314 can play contributed theme videos but cannot publish them at runtime.
    // Publishing just the colours would deselect the user's native video theme.
    if (/^runtime backgrounds are not supported\.?$/i.test(errMessage(firstError).trim()) &&
        ["invalid_params", "invalid_request", "action_failed"].includes(hostErrorCode(firstError) ?? "")) {
      return { ok: true, strippedBackground: false, stageOnly: true, message: "stage palette only" };
    }
    if (!isBackgroundFieldError(firstError)) {
      // Generic rejection / read failure: report verbatim, never strip fields or claim success.
      return { ok: false, strippedBackground: false, message: errMessage(firstError) };
    }
    // Only an explicit background-field validation rejection retries once with colors only.
    let parsed: Record<string, unknown> | null = null;
    try { parsed = JSON.parse(appJson) as Record<string, unknown>; } catch { parsed = null; }
    if (!parsed || !("background" in parsed)) {
      return { ok: false, strippedBackground: false, message: errMessage(firstError) };
    }
    delete parsed.background;
    const secondError = await applyWithRetry(JSON.stringify(parsed));
    if (secondError === null) {
      return { ok: true, strippedBackground: true, message: "applied colors without background" };
    }
    return { ok: false, strippedBackground: true, message: errMessage(secondError) };
  } catch (error) {
    // appearance.read (or unexpected transport) failure: no background stripping, no success.
    return { ok: false, strippedBackground: false, message: errMessage(error) };
  }
}

function isDeadEpoch(epoch: number): boolean {
  return disposed || epoch !== activationEpoch;
}

async function applyThemeInternal(
  orca: OrcaWorkerApi,
  themeId: ThemeId,
  opts: { persistSetting: boolean; reason: string; desiredSettings?: PluginSettings }
): Promise<{ ok: boolean; strippedBackground: boolean; message: string; stageOnly?: boolean; preset: ThemePreset }> {
  const preset = getPreset(themeId);
  const epoch = activationEpoch;
  if (disposed) return { ok: false, strippedBackground: false, message: "plugin deactivated", preset };
  let appJson: string, terminalJson: string;
  try {
    appJson = fs.readFileSync(path.join(PLUGIN_ROOT, preset.appPath), "utf8");
    terminalJson = fs.readFileSync(path.join(PLUGIN_ROOT, preset.terminalPath), "utf8");
  } catch (error) {
    const message = `theme files unavailable: ${errMessage(error)}`;
    orca.log(message);
    return { ok: false, strippedBackground: false, message, preset };
  }
  const result = await applyAppearancePayload(orca, appJson, terminalJson);
  if (isDeadEpoch(epoch)) return { ok: false, strippedBackground: result.strippedBackground, message: "plugin deactivated", preset };
  if (!result.ok) {
    orca.log(`Failed to apply ${preset.title}: ${result.message}`);
    return { ...result, preset };
  }
  // A local palette is only confirmed after persistence. An actual host publication
  // is visible immediately even when a later settings write fails.
  if (!result.stageOnly) {
    appliedTheme = preset.id;
    bumpRevision();
  }
  if (opts.persistSetting) {
    const saved = await writeSettingToHost(orca, "activeTheme", preset.id);
    if (isDeadEpoch(epoch)) return { ok: false, strippedBackground: result.strippedBackground, message: "plugin deactivated", preset };
    if (!saved) {
      const rb = await readSettingsFromHost(orca);
      if (isDeadEpoch(epoch)) return { ok: false, strippedBackground: result.strippedBackground, message: "plugin deactivated", preset };
      settings = rb;
      lastSettingsJson = JSON.stringify(settings);
      await updateStatusBar(orca, getPreset(appliedTheme), epoch);
      if (isDeadEpoch(epoch)) return { ok: false, strippedBackground: result.strippedBackground, message: "plugin deactivated", preset };
      bumpRevision();
      schedulePush(true);
      const message = result.stageOnly ? "stage palette could not be persisted" : "appearance applied but activeTheme setting could not be persisted";
      orca.log(`${preset.title}: ${message}`);
      return { ok: false, strippedBackground: result.strippedBackground, message, preset };
    }
    settings = { ...settings, activeTheme: preset.id };
  } else if (opts.desiredSettings) {
    settings = normalizeSettings({ ...opts.desiredSettings, activeTheme: preset.id });
  } else {
    settings = { ...settings, activeTheme: preset.id };
  }
  if (result.stageOnly) appliedTheme = preset.id;
  lastSettingsJson = JSON.stringify(settings);
  bumpRevision();
  await updateStatusBar(orca, preset, epoch);
  if (isDeadEpoch(epoch)) return { ok: false, strippedBackground: result.strippedBackground, message: "plugin deactivated", preset };
  schedulePush(true);
  orca.log(
    `Applied ${result.stageOnly ? "stage palette " : ""}${preset.title} via ${opts.reason}${result.strippedBackground ? " (colors only; background field stripped)" : ""}`
  );
  return { ...result, preset };
}

function clearDoneTimer(): void {
  doneGeneration += 1;
  if (doneTimer !== undefined) {
    clearTimeout(doneTimer);
    doneTimer = undefined;
  }
}

function armDoneTimer(): void {
  if (doneTimer !== undefined) {
    clearTimeout(doneTimer);
    doneTimer = undefined;
  }
  const gen = ++doneGeneration;
  const delay = Math.max(0, donePulseUntil - Date.now());
  doneTimer = setTimeout(() => {
    doneTimer = undefined;
    if (disposed || gen !== doneGeneration) return;
    recomputeAggregate(Date.now(), { doneExpired: true });
    schedulePush();
  }, delay);
  (doneTimer as { unref?: () => void }).unref?.();
}

function recomputeAggregate(now: number, opts?: { doneExpired?: boolean; stateStartedAt?: number }): void {
  const all = [...records.values()];
  const prevAggregate = aggregate, prevPulseUntil = donePulseUntil, prevCamp = activeCamp, prevStarted = stateStartedAt;
  if (opts?.doneExpired) {
    // Consume every completion covered by the pulse that just expired. Later unrelated events
    // or agents.list refreshes see these records as settled (idle) and never re-pulse them.
    for (const rec of all) {
      if (rec.state === "done") {
        rec.pulseConsumed = true;
        rec.pulseActive = false;
      }
    }
  }
  const settled = (rec: InternalAgentRecord) => rec.state === "done" && rec.pulseConsumed === true;
  const effective = all.map((rec) => (settled(rec) ? { state: "idle", camp: rec.camp } : rec));
  const next = computeAggregateState(effective);
  if (next === "done") {
    const freshDone = all.filter((rec) => rec.state === "done" && rec.pulseConsumed !== true);
    const hasUncovered = freshDone.some((rec) => rec.pulseActive !== true);
    const needsPulse = aggregate !== "done" || hasUncovered;
    if (needsPulse) {
      pulseId += 1;
      donePulseUntil = now + DONE_PULSE_MS;
      for (const rec of freshDone) rec.pulseActive = true;
      if (aggregate !== "done" || hasUncovered || opts?.stateStartedAt !== undefined) {
        stateStartedAt = opts?.stateStartedAt ?? now;
      }
      armDoneTimer();
    }
    aggregate = "done";
  } else {
    clearDoneTimer();
    donePulseUntil = 0;
    for (const rec of all) {
      if (rec.state === "done" && rec.pulseActive) {
        rec.pulseConsumed = true;
        rec.pulseActive = false;
      }
    }
    if (next !== aggregate) {
      aggregate = next;
      stateStartedAt = next === "idle" ? now : (opts?.stateStartedAt ?? now);
    }
  }
  activeCamp = pickActiveCamp(effective);
  lastEventAt = now;
  if (aggregate !== prevAggregate || donePulseUntil !== prevPulseUntil || activeCamp !== prevCamp || stateStartedAt !== prevStarted) {
    bumpRevision();
  }
}

function scheduleEventPrune(): void {
  if (disposed) return;
  let earliest = Infinity;
  for (const rec of records.values()) {
    if (rec.listed === true || !rec.paneKey) continue;
    const deadline = (rec.receivedMono ?? performance.now()) + eventOnlyTtlMs;
    if (deadline < earliest) earliest = deadline;
  }
  if (!Number.isFinite(earliest)) {
    clearEventPruneTimer();
    return;
  }
  if (eventPruneTimer !== undefined) {
    if (eventPruneAt <= earliest) return;
    clearEventPruneTimer();
  }
  eventPruneAt = earliest;
  const delay = Math.max(0, earliest - performance.now()) + 5;
  eventPruneTimer = setTimeout(() => {
    eventPruneTimer = undefined;
    eventPruneAt = 0;
    if (disposed) return;
    pruneExpiredEventOnly(performance.now());
    scheduleEventPrune();
  }, delay);
  (eventPruneTimer as { unref?: () => void }).unref?.();
}

function pruneExpiredEventOnly(now: number): void {
  let changed = false;
  for (const [key, rec] of [...records.entries()]) {
    if (rec.listed === true || !rec.paneKey) continue;
    if (now - (rec.receivedMono ?? now) >= eventOnlyTtlMs) {
      records.delete(key);
      changed = true;
    }
  }
  if (changed) {
    recomputeAggregate(Date.now());
    bumpRevision();
    schedulePush();
  }
}

function recordsSignature(map: Map<string, InternalAgentRecord>): string {
  return JSON.stringify(
    [...map.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, r]) => [
        key, r.workspaceId, r.terminalId, r.title, r.agent, r.camp, r.state, r.stateStartedAt,
        r.sessionId, r.task, r.paneKey, r.stateSource, r.pulseConsumed === true, r.pulseActive === true, r.listed === true,
      ])
  );
}

function buildSnapshot(): Snapshot {
  const agents: SnapshotAgent[] = [...records.values()]
    .slice(0, MAX_AGENTS)
    .map((r) => ({
      workspaceId: r.workspaceId,
      terminalId: r.terminalId,
      title: r.title,
      agent: r.agent,
      camp: r.camp,
      state: r.state,
      stateStartedAt: r.stateStartedAt,
      sessionId: r.sessionId,
      task: r.task,
    }));
  return {
    state: aggregate,
    stateStartedAt,
    theme: settings.activeTheme,
    appliedTheme,
    settings: { ...settings },
    workspace: workspace ? { ...workspace } : null,
    agents,
    activeCamp,
    totalTokens,
    contextMax: CONTEXT_MAX,
    donePulseUntil,
    pulseId,
    revision,
    receivedAt: lastEventAt,
  };
}

function schedulePush(immediate = false): void {
  if (disposed) return;
  if (immediate) {
    if (pushTimer !== undefined) { clearTimeout(pushTimer); pushTimer = undefined; }
    pushSnapshot();
    return;
  }
  if (pushTimer !== undefined) return;
  pushTimer = setTimeout(() => {
    pushTimer = undefined;
    pushSnapshot();
  }, 30);
  (pushTimer as { unref?: () => void }).unref?.();
}

function pushSnapshot(): void {
  const orca = orcaRef;
  if (disposed || !orca || !initDone) return;
  const snap = buildSnapshot();
  const sig = JSON.stringify({ ...snap, receivedAt: 0 });
  if (sig === lastPushedSignature) return;
  lastPushedSignature = sig;
  try {
    orca.panels.post("stage.state", snap as unknown as JsonValue);
  } catch {
    /* fire-and-forget; panels may be closed */
  }
}

// ── Host data readers ────────────────────────────────────────────────────────
type HostContextLike = {
  workspaceId?: string;
  branch?: string;
  displayName?: string;
  terminals?: Array<{ id?: string; title?: string }>;
} | null;

function normalizeWorkspace(ctx: HostContextLike): { ws: WorkspaceInfo | null; terminals: string[] | null; key: string } {
  const id = ctx && typeof ctx.workspaceId === "string" ? ctx.workspaceId.trim() : "";
  if (!ctx || !id) return { ws: null, terminals: null, key: JSON.stringify([null, null]) };
  const ws: WorkspaceInfo = {
    workspaceId: id,
    branch: cleanText(ctx.branch, 80) ?? "",
    displayName: cleanText(ctx.displayName, 120) ?? "",
  };
  const terminals = Array.isArray(ctx.terminals)
    ? ctx.terminals.map((t) => cleanText(t && typeof t === "object" ? t.id : null, 80)).filter((x): x is string => Boolean(x)).sort()
    : null;
  return { ws, terminals, key: JSON.stringify([ws, terminals, Array.isArray(ctx.terminals) ? ctx.terminals.map(t => t?.title) : null]) };
}

async function refreshWorkspaceFromHost(orca: OrcaWorkerApi): Promise<void> {
  const epoch = workspaceEpoch;
  const actEpoch = activationEpoch;
  try {
    if (!orca.host.has("workspace.readContext")) return;
    const ctx = (await orca.host.call("workspace.readContext", {})) as HostContextLike;
    if (isDeadEpoch(actEpoch) || epoch !== workspaceEpoch) return; // a newer workspace.changed won the race
    const norm = normalizeWorkspace(ctx);
    if (!norm.ws) return;
    workspace = norm.ws;
    workspaceTerminals = norm.terminals;
    workspaceKey = norm.key;
    if (initDone) { bumpRevision(); schedulePush(); }
  } catch {
    /* workspace info is optional */
  }
}

function sameNullable(a: string | null | undefined, b: string | null | undefined): boolean {
  // Session identity is "compatible" unless both sides name different known sessions. Events may
  // omit sessionId while agents.list rows include it; an unknown side must not drop event state.
  return !(a && b && a !== b);
}

function findEventExisting(paneKey: string, terminalId: string | null, sessionId: string | null, wsId: string | null): { key: string; rec: InternalAgentRecord; sameSession: boolean } | null {
  const paneK = `pane:${paneKey}`;
  const direct = records.get(paneK);
  if (direct) return { key: paneK, rec: direct, sameSession: sameNullable(direct.terminalId, terminalId) && sameNullable(direct.sessionId, sessionId) };
  for (const [key, rec] of records.entries()) {
    if (wsId && rec.workspaceId && rec.workspaceId !== wsId) continue;
    if (terminalId && rec.terminalId === terminalId) {
      return { key, rec, sameSession: sameNullable(rec.sessionId, sessionId) };
    }
    if (!terminalId && sessionId && rec.sessionId === sessionId) {
      return { key, rec, sameSession: true };
    }
  }
  return null;
}

async function refreshAgentsFromHost(orca: OrcaWorkerApi): Promise<boolean> {
  if (disposed) return false;
  const actEpoch = activationEpoch;
  const epoch = workspaceEpoch;
  const wsId = workspace?.workspaceId || "";
  if (!wsId) {
    // No focused workspace id: never aggregate across workspaces.
    if (records.size > 0) {
      records.clear();
      clearDoneTimer();
      donePulseUntil = 0;
      clearEventPruneTimer();
      recomputeAggregate(Date.now());
      bumpRevision();
      return true;
    }
    return false;
  }
  if (!orca.host.has("agents.list")) return false;
  const reqSeq = ++agentsRequestSeq;
  const eventSeq = agentEventSeq;
  let list: Array<{ terminalId?: string | null; title?: string | null; agent?: string | null; state?: string; stateStartedAt?: number; sessionId?: string | null; task?: { title?: string } | null }>;
  try {
    const res = (await orca.host.call("agents.list", { workspaceId: wsId })) as { agents?: typeof list } | undefined;
    list = Array.isArray(res?.agents) ? res!.agents! : [];
  } catch {
    return false;
  }
  // Discard stale responses: workspace changed while the call was in flight, plugin deactivated,
  // or a newer request already applied its result.
  if (isDeadEpoch(actEpoch) || epoch !== workspaceEpoch || eventSeq !== agentEventSeq || reqSeq < agentsRequestApplied) return false;
  agentsRequestApplied = reqSeq;
  const beforeSig = recordsSignature(records);
  const prev = [...records.values()];
  const next = new Map<string, InternalAgentRecord>();
  const consumed = new Set<InternalAgentRecord>();
  const now = Date.now();
  list.forEach((row, idx) => {
    if (!row || typeof row !== "object") return;
    const terminalId = cleanText(row.terminalId, 80) ?? null;
    if (terminalId && workspaceTerminals && !workspaceTerminals.includes(terminalId)) return;
    const sessionId = cleanText(row.sessionId, 100) ?? null;
    // Strict identity match: same workspace + terminalId (or sessionId when terminal is absent).
    let match: InternalAgentRecord | null = null;
    let sameSession = false;
    for (const p of prev) {
      if (consumed.has(p)) continue;
      if (p.workspaceId && p.workspaceId !== wsId) continue;
      if (terminalId) {
        if (p.terminalId !== terminalId) continue;
      } else if (sessionId) {
        if (p.sessionId !== sessionId) continue;
      } else {
        continue;
      }
      consumed.add(p);
      if (terminalId && sessionId && p.sessionId && p.sessionId !== sessionId) {
        // Same terminal, different known session: never inherit the old session's state/override.
        match = null;
        sameSession = false;
      } else {
        match = p;
        sameSession = sameNullable(p.sessionId, sessionId);
      }
      break;
    }
    const rowState = resolveAgentEventState(row.state === "error" ? "error" : row.state) ?? "waiting";
    const rowStart = Number.isFinite(Number(row.stateStartedAt)) ? Number(row.stateStartedAt) : now;
    // Events and list snapshots share one monotonic timestamp rule: a working/waiting/error/done
    // event wins over a list row whose stateStartedAt is not newer; a newer row replaces the event.
    const useEventState = Boolean(match && sameSession && match.stateSource === "event" && Number(match.stateStartedAt || 0) >= rowStart);
    const state: AgentState = useEventState ? match!.state : rowState;
    const startedAt = useEventState ? Number(match!.stateStartedAt) : rowStart;
    const preservePulse = state === "done" && Boolean(match) && match!.state === "done" && Number(match!.stateStartedAt) === startedAt;
    const key = match?.paneKey ? `pane:${match.paneKey}` : `term:${terminalId ?? sessionId ?? idx}`;
    const title = cleanText(row.title, 120) ?? (match?.title ?? null);
    const agent = cleanText(row.agent, 40) ?? (match?.agent ?? null);
    const taskTitle = cleanText(row.task && typeof row.task === "object" ? row.task.title : null, 160) ?? (match?.task ?? null);
    next.set(key, {
      workspaceId: wsId,
      terminalId,
      title,
      agent,
      camp: mapAgentKind(agent),
      state,
      stateStartedAt: startedAt,
      sessionId: sessionId ?? match?.sessionId ?? null,
      task: taskTitle,
      paneKey: match?.paneKey,
      stateSource: useEventState ? "event" : "list",
      pulseConsumed: preservePulse ? match!.pulseConsumed === true : false,
      pulseActive: preservePulse ? match!.pulseActive === true : false,
      listed: true,
      receivedMono: match?.receivedMono,
    });
  });
  // A list that raced any event was already discarded above.
  for (const rec of prev) {
    if (consumed.has(rec) || !rec.paneKey || rec.workspaceId !== wsId || rec.listed) continue;
    if (performance.now() - (rec.receivedMono ?? 0) < eventOnlyTtlMs) next.set(`pane:${rec.paneKey}`, rec);
  }
  records = next;
  const afterSig = recordsSignature(records);
  scheduleEventPrune();
  const changed = beforeSig !== afterSig;
  if (changed) bumpRevision();
  return changed;
}

function scheduleAgentsRefresh(immediate = false): void {
  if (disposed) return;
  if (agentsRefreshTimer !== undefined) clearTimeout(agentsRefreshTimer);
  const delay = immediate ? 0 : 160;
  const actEpoch = activationEpoch;
  agentsRefreshTimer = setTimeout(() => {
    agentsRefreshTimer = undefined;
    const orca = orcaRef;
    if (!orca || disposed || actEpoch !== activationEpoch) return;
    void refreshAgentsFromHost(orca).then((changed) => {
      if (disposed || actEpoch !== activationEpoch) return;
      if (changed) {
        recomputeAggregate(Date.now());
        schedulePush();
      }
    });
  }, delay);
  (agentsRefreshTimer as { unref?: () => void }).unref?.();
}

async function refreshTotalTokens(orca: OrcaWorkerApi): Promise<void> {
  if (disposed) return;
  if (tokenInFlight) {
    // A refresh was requested while a request is in flight (e.g. workspace.changed): rerun once
    // after the in-flight request settles instead of silently dropping it.
    tokenPendingRefresh = true;
    return;
  }
  const actEpoch = activationEpoch;
  const wsId = workspace?.workspaceId || "";
  if (!wsId) {
    // Unknown workspace: clear tokens and never request machine-wide session history.
    tokenPendingRefresh = false;
    if (totalTokens !== null) {
      totalTokens = null;
      bumpRevision();
      schedulePush();
    }
    return;
  }
  if (!orca.host.has("agent.listSessions")) {
    tokenPendingRefresh = false;
    if (totalTokens !== null) {
      totalTokens = null;
      bumpRevision();
      schedulePush();
    }
    return;
  }
  tokenInFlight = true;
  tokenPendingRefresh = false;
  const epoch = workspaceEpoch;
  const reqSeq = ++tokenRequestSeq;
  let retry = false;
  try {
    const res = (await boundedRead(() => orca.host.call("agent.listSessions", { workspaceId: wsId, limit: 24 }), 5000)) as { sessions?: SessionLike[] } | undefined;
    if (isDeadEpoch(actEpoch)) return;
    if (epoch !== workspaceEpoch) {
      // Workspace changed while the call was in flight: discard and rerun for the new workspace.
      retry = true;
    } else if (reqSeq >= tokenAppliedSeq) {
      tokenAppliedSeq = reqSeq;
      const next = pickTotalTokens(res?.sessions, wsId);
      if (next !== totalTokens) {
        totalTokens = next;
        bumpRevision();
        schedulePush();
      }
    }
  } catch (error) {
    if (isDeadEpoch(actEpoch)) return;
    if (epoch !== workspaceEpoch) {
      retry = true;
    } else {
      if (totalTokens !== null) {
        totalTokens = null;
        bumpRevision();
        schedulePush();
      }
      if (!tokenUnavailableLogged) {
        tokenUnavailableLogged = true;
        orca.log(`agent.listSessions unavailable (${hostErrorCode(error) ?? "unknown"}); vial will show a placeholder water level`);
      }
    }
  } finally {
    if (!isDeadEpoch(actEpoch)) {
      tokenInFlight = false;
      if (tokenPendingRefresh) retry = true;
      tokenPendingRefresh = false;
      if (retry || epoch !== workspaceEpoch) scheduleTokenRefresh(0);
    }
  }
}

function scheduleTokenRefresh(delay = 500): void {
  if (disposed) return;
  if (tokenDebounce !== undefined) clearTimeout(tokenDebounce);
  const actEpoch = activationEpoch;
  tokenDebounce = setTimeout(() => {
    tokenDebounce = undefined;
    const orca = orcaRef;
    if (orca && !disposed && actEpoch === activationEpoch) void refreshTotalTokens(orca);
  }, delay);
  (tokenDebounce as { unref?: () => void }).unref?.();
}

// ── Event handlers ───────────────────────────────────────────────────────────
function handleAgentStatusChanged(payload: unknown): void {
  if (disposed || !payload || typeof payload !== "object") return;
  const p = payload as {
    workspaceId?: string | null; workspaceListId?: string; paneKey?: string; terminalId?: string;
    title?: string; state?: string; receivedAt?: number; sessionId?: string;
    mainAgent?: { state?: string; outcome?: string; stateStartedAt?: number };
  };
  const curWs = workspace?.workspaceId || null;
  // Without a known focused workspace id we cannot attribute events to a workspace: ignore them
  // instead of leaking another workspace's activity into the idle snapshot.
  if (!curWs) return;
  const payloadWs = p.workspaceId ?? p.workspaceListId ?? null;
  if (payloadWs !== curWs) return;
  const paneKey = cleanText(p.paneKey, 120);
  if (!paneKey) return;
  const baseState = p.mainAgent?.state ?? p.state;
  const resolved = resolveAgentEventState(baseState, p.mainAgent?.outcome, p.state);
  if (!resolved) return;
  const now = Number.isFinite(Number(p.receivedAt)) && Number(p.receivedAt) > 0 ? Number(p.receivedAt) : Date.now();
  const terminalId = cleanText(p.terminalId, 80) ?? null;
  if (terminalId && workspaceTerminals && !workspaceTerminals.includes(terminalId)) return;
  const sessionId = cleanText(p.sessionId, 100) ?? null;
  const key = `pane:${paneKey}`;
  const found = findEventExisting(paneKey, terminalId, sessionId, curWs);
  const existing = found ? found.rec : null;
  const inherit = Boolean(found && found.sameSession);
  if (found && found.key !== key) records.delete(found.key);
  const heldAgent = cleanText(existing?.agent, 40) ?? null;
  const explicitStart = Number(p.mainAgent?.stateStartedAt);
  const hasExplicitStart = Number.isFinite(explicitStart) && explicitStart > 0;
  // Done events without an explicit stateStartedAt must not treat every receivedAt as a new
  // completion: reuse the existing done completion timestamp for the same pane/session.
  const startedAt = hasExplicitStart
    ? explicitStart
    : resolved === "done" && inherit && existing && existing.state === "done"
      ? Number(existing.stateStartedAt)
      : now;
  // Same completion = same session still done with the same stateStartedAt (duplicate/replayed event).
  // A fresh completion (re-entered done, new session or a new stateStartedAt) gets a fresh pulse.
  const sameDoneCompletion = inherit && Boolean(existing) && existing!.state === "done" && resolved === "done" && Number(existing!.stateStartedAt) === startedAt;
  const rec: InternalAgentRecord = {
    workspaceId: curWs,
    terminalId: terminalId ?? (inherit ? existing?.terminalId ?? null : null),
    title: cleanText(p.title, 120) ?? (inherit ? existing?.title ?? null : null),
    agent: inherit ? heldAgent : null,
    camp: mapAgentKind(inherit ? heldAgent : null),
    state: resolved,
    stateStartedAt: startedAt,
    sessionId: sessionId ?? (inherit ? existing?.sessionId ?? null : null),
    task: inherit ? existing?.task ?? null : null,
    paneKey,
    stateSource: "event",
    pulseConsumed: sameDoneCompletion ? existing!.pulseConsumed === true : false,
    pulseActive: sameDoneCompletion ? existing!.pulseActive === true : false,
    listed: inherit ? existing?.listed === true : false,
    receivedMono: performance.now(),
  };
  agentEventSeq++;
  records.set(key, rec);
  recomputeAggregate(Date.now(), { stateStartedAt: rec.stateStartedAt });
  bumpRevision();
  scheduleAgentsRefresh();
  scheduleTokenRefresh(400);
  scheduleEventPrune();
  schedulePush();
}

function pruneRecordsForClosedTerminals(terminals: string[]): boolean {
  const open = new Set(terminals);
  let changed = false;
  for (const [key, rec] of [...records.entries()]) {
    if (rec.terminalId) {
      if (!open.has(rec.terminalId)) {
        records.delete(key);
        changed = true;
      }
    } else if (open.size === 0) {
      records.delete(key);
      changed = true;
    }
  }
  return changed;
}

function handleWorkspaceChanged(payload: unknown): void {
  if (disposed || !payload || typeof payload !== "object") return;
  const ctx = ((payload as { context?: HostContextLike }).context ?? null) as HostContextLike;
  const norm = normalizeWorkspace(ctx);
  if (norm.key === workspaceKey) return;
  const wsChanged = norm.ws?.workspaceId !== workspace?.workspaceId;
  const actEpoch = activationEpoch;
  workspaceKey = norm.key;
  workspace = norm.ws;
  workspaceTerminals = norm.terminals;
  const orca = orcaRef;
  if (!wsChanged) {
    // Same workspace, only its terminal list changed (open/close/rename): prune closed terminals
    // immediately and recompute without bumping the workspace epoch or dropping token data.
    agentEventSeq++;
    if (norm.terminals && pruneRecordsForClosedTerminals(norm.terminals)) {
      recomputeAggregate(Date.now());
      scheduleEventPrune();
    }
    bumpRevision();
    schedulePush();
    scheduleAgentsRefresh(true);
    scheduleTokenRefresh(80);
    return;
  }
  workspaceEpoch += 1; // invalidate every in-flight agents.list / agent.listSessions response
  records.clear();
  clearDoneTimer();
  clearEventPruneTimer();
  donePulseUntil = 0;
  totalTokens = null;
  tokenUnavailableLogged = false;
  aggregate = "idle";
  stateStartedAt = Date.now();
  activeCamp = null;
  pulseId = 0;
  lastEventAt = Date.now();
  bumpRevision();
  const wsId = workspace?.workspaceId || "";
  if (!orca) {
    schedulePush();
    return;
  }
  if (!wsId) {
    // Unknown workspace: stay idle, no tokens and no cross-workspace aggregation until a valid
    // workspace.changed context arrives.
    schedulePush(true);
    return;
  }
  void refreshAgentsFromHost(orca).then((changed) => {
    if (isDeadEpoch(actEpoch)) return;
    if (changed || records.size === 0) recomputeAggregate(Date.now());
    schedulePush();
  });
  scheduleTokenRefresh(80);
  schedulePush();
}

async function syncSettingsFromHost(orca: OrcaWorkerApi, changedKey?: string): Promise<void> {
  if (disposed) return;
  const epoch = activationEpoch;
  const next = await readSettingsFromHost(orca);
  if (isDeadEpoch(epoch)) return;
  const followChanged = settings.followUpdates !== next.followUpdates;
  const nextJson = JSON.stringify(next);
  // A failed persistence leaves the applied preset ahead of the saved value. An unrelated
  // motion/coat echo must not switch appearance back to that older saved preset.
  const themeRequested = !changedKey || changedKey === "activeTheme" || next.activeTheme !== settings.activeTheme;
  if (nextJson === lastSettingsJson && (!themeRequested || next.activeTheme === appliedTheme)) return;
  if (themeRequested && next.activeTheme !== appliedTheme) {
    // Another surface (Settings UI or another panel) picked a theme: apply it without writing back.
    // Caches are committed only inside applyThemeInternal after the appearance apply succeeds, so a
    // failed apply leaves lastSettingsJson untouched and a repeated echo can retry.
    const res = await applyThemeInternal(orca, next.activeTheme, { persistSetting: false, reason: "settings", desiredSettings: next });
    if (isDeadEpoch(epoch)) return;
    if (res.ok) {
      if (followChanged) await syncUpdateCheck(orca,epoch);
      return;
    }
    orca.log(`Theme sync from settings failed: ${res.message}`);
    next.activeTheme = settings.activeTheme;
  }
  const motionChanged = settings.motion !== next.motion;
  settings = next;
  lastSettingsJson = JSON.stringify(settings);
  bumpRevision();
  if (followChanged) await syncUpdateCheck(orca,epoch);
  else if (motionChanged || changedKey === "motion") await updateStatusBar(orca, getPreset(appliedTheme), epoch);
  if (!isDeadEpoch(epoch)) schedulePush();
}


// ── Activation ───────────────────────────────────────────────────────────────
export default function activate(orca: OrcaWorkerApi): void {
  disposed = false;
  const epoch = ++activationEpoch;
  orcaRef = orca;
  queue = Promise.resolve();
  lastPushedSignature = "";
  records = new Map();
  workspaceEpoch += 1; // invalidate any leftover in-flight reads from a previous activation
  agentsRequestSeq = 0;
  agentsRequestApplied = 0;
  tokenRequestSeq = 0;
  tokenAppliedSeq = 0;
  tokenInFlight = false;
  tokenPendingRefresh = false;
  tokenUnavailableLogged = false;
  donePulseUntil = 0;
  pulseId = 0;
  aggregate = "idle";
  stateStartedAt = Date.now();
  activeCamp = null;
  totalTokens = null;
  workspace = null;
  workspaceTerminals = null;
  workspaceKey = "";
  settings = { ...DEFAULT_SETTINGS };
  repairHint = "";
  appliedTheme = DEFAULT_SETTINGS.activeTheme;
  lastSettingsJson = "";
  revision = 0;
  initDone = false;
  const envTtl = Number(process.env.PRISM_EVENT_ONLY_TTL_MS);
  eventOnlyTtlMs = Number.isFinite(envTtl) && envTtl >= 20 ? envTtl : EVENT_ONLY_TTL_DEFAULT;
  clearEventPruneTimer();
  if (resolveInitBarrier) {
    try { resolveInitBarrier(); } catch { /* ignore */ }
  }
  initBarrier = new Promise<void>((resolve) => { resolveInitBarrier = resolve; });
  const resolveInit = () => {
    if (epoch !== activationEpoch) return;
    try { resolveInitBarrier?.(); } catch { /* ignore */ }
    resolveInitBarrier = null;
  };

  async function primeRuntime(target: OrcaWorkerApi, actEpoch: number): Promise<void> {
    if (isDeadEpoch(actEpoch)) return;
    void refreshTotalTokens(target);
    await refreshAgentsFromHost(target);
    if (isDeadEpoch(actEpoch)) return;
    recomputeAggregate(Date.now());
    schedulePush(true);
  }

  // Initialization is the first serialized task: commands, settings echoes and panel writes queued
  // afterwards cannot interleave with the initial settings read. The barrier resolves as soon as
  // settings are committed, and the first snapshot is only pushed after settings are ready.
  const initTask = enqueue(async () => {
    if (disposed || epoch !== activationEpoch) {
      resolveInit();
      return;
    }
    const workspaceReady = refreshWorkspaceFromHost(orca);
    const loadedSettings = await readSettingsFromHost(orca);
    if (disposed || epoch !== activationEpoch) {
      resolveInit();
      return;
    }
    repairHint = "";
    settings = loadedSettings;
    appliedTheme = settings.activeTheme;
    lastSettingsJson = JSON.stringify(settings);
    initDone = true;
    resolveInit();
    bumpRevision();
    // Runtime priming runs outside the serialization lock so slow host reads do not block commands.
    schedulePush();
    void updateStatusBar(orca, getPreset(appliedTheme), epoch);
    if (settings.followUpdates) void checkLocalUpgrade(orca,epoch);
    void workspaceReady.then(() => primeRuntime(orca, epoch)).catch(error => orca.log(errMessage(error)));
  });

  disposables.push(
    orca.commands.register("cycle-theme", async () => {
      return enqueue(async () => {
        if (disposed || epoch !== activationEpoch) return "Plugin deactivated";
        const next = nextThemeId(appliedTheme);
        const result = await applyThemeInternal(orca, next, { persistSetting: true, reason: "command" });
        if (disposed || epoch !== activationEpoch) return "Plugin deactivated";
        if (!result.ok) return `Failed to switch theme: ${result.message}`;
        if (result.stageOnly) return `Selected ${result.preset.title}.`;
        return `Switched to ${result.preset.title}`;
      });
    })
  );

  disposables.push(
    orca.commands.register("toggle-motion", async () => {
      return enqueue(async () => {
        if (disposed || epoch !== activationEpoch) return "Plugin deactivated";
        const next = nextMotion(settings.motion);
        const saved = await writeSettingToHost(orca, "motion", next);
        if (disposed || epoch !== activationEpoch) return "Plugin deactivated";
        if (!saved) {
          orca.log(`Motion mode not changed: could not persist ${next}`);
          return `Obsidian Prism motion: failed to persist ${next}`;
        }
        settings = { ...settings, motion: next };
        lastSettingsJson = JSON.stringify(settings);
        bumpRevision();
        await updateStatusBar(orca, getPreset(appliedTheme), epoch);
        if (disposed || epoch !== activationEpoch) return "Plugin deactivated";
        schedulePush();
        orca.log(`Motion mode: ${next}`);
        return `Obsidian Prism motion: ${next}`;
      });
    })
  );

  try {
    disposables.push(
      orca.events.on("agent.status.changed", (payload) => {
        if (epoch !== activationEpoch) return;
        handleAgentStatusChanged(payload);
      })
    );
  } catch (error) {
    orca.log(`events.on(agent.status.changed) failed: ${errMessage(error)}`);
  }
  try {
    disposables.push(
      orca.events.on("workspace.changed", (payload) => {
        if (epoch !== activationEpoch) return;
        handleWorkspaceChanged(payload);
      })
    );
  } catch (error) {
    orca.log(`events.on(workspace.changed) failed: ${errMessage(error)}`);
  }

  try {
    if (orca.settings && typeof orca.settings.onDidChange === "function") {
      disposables.push(
        orca.settings.onDidChange((change) => {
          if (disposed || epoch !== activationEpoch) return;
          const key = change && typeof change.key === "string" ? change.key : undefined;
          if (key && !(SETTING_KEYS as string[]).includes(key)) return;
          void enqueue(async () => { if (!isDeadEpoch(epoch)) await syncSettingsFromHost(orca, key); }).catch(() => undefined);
        })
      );
    }
  } catch (error) {
    orca.log(`settings.onDidChange failed: ${errMessage(error)}`);
  }

  disposables.push(
    orca.panels.handle("stage.getSnapshot", async () => {
      if (!initDone) {
        try { await initBarrier; } catch { /* ignore */ }
      }
      if (disposed || epoch !== activationEpoch || !initDone) {
        throw new PrismPluginError("unavailable", "plugin deactivated");
      }
      if (tokenTimer === undefined) {
        const tEpoch = activationEpoch;
        tokenTimer = setTimeout(() => {
          tokenTimer = undefined;
          const o = orcaRef;
          if (o && !disposed && tEpoch === activationEpoch) void refreshTotalTokens(o);
        }, 1200);
        (tokenTimer as { unref?: () => void }).unref?.();
      }
      return buildSnapshot();
    })
  );

  disposables.push(
    orca.panels.handle("stage.setTheme", async (input: unknown) => {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidParams("stage.setTheme expects { theme }");
      const theme = (input as { theme?: unknown }).theme;
      if (!isThemeId(theme)) throw invalidParams("theme must be one of the four Obsidian Prism preset ids");
      return enqueue(async () => {
        if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
        const result = await applyThemeInternal(orca, theme, { persistSetting: true, reason: "panel" });
        if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
        if (!result.ok) throw new PrismPluginError("action_failed", result.message);
        return { ok: true, theme, strippedBackground: result.strippedBackground, stageOnly: !!result.stageOnly, snapshot: buildSnapshot() };
      });
    })
  );

  disposables.push(
    orca.panels.handle("stage.updateSettings", async (input: unknown) => {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidParams("stage.updateSettings expects { patch }");
      const patchRaw = (input as { patch?: unknown }).patch;
      const parsed = parseSettingsPatch(patchRaw);
      if (!parsed.ok) throw invalidParams(parsed.message);
      const patch = parsed.value;
      return enqueue(async () => {
        if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
        const failed: (keyof PluginSettings)[] = [];
        const followBefore = settings.followUpdates;
        const committed = { ...settings };
        for (const [key, value] of Object.entries(patch) as [keyof PluginSettings, string | boolean][]) {
          const ok = await writeSettingToHost(orca, key, value);
          if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
          if (ok) {
            Object.assign(committed, { [key]: value });
          } else {
            failed.push(key);
          }
        }
        if (failed.length > 0) {
          // Partial failure: read back the host's real settings so the cache/snapshot never keep
          // unconfirmed values, then report a clear business error.
          const rb = await readSettingsFromHost(orca, committed);
          if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
          settings = rb;
          if (followBefore !== settings.followUpdates) await syncUpdateCheck(orca,epoch);
          lastSettingsJson = JSON.stringify(settings);
          bumpRevision();
          await updateStatusBar(orca, getPreset(appliedTheme), epoch);
          if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
          schedulePush(true);
          throw new PrismPluginError("action_failed", `could not persist setting(s): ${failed.join(", ")}`);
        }
        settings = committed;
        if (followBefore !== settings.followUpdates) await syncUpdateCheck(orca,epoch);
        lastSettingsJson = JSON.stringify(settings);
        bumpRevision();
        await updateStatusBar(orca, getPreset(appliedTheme), epoch);
        if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
        schedulePush(true);
        return { ok: true, snapshot: buildSnapshot(), settings: { ...settings } };
      });
    })
  );

  disposables.push(
    orca.panels.handle("stage.setStorage", async (input: unknown) => {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw invalidParams("stage.setStorage expects { key, value }");
      const { key: rawKey, value } = input as { key?: unknown; value?: unknown };
      const key = validateStorageKey(rawKey);
      if (!key) throw invalidParams("key must match [A-Za-z0-9._-]{1,64}");
      if (value !== undefined && !isValidJsonValue(value)) throw invalidParams("value must be a bounded JSON value");
      let json: string;
      try { json = JSON.stringify(value ?? null); } catch { throw invalidParams("value is not JSON serializable"); }
      if (Buffer.byteLength(json, "utf8") > 64 * 1024) throw invalidParams("value exceeds 64 KiB (UTF-8)");
      return enqueue(async () => {
        if (disposed || epoch !== activationEpoch) throw new PrismPluginError("unavailable", "plugin deactivated");
        try {
          await orca.storage.set(key, (value ?? null) as Parameters<typeof orca.storage.set>[1]);
        } catch (error) {
          throw new PrismPluginError("action_failed", errMessage(error));
        }
        return { ok: true, key };
      });
    })
  );

  void initTask.catch((error) => {
    resolveInit();
    orca.log(`initialization failed: ${errMessage(error)}`);
  });
}

export function deactivate(): void {
  disposed = true;
  activationEpoch += 1;
  workspaceEpoch += 1; // in-flight agents.list / agent.listSessions responses are discarded
  initDone = false;
  if (resolveInitBarrier) {
    try { resolveInitBarrier(); } catch { /* ignore */ }
    resolveInitBarrier = null;
  }
  clearDoneTimer();
  clearEventPruneTimer();
  if (pushTimer !== undefined) { clearTimeout(pushTimer); pushTimer = undefined; }
  if (agentsRefreshTimer !== undefined) { clearTimeout(agentsRefreshTimer); agentsRefreshTimer = undefined; }
  if (tokenTimer !== undefined) { clearTimeout(tokenTimer); tokenTimer = undefined; }
  if (tokenDebounce !== undefined) { clearTimeout(tokenDebounce); tokenDebounce = undefined; }
  tokenInFlight = false;
  tokenPendingRefresh = false;
  tokenRequestSeq = 0;
  tokenAppliedSeq = 0;
  agentsRequestSeq = 0;
  agentsRequestApplied = 0;
  while (disposables.length > 0) {
    try { disposables.pop()?.dispose(); } catch { /* keep cleaning */ }
  }
  records.clear();
  orcaRef = null;
  lastPushedSignature = "";
  totalTokens = null;
  aggregate = "idle";
  donePulseUntil = 0;
  pulseId = 0;
  workspace = null;
  workspaceTerminals = null;
  workspaceKey = "";
  queue = Promise.resolve();
}
