// Obsidian Prism for Orca — pure Node self-checks (no npm dependencies, no browser).
// Run: node test/run-tests.mjs
import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    failures.push({ name, error });
    console.error(`FAIL  ${name}\n      ${error && error.stack ? error.stack.split("\n").slice(0, 4).join("\n      ") : error}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 1500, label = "condition") {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(`timed out waiting for ${label}`);
}
const importFresh = (rel) => import(`${pathToFileURL(path.join(ROOT, rel)).href}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ── 1. Worker pure logic ─────────────────────────────────────────────────────
const worker = await import(pathToFileURL(path.join(ROOT, "src/worker.ts")).href);
const {
  THEME_IDS, DEFAULT_SETTINGS, DONE_PULSE_MS, CONTEXT_MAX,
  mapAgentKind, nextThemeId, nextMotion, parseMascotSpec, normalizeSettings, parseSettingsPatch,
  computeAggregateState, pickActiveCamp, pickTotalTokens, resolveAgentEventState,
  validateStorageKey, isValidJsonValue,
} = worker;

console.log("worker pure logic");
await test("agent kind mapping c/k/d/w/others", () => {
  assert.equal(mapAgentKind("claude"), "c");
  assert.equal(mapAgentKind("Claude Code"), "c");
  assert.equal(mapAgentKind("gemini"), "k");
  assert.equal(mapAgentKind("antigravity"), "k");
  assert.equal(mapAgentKind("codex"), "d");
  assert.equal(mapAgentKind("gpt"), "d");
  assert.equal(mapAgentKind("dsh"), "w");
  assert.equal(mapAgentKind("deepseek"), "w");
  assert.equal(mapAgentKind("mystery-agent"), null);
  assert.equal(mapAgentKind(null), null);
  assert.equal(mapAgentKind(""), null);
});

await test("five-state priority error > waiting > working > done > idle", () => {
  assert.equal(computeAggregateState([]), "idle");
  assert.equal(computeAggregateState([{ state: "done" }]), "done");
  assert.equal(computeAggregateState([{ state: "done" }], { doneExpired: true }), "idle");
  assert.equal(computeAggregateState([{ state: "done" }, { state: "working" }]), "working");
  assert.equal(computeAggregateState([{ state: "working" }, { state: "blocked" }]), "waiting");
  assert.equal(computeAggregateState([{ state: "blocked" }, { state: "waiting" }]), "waiting");
  assert.equal(computeAggregateState([{ state: "waiting" }, { state: "error" }]), "error");
  assert.equal(computeAggregateState([{ state: "error" }, { state: "working" }, { state: "done" }]), "error");
  assert.equal(computeAggregateState([{ state: "done" }, { state: "done" }], { doneExpired: true }), "idle");
  assert.equal(computeAggregateState([{ state: "done" }, { state: "working" }], { doneExpired: true }), "working");
});

await test("agent event state resolves mainAgent failure to error", () => {
  assert.equal(resolveAgentEventState("working", undefined, "working"), "working");
  assert.equal(resolveAgentEventState("done", "failure", "done"), "error");
  assert.equal(resolveAgentEventState("done", "success", "done"), "done");
  assert.equal(resolveAgentEventState("error", undefined, "error"), "error");
  assert.equal(resolveAgentEventState("blocked", undefined, "blocked"), "blocked");
  assert.equal(resolveAgentEventState("bogus", undefined, "bogus"), null);
});

await test("active camp follows highest priority agent", () => {
  assert.equal(pickActiveCamp([]), null);
  assert.equal(pickActiveCamp([{ state: "done", camp: "c" }, { state: "working", camp: "k" }]), "k");
  assert.equal(pickActiveCamp([{ state: "working", camp: "c" }, { state: "waiting", camp: "w" }]), "w");
  assert.equal(pickActiveCamp([{ state: "error", camp: "d" }, { state: "waiting", camp: "c" }]), "d");
  assert.equal(pickActiveCamp([{ state: "working", camp: null }, { state: "working", camp: "c" }]), "c");
});

await test("theme cycle covers both presets and wraps", () => {
  assert.equal(nextThemeId("obsidian-horizon"), "horizon-light");


  assert.equal(nextThemeId("horizon-light"), "obsidian-horizon");
  assert.equal(nextThemeId("unknown"), "obsidian-horizon");
  assert.deepEqual([...THEME_IDS], ["obsidian-horizon", "horizon-light"]);
});

await test("motion cycle auto → off → on → auto", () => {
  assert.equal(nextMotion("auto"), "off");
  assert.equal(nextMotion("off"), "on");
  assert.equal(nextMotion("on"), "auto");
  assert.equal(nextMotion("weird"), "auto");
});

await test("mascot spec parsing is canonical and strict", () => {
  assert.equal(parseMascotSpec("w,k,d"), "k,d,w");
  assert.equal(parseMascotSpec(" k , k , c "), "c,k");
  assert.equal(parseMascotSpec("x"), null);
  assert.equal(parseMascotSpec(""), null);
  assert.equal(parseMascotSpec("k,d,w,"), null);
  assert.equal(parseMascotSpec(42), null);
});

await test("settings normalization fills defaults and rejects bad values", () => {
  assert.deepEqual(normalizeSettings({}), DEFAULT_SETTINGS);
  const s = normalizeSettings({ activeTheme: "horizon-light", ambientIntensity: "100", performanceMode: "quality", motion: "off", activeMascots: "w,c", orcaWhale: false });
  assert.equal(s.activeTheme, "horizon-light");
  assert.equal(s.ambientIntensity, "100");
  assert.equal(s.performanceMode, "quality");
  assert.equal(s.motion, "off");
  assert.equal(s.activeMascots, "c,w");
  assert.equal(s.orcaWhale, false);
  assert.equal(s.rainbowCoat, false);
  assert.deepEqual(normalizeSettings({ activeTheme: "bad", ambientIntensity: "55", motion: "x", activeMascots: "" }), DEFAULT_SETTINGS);
});

await test("settings patch validation accepts known keys and rejects invalid", () => {
  const good = parseSettingsPatch({ ambientIntensity: "35", motion: "on", activeMascots: "d,c", rainbowCoat: true });
  assert.equal(good.ok, true);
  assert.deepEqual(good.value, { ambientIntensity: "35", motion: "on", activeMascots: "c,d", rainbowCoat: true });
  assert.equal(parseSettingsPatch({ ambientIntensity: "55" }).ok, false);
  assert.equal(parseSettingsPatch({ motion: "off", extra: 1 }).ok, false);
  assert.equal(parseSettingsPatch({ orcaWhale: "yes" }).ok, false);
  assert.equal(parseSettingsPatch({ activeMascots: "q" }).ok, false);
  assert.equal(parseSettingsPatch({ activeTheme: "horizon-light" }).ok, false, "activeTheme is read-only for updateSettings");
  assert.equal(parseSettingsPatch("nope").ok, false);
  assert.deepEqual(parseSettingsPatch({}), { ok: true, value: {} });
});

await test("token selection prefers running sessions and falls back to latest", () => {
  assert.equal(pickTotalTokens(null, "ws"), null);
  assert.equal(pickTotalTokens([], "ws"), null);
  assert.equal(pickTotalTokens([{workspaceId:" ", totalTokens:1}], " "), null);
  assert.equal(pickTotalTokens(Array(2).fill({workspaceId:"ws", totalTokens:Number.MAX_VALUE, running:true}), "ws"), null);
  assert.equal(pickTotalTokens([{ workspaceId: "other", totalTokens: 999, running: true }], "ws"), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: 1200, running: true }, { workspaceId: "ws", totalTokens: 800, running: true }], "ws"), 2000);
  assert.equal(pickTotalTokens([
    { workspaceId: "ws", totalTokens: 100, running: false, updatedAt: 10 },
    { workspaceId: "ws", totalTokens: 300, running: false, updatedAt: 20 },
  ], "ws"), 300);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: 0, running: false, updatedAt: 5 }], "ws"), 0);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: -5, running: true }], "ws"), null);
});

await test("storage key/value guards", () => {
  assert.equal(validateStorageKey("stage.prefs"), "stage.prefs");
  assert.equal(validateStorageKey(""), null);
  assert.equal(validateStorageKey("bad key"), null);
  assert.equal(validateStorageKey("../x"), null);
  assert.equal(validateStorageKey("a".repeat(65)), null);
  assert.equal(isValidJsonValue({ a: [1, "x", true, null] }), true);
  assert.equal(isValidJsonValue(Number.NaN), false);
  assert.equal(isValidJsonValue(() => 1), false);
  assert.equal(isValidJsonValue({ __proto__x: 1 }), false, "dunder keys rejected");
  assert.equal(isValidJsonValue({ __evil: 1 }), false);
  assert.equal(isValidJsonValue({ menuUsed: true }), true);
  assert.equal(isValidJsonValue("x".repeat(20000)), false);
});

// ── 2. Worker runtime with a mock Orca worker API ────────────────────────────
function createMockOrca(opts = {}) {
  let rev = 0;
  const settingsStore = { ...(opts.initialSettings || {}) };
  const storageStore = new Map();
  const posts = [];
  const handlers = new Map();
  const events = new Map();
  const commands = new Map();
  const statusBar = [];
  const appearanceLog = [];
  const logs = [];
  const agentsCalls = [];
  const sessionCalls = [];
  let settingsListeners = [];
  let agents = [];
  let sessions = [];
  let panelHandlesDisposed = 0;
  let deferredAgents = false;
  let deferredSessions = false;
  const pendingAgents = [];
  const pendingSessions = [];
  let workspaceContext = opts.workspaceContext !== undefined
    ? opts.workspaceContext
    : { workspaceId: "ws-1", branch: "main", displayName: "Demo Workspace" };
  let deferredSettingsGet = !!opts.deferInitialSettingsGet;
  const pendingSettingsGets = [];
  let deferredApply = !!opts.deferApply;
  const pendingApplies = [];
  let conflictRemaining = opts.conflictRemaining || 0;
  let genericReject = opts.genericReject || null;
  let readFail = opts.appearanceReadFail || null;
  const failSettingKeys = new Set(opts.failSettingKeys || []);
  let settingsGetCalls = 0;

  const makeSettingError = (key) => {
    const e = new Error(`settings.set(${key}) rejected by host`);
    e.code = "action_failed";
    return e;
  };
  const host = {
    has(method) {
      return ["workspace.readContext", "agents.list", "agent.listSessions", "appearance.read", "appearance.apply", "settings.get", "settings.set", "statusBar.update"].includes(method);
    },
    async call(method, params) {
      switch (method) {
        case "workspace.readContext":
          return workspaceContext ? { ...workspaceContext } : null;
        case "agents.list":
          agentsCalls.push(params);
          if (deferredAgents) return new Promise((resolve, reject) => pendingAgents.push({ params, resolve, reject }));
          return { agents };
        case "agent.listSessions":
          sessionCalls.push(params);
          if (deferredSessions) return new Promise((resolve, reject) => pendingSessions.push({ params, resolve, reject }));
          return { sessions, truncated: false };
        case "appearance.read":
          if (readFail) {
            const e = new Error(readFail);
            e.code = "unavailable";
            throw e;
          }
          return { revision: `r${rev}` };
        case "appearance.apply": {
          const parsed = JSON.parse(params.app);
          appearanceLog.push({ ...params, parsed });
          if (deferredApply) {
            return new Promise((resolve, reject) => pendingApplies.push({ params, parsed, resolve, reject }));
          }
          if (opts.fieldError && parsed.background) throw opts.fieldError;
          if (opts.rejectBackground && parsed.background) {
            const err = new Error("background is not accepted");
            err.code = "invalid_params";
            throw err;
          }
          if (genericReject) {
            const err = new Error(genericReject);
            err.code = opts.genericRejectCode || "action_failed";
            throw err;
          }
          if ((opts.failFirstConflict && appearanceLog.length === 1) || conflictRemaining > 0) {
            if (conflictRemaining > 0) conflictRemaining -= 1;
            const err = new Error("revision conflict");
            err.code = "conflict";
            throw err;
          }
          rev += 1;
          return { revision: `r${rev}`, themeId: "mock", mode: parsed.base, delivery: "published" };
        }
        case "settings.get":
          return { settings: { ...settingsStore } };
        case "settings.set":
          if (failSettingKeys.has(params.key)) throw makeSettingError(params.key);
          settingsStore[params.key] = params.value;
          settingsListeners.forEach((fn) => fn({ key: params.key }));
          return { ok: true };
        case "statusBar.update":
          statusBar.push(params);
          return { ok: true };
        default: {
          const err = new Error(`unknown method ${method}`);
          err.code = "unknown_method";
          throw err;
        }
      }
    },
  };
  const orca = {
    api: { major: 1, minor: 10 },
    host,
    commands: {
      register(id, fn) { commands.set(id, fn); return { dispose() { commands.delete(id); } }; },
    },
    events: {
      on(name, fn) { events.set(name, fn); return { dispose() { events.delete(name); } }; },
    },
    hooks: { on() { return { dispose() {} }; } },
    panels: {
      handle(name, fn) { handlers.set(name, fn); return { dispose() { handlers.delete(name); panelHandlesDisposed += 1; } }; },
      post(name, payload) { posts.push({ name, payload: JSON.parse(JSON.stringify(payload)) }); },
    },
    storage: {
      async get(k) { return storageStore.has(k) ? storageStore.get(k) : null; },
      async set(k, v) { storageStore.set(k, v); },
      async delete(k) { storageStore.delete(k); },
      async keys() { return [...storageStore.keys()]; },
      onDidChange() { return { dispose() {} }; },
    },
    settings: {
      async get() {
        settingsGetCalls += 1;
        if (deferredSettingsGet) {
          deferredSettingsGet = false;
          return new Promise((resolve) => pendingSettingsGets.push({ resolve }));
        }
        return { ...settingsStore };
      },
      async set(k, v) {
        if (failSettingKeys.has(k)) throw makeSettingError(k);
        settingsStore[k] = v;
        // Real Orca emits onDidChange echoes to the worker after every write.
        settingsListeners.forEach((fn) => fn({ key: k }));
      },
      onDidChange(fn) {
        settingsListeners.push(fn);
        return { dispose() { settingsListeners = settingsListeners.filter((f) => f !== fn); } };
      },
    },
    secrets: {},
    grantedCapabilities: ["appearance:write", "settings:own", "storage:own", "workspace:read", "agent:read"],
    log(message) { logs.push(message); },
  };
  return {
    orca, appearanceLog, posts, handlers, events, commands, statusBar, settingsStore, storageStore, logs,
    pendingAgents, pendingSessions, pendingSettingsGets, pendingApplies, agentsCalls, sessionCalls,
    setAgents(list) { agents = list; },
    setSessions(list) { sessions = list; },
    setAgentsDeferred(on) { deferredAgents = !!on; },
    setSessionsDeferred(on) { deferredSessions = !!on; },
    setApplyDeferred(on) { deferredApply = !!on; },
    resolveApply(index = 0) {
      const call = pendingApplies.splice(index, 1)[0];
      if (!call) throw new Error("no pending appearance.apply");
      rev += 1;
      call.resolve({ revision: `r${rev}`, themeId: "mock", mode: call.parsed.base, delivery: "published" });
    },
    rejectApply(index = 0, message = "apply rejected", code = "action_failed") {
      const call = pendingApplies.splice(index, 1)[0];
      if (!call) throw new Error("no pending appearance.apply");
      const e = new Error(message);
      e.code = code;
      call.reject(e);
    },
    resolveSettingsGet(raw, index = 0) {
      const call = pendingSettingsGets.splice(index, 1)[0];
      if (!call) throw new Error("no pending settings.get");
      if (raw && typeof raw === "object") Object.assign(settingsStore, raw);
      call.resolve({ ...(raw || {}) });
    },
    setConflictRemaining(n) { conflictRemaining = n; },
    setGenericReject(msg) { genericReject = msg; },
    setAppearanceReadFail(msg) { readFail = msg; },
    failSetting(key, on = true) { if (on) failSettingKeys.add(key); else failSettingKeys.delete(key); },
    setWorkspaceContext(ctx) { workspaceContext = ctx; },
    getSettingsGetCalls: () => settingsGetCalls,
    getSettingsListeners: () => settingsListeners.length,
    getPanelHandlesDisposed: () => panelHandlesDisposed,
    emitAgentStatus(payload) { events.get("agent.status.changed")?.(payload); },
    emitWorkspace(payload) { events.get("workspace.changed")?.(payload); },
    emitSettingsChange(key) { settingsListeners.forEach((fn) => fn({ key })); },
    panelCtx: { panel: { id: "panel-1", surface: "panel", contributionId: "prism-stage" }, signal: new AbortController().signal },
  };
}

const latestSnap = (mock) => [...mock.posts].reverse().find((p) => p.name === "stage.state")?.payload;

console.log("worker runtime (mock host)");
await test("activate primes snapshot, status bar, workspace and tokens", async () => {
  const mock = createMockOrca();
  mock.setSessions([{ workspaceId: "ws-1", totalTokens: 131072, running: true, updatedAt: Date.now() }]);
  mock.orca && worker.default(mock.orca);
  await sleep(80);
  const snap = latestSnap(mock);
  assert.ok(snap, "stage.state posted");
  assert.equal(snap.state, "idle");
  assert.equal(snap.theme, "obsidian-horizon");
  assert.equal(snap.settings.activeMascots, "k,d,w");
  assert.equal(snap.workspace.workspaceId, "ws-1");
  assert.equal(snap.workspace.branch, "main");
  assert.equal(snap.totalTokens, 131072);
  assert.equal(snap.contextMax, CONTEXT_MAX);
  assert.equal(snap.contextMax, 512000);
  assert.ok(mock.statusBar.some((s) => s.id === "prism-theme-switcher" && s.text === "OP · Horizon"));
  assert.ok(mock.commands.has("cycle-theme") && mock.commands.has("toggle-motion"));
  assert.ok(mock.handlers.has("stage.getSnapshot") && mock.handlers.has("stage.setTheme") && mock.handlers.has("stage.updateSettings") && mock.handlers.has("stage.setStorage"));
  worker.deactivate();
  assert.equal(mock.events.size, 0);
  assert.equal(mock.commands.size, 0);
  assert.equal(mock.handlers.size, 0);
  assert.equal(mock.getPanelHandlesDisposed(), 4);
});

await test("cycle-theme command applies theme, persists setting, updates status bar and snapshot", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(70);
  const result = await mock.commands.get("cycle-theme")();
  assert.equal(result, "Switched to Horizon Light");
  assert.equal(mock.settingsStore.activeTheme, "horizon-light");
  assert.equal(mock.appearanceLog.length, 1);
  assert.equal(mock.appearanceLog[0].parsed.tokens["--background"], "rgb(238 243 249 / 0.42)");
  assert.equal(mock.appearanceLog[0].parsed.base, "light");
  assert.equal(JSON.parse(mock.appearanceLog[0].terminal).mode, "light");
  assert.equal(mock.statusBar.at(-1).text, "OP · Light");
  assert.equal(latestSnap(mock).theme, "horizon-light");
  // four cycles return to the starting theme
  await mock.commands.get("cycle-theme")();
  await mock.commands.get("cycle-theme")();
  const last = await mock.commands.get("cycle-theme")();
  assert.equal(last, "Switched to Obsidian Horizon");
  assert.equal(mock.appearanceLog.length, 4);
  worker.deactivate();
});

await test("toggle-motion cycles auto → off → on and persists", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(70);
  const cmd = mock.commands.get("toggle-motion");
  assert.match(await cmd(), /off/);
  assert.equal(mock.settingsStore.motion, "off");
  assert.match(await cmd(), /on/);
  assert.equal(mock.settingsStore.motion, "on");
  assert.match(await cmd(), /auto/);
  assert.equal(mock.settingsStore.motion, "auto");
  worker.deactivate();
});

await test("appearance retry on conflict and background-field strip retry", async () => {
  const m1 = createMockOrca({ failFirstConflict: true });
  worker.default(m1.orca);
  await sleep(70);
  const r1 = await m1.handlers.get("stage.setTheme")({ theme: "horizon-light" }, m1.panelCtx);
  assert.equal(r1.ok, true);
  assert.equal(m1.appearanceLog.length, 2, "one conflict retry");
  assert.equal(r1.snapshot.theme, "horizon-light");
  assert.equal(r1.snapshot.settings.activeTheme, "horizon-light");
  worker.deactivate();

  const m2 = createMockOrca({ rejectBackground: true });
  worker.default(m2.orca);
  await sleep(70);
  const r2 = await m2.handlers.get("stage.setTheme")({ theme: "horizon-light" }, m2.panelCtx);
  assert.equal(r2.ok, true);
  assert.equal(r2.strippedBackground, true);
  assert.equal(m2.appearanceLog.length, 2, "first rejected, second stripped");
  assert.ok("background" in m2.appearanceLog[0].parsed);
  assert.equal("background" in m2.appearanceLog[1].parsed, false);
  assert.equal(m2.appearanceLog[1].parsed.base, "light");
  assert.equal(m2.settingsStore.activeTheme, "horizon-light");
  worker.deactivate();
});

await test("panel handlers validate input and update settings/storage", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(70);
  const setTheme = mock.handlers.get("stage.setTheme");
  const update = mock.handlers.get("stage.updateSettings");
  const setStorage = mock.handlers.get("stage.setStorage");
  const getSnap = mock.handlers.get("stage.getSnapshot");

  await assert.rejects(() => setTheme({ theme: "nope" }, mock.panelCtx), (e) => e.code === "invalid_params");
  await assert.rejects(() => setTheme("obsidian-horizon", mock.panelCtx), (e) => e.code === "invalid_params");
  await assert.rejects(() => update({ patch: { ambientIntensity: "42" } }, mock.panelCtx), (e) => e.code === "invalid_params");
  await assert.rejects(() => update({ patch: { bogus: true } }, mock.panelCtx), (e) => e.code === "invalid_params");
  const upRes = await update({ patch: { ambientIntensity: "35", activeMascots: "w,k", edgeGlow: false, orcaWhale: false } }, mock.panelCtx);
  assert.equal(upRes.ok, true);
  assert.equal(upRes.settings.ambientIntensity, "35");
  assert.equal(upRes.settings.activeMascots, "k,w");
  assert.equal(upRes.settings.edgeGlow, false);
  assert.equal(upRes.settings.orcaWhale, false);
  assert.equal(upRes.snapshot.settings.ambientIntensity, "35");
  assert.equal(mock.settingsStore.edgeGlow, false);

  const storeRes = await setStorage({ key: "stage.prefs", value: { menuUsed: true } }, mock.panelCtx);
  assert.deepEqual(storeRes, { ok: true, key: "stage.prefs" });
  assert.deepEqual(mock.storageStore.get("stage.prefs"), { menuUsed: true });
  await assert.rejects(() => setStorage({ key: "bad key", value: 1 }, mock.panelCtx), (e) => e.code === "invalid_params");
  await assert.rejects(() => setStorage({ key: "ok", value: { __bad: 1 } }, mock.panelCtx), (e) => e.code === "invalid_params");
  await assert.rejects(() => setStorage({ key: "ok", value: "x".repeat(70000) }, mock.panelCtx), (e) => e.code === "invalid_params");

  const snap = await getSnap(undefined, mock.panelCtx);
  assert.equal(snap.state, "idle");
  assert.equal(snap.settings.activeMascots, "k,w");
  assert.equal(snap.revision > 0, true);
  worker.deactivate();
});

await test("five-state aggregation, done pulse expiry and stale-timer safety", async () => {
  const mock = createMockOrca();
  mock.setAgents([
    { terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: Date.now(), sessionId: "s1" },
    { terminalId: "t2", title: "Gemini", agent: "gemini", state: "waiting", stateStartedAt: Date.now(), sessionId: "s2" },
  ]);
  worker.default(mock.orca);
  await sleep(80);
  let snap = latestSnap(mock);
  assert.equal(snap.state, "waiting", "agents.list initial waiting state");
  assert.equal(snap.activeCamp, "k");

  // Pane 1 starts working → waiting still wins because pane 2 is waiting
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await sleep(40);
  snap = latestSnap(mock);
  assert.equal(snap.state, "waiting");

  // Pane 2 starts working → working
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "working", receivedAt: Date.now() });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "working");

  // Other workspace events are ignored
  mock.emitAgentStatus({ workspaceId: "ws-OTHER", paneKey: "p9", terminalId: "t9", state: "waiting", receivedAt: Date.now() });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "working");

  // Error outcome wins over everything
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "failure", stateStartedAt: Date.now() } });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "error");
  assert.equal(latestSnap(mock).donePulseUntil, 0);

  // Pane 1 recovers to working → error clears
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "working");

  // Both done → done pulse with donePulseUntil in the future
  const t0 = Date.now();
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: t0, mainAgent: { state: "done", outcome: "success", stateStartedAt: t0 } });
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "done", receivedAt: t0, mainAgent: { state: "done", outcome: "success", stateStartedAt: t0 } });
  await sleep(50);
  snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  assert.ok(snap.donePulseUntil >= t0 + DONE_PULSE_MS - 200 && snap.donePulseUntil <= t0 + DONE_PULSE_MS + 600);

  // A new working event before the pulse timer expires must not be overwritten by the stale timer
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "working");
  assert.equal(latestSnap(mock).donePulseUntil, 0);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "working", receivedAt: Date.now() });
  await sleep(40);
  assert.equal(latestSnap(mock).state, "working");

  // Now let both finish; wait past the pulse and verify it falls back to idle
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "success", stateStartedAt: Date.now() } });
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "success", stateStartedAt: Date.now() } });
  await sleep(60);
  assert.equal(latestSnap(mock).state, "done");
  await sleep(DONE_PULSE_MS + 250);
  snap = latestSnap(mock);
  assert.equal(snap.state, "idle", "done pulse must decay to idle");
  assert.equal(snap.donePulseUntil, 0);
  worker.deactivate();
});

await test("workspace.changed resets records and pushes new workspace snapshot", async () => {
  const mock = createMockOrca();
  mock.setAgents([{ terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: Date.now() }]);
  worker.default(mock.orca);
  await sleep(80);
  assert.equal(latestSnap(mock).state, "working");
  mock.setAgents([]);
  mock.emitWorkspace({ context: { workspaceId: "ws-2", branch: "feature/prism", displayName: "Second" } });
  await sleep(120);
  const snap = latestSnap(mock);
  assert.equal(snap.workspace.workspaceId, "ws-2");
  assert.equal(snap.workspace.branch, "feature/prism");
  assert.equal(snap.state, "idle");
  assert.equal(snap.totalTokens, null);
  worker.deactivate();
});

await test("external settings activeTheme change applies theme without writing back", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(70);
  const before = mock.appearanceLog.length;
  mock.settingsStore.activeTheme = "horizon-light";
  mock.emitSettingsChange("activeTheme");
  await sleep(80);
  assert.equal(mock.appearanceLog.length, before + 1);
  assert.equal(mock.appearanceLog.at(-1).parsed.base, "light");
  assert.equal(mock.settingsStore.activeTheme, "horizon-light");
  assert.equal(latestSnap(mock).theme, "horizon-light");
  // non-theme setting changes just sync into the snapshot
  mock.settingsStore.rainbowCoat = true;
  mock.emitSettingsChange("rainbowCoat");
  await sleep(60);
  assert.equal(latestSnap(mock).settings.rainbowCoat, true);
  worker.deactivate();
});

await test("sequential concurrent theme requests never interleave appearance applies", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(70);
  const handler = mock.handlers.get("stage.setTheme");
  const results = await Promise.all([
    handler({ theme: "horizon-light" }, mock.panelCtx),
    handler({ theme: "obsidian-horizon" }, mock.panelCtx),
    handler({ theme: "horizon-light" }, mock.panelCtx),
  ]);
  assert.equal(results.every((r) => r.ok), true);
  assert.equal(mock.appearanceLog.length, 3);
  assert.equal(mock.settingsStore.activeTheme, "horizon-light");
  assert.equal(latestSnap(mock).theme, "horizon-light");
  // each apply's expectedRevision follows the previous read → strictly increasing revisions
  assert.deepEqual(mock.appearanceLog.map((a) => a.expectedRevision), ["r0", "r1", "r2"]);
  worker.deactivate();
});

await test("agents.list response from a previous workspace epoch is discarded", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(90);
  mock.setAgentsDeferred(true);
  // Event schedules an agents.list refresh after ~160ms for ws-1.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await waitFor(() => mock.pendingAgents.length >= 1, 1500, "agents.list call A");
  const callA = mock.pendingAgents[0];
  assert.equal(callA.params.workspaceId, "ws-1");
  // Switch workspace while call A is still pending → epoch bumps and an immediate refresh B starts.
  mock.emitWorkspace({ context: { workspaceId: "ws-2", branch: "feature/race", displayName: "Second" } });
  await waitFor(() => mock.pendingAgents.length >= 2, 800, "agents.list call B");
  const callB = mock.pendingAgents[1];
  assert.equal(callB.params.workspaceId, "ws-2");
  // B resolves first with the new workspace's agents.
  callB.resolve({ agents: [{ terminalId: "t2", title: "GPT", agent: "gpt", state: "working", stateStartedAt: 1500 }] });
  await sleep(80);
  let snap = latestSnap(mock);
  assert.equal(snap.workspace.workspaceId, "ws-2");
  assert.equal(snap.agents.length, 1);
  assert.equal(snap.agents[0].agent, "gpt");
  assert.equal(snap.activeCamp, "d");
  assert.equal(snap.state, "working");
  // Stale A (old workspace) resolves afterwards and must be ignored.
  callA.resolve({ agents: [{ terminalId: "t1", title: "Claude", agent: "claude", state: "waiting", stateStartedAt: 1200 }] });
  await sleep(100);
  snap = latestSnap(mock);
  assert.equal(snap.workspace.workspaceId, "ws-2");
  assert.equal(snap.agents.length, 1);
  assert.equal(snap.agents[0].agent, "gpt");
  assert.equal(snap.state, "working");
  assert.equal(snap.activeCamp, "d");
  worker.deactivate();
});

await test("agents.list responses within one workspace cannot apply out of order", async () => {
  const mock = createMockOrca();
  mock.setAgents([{ terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: 10 }]);
  worker.default(mock.orca);
  await sleep(90);
  mock.setAgentsDeferred(true);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "q1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await waitFor(() => mock.pendingAgents.length >= 1, 1500, "agents.list call C");
  // A second event while C is in flight reschedules a newer refresh D.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "q2", terminalId: "t2", state: "working", receivedAt: Date.now() });
  await waitFor(() => mock.pendingAgents.length >= 2, 1200, "agents.list call D");
  const callC = mock.pendingAgents[0], callD = mock.pendingAgents[1];
  // D (newer request) resolves first with the fresh list.
  callD.resolve({ agents: [
    { terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: 20 },
    { terminalId: "t2", title: "Gemini", agent: "gemini", state: "working", stateStartedAt: 21 },
  ] });
  await sleep(80);
  let snap = latestSnap(mock);
  assert.equal(snap.agents.length, 2);
  assert.equal(snap.state, "working");
  // C (older request) resolves last with a stale list → discarded.
  callC.resolve({ agents: [{ terminalId: "t1", title: "Claude", agent: "claude", state: "done", stateStartedAt: 10 }] });
  await sleep(90);
  snap = latestSnap(mock);
  assert.equal(snap.agents.length, 2);
  assert.equal(snap.agents.some((a) => a.state === "done"), false);
  assert.equal(snap.state, "working");
  assert.equal(snap.donePulseUntil, 0);
  worker.deactivate();
});

await test("token refresh discards stale workspace responses and reruns pending requests", async () => {
  const mock = createMockOrca();
  mock.setSessions([{ workspaceId: "ws-1", totalTokens: 1000, running: true, updatedAt: 10 }]);
  worker.default(mock.orca);
  await sleep(100);
  assert.equal(latestSnap(mock).totalTokens, 1000);
  mock.setSessionsDeferred(true);
  // Event schedules a token refresh after ~400ms.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "t1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await waitFor(() => mock.pendingSessions.length >= 1, 1600, "token call A");
  const callA = mock.pendingSessions[0];
  assert.equal(callA.params.workspaceId, "ws-1");
  // Workspace changes while A is in flight: totalTokens resets to null and a refresh is requested.
  mock.emitWorkspace({ context: { workspaceId: "ws-2", branch: "main", displayName: "Second" } });
  await sleep(170);
  let snap = latestSnap(mock);
  assert.equal(snap.workspace.workspaceId, "ws-2");
  assert.equal(snap.totalTokens, null);
  assert.equal(mock.pendingSessions.length, 1, "in-flight guard defers the refresh instead of dropping it");
  // A resolves with the old workspace's tokens → discarded, then a follow-up for ws-2 must start.
  callA.resolve({ sessions: [{ workspaceId: "ws-1", totalTokens: 9999, running: true, updatedAt: 20 }], truncated: false });
  await waitFor(() => mock.pendingSessions.length >= 2, 1000, "token call B");
  snap = latestSnap(mock);
  assert.equal(snap.totalTokens, null, "stale workspace tokens are never applied");
  const callB = mock.pendingSessions[1];
  assert.deepEqual(callB.params, { workspaceId: "ws-2", limit: 24 });
  callB.resolve({ sessions: [{ workspaceId: "ws-2", totalTokens: 4321, running: true, updatedAt: 30 }], truncated: false });
  await sleep(80);
  snap = latestSnap(mock);
  assert.equal(snap.totalTokens, 4321);
  assert.equal(snap.workspace.workspaceId, "ws-2");
  // Deactivate while another request is in flight: late results must be ignored and no push happens.
  mock.emitAgentStatus({ workspaceId: "ws-2", paneKey: "t2", terminalId: "t2", state: "working", receivedAt: Date.now() });
  await waitFor(() => mock.pendingSessions.length >= 3, 1600, "token call C");
  const postsBefore = mock.posts.length;
  worker.deactivate();
  mock.pendingSessions[2].resolve({ sessions: [{ workspaceId: "ws-2", totalTokens: 7777, running: true, updatedAt: 40 }], truncated: false });
  await sleep(90);
  assert.equal(mock.posts.length, postsBefore, "no snapshot push after deactivate");
});

await test("done pulse fires once per completion (consumed done never re-pulses; new completions do)", async () => {
  const mock = createMockOrca();
  const T0 = Date.now() - 5000;
  mock.setAgents([
    { terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: T0 },
    { terminalId: "t2", title: "Gemini", agent: "gemini", state: "working", stateStartedAt: T0 },
  ]);
  worker.default(mock.orca);
  await sleep(100);
  assert.equal(latestSnap(mock).state, "working");

  const T1 = Date.now();
  const doneRows = [
    { terminalId: "t1", title: "Claude", agent: "claude", state: "done", stateStartedAt: T1 },
    { terminalId: "t2", title: "Gemini", agent: "gemini", state: "done", stateStartedAt: T1 },
  ];
  mock.setAgents(doneRows);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: T1, mainAgent: { state: "done", outcome: "success", stateStartedAt: T1 } });
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "done", receivedAt: T1, mainAgent: { state: "done", outcome: "success", stateStartedAt: T1 } });
  await sleep(260); // let the scheduled agents.list refresh merge the same completions
  let snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  const pulseUntil = snap.donePulseUntil;
  assert.ok(pulseUntil > T1, "pulse armed");
  assert.equal(snap.agents.filter((a) => a.state === "done").length, 2);

  // Duplicate event for the same completion during the active pulse must not re-arm/extend it.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: T1 + 50, mainAgent: { state: "done", outcome: "success", stateStartedAt: T1 } });
  await sleep(60);
  assert.equal(latestSnap(mock).donePulseUntil, pulseUntil, "same completion keeps the original pulse window");

  // Pulse expires → idle.
  await sleep(DONE_PULSE_MS + 250);
  snap = latestSnap(mock);
  assert.equal(snap.state, "idle");
  assert.equal(snap.donePulseUntil, 0);

  // A duplicate done event with the same stateStartedAt after expiry must NOT re-pulse,
  // even after the scheduled agents.list refresh merges the same done rows.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "success", stateStartedAt: T1 } });
  await sleep(280);
  snap = latestSnap(mock);
  assert.equal(snap.state, "idle", "consumed done must not re-pulse on duplicate event / list refresh");
  assert.equal(snap.donePulseUntil, 0);

  // Unrelated event + list refresh (old done rows unchanged) must not re-pulse the old done records.
  const T2 = Date.now();
  mock.setAgents([
    ...doneRows,
    { terminalId: "t3", title: "GPT", agent: "gpt", state: "working", stateStartedAt: T2 },
  ]);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p3", terminalId: "t3", state: "working", receivedAt: T2 });
  await sleep(280);
  snap = latestSnap(mock);
  assert.equal(snap.state, "working");
  assert.equal(snap.donePulseUntil, 0, "old consumed done must not pulse while another agent works");
  assert.equal(snap.agents.filter((a) => a.state === "done").length, 2);

  // Old duplicate done event while p3 works keeps the aggregate at working with no pulse.
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "success", stateStartedAt: T1 } });
  await sleep(70);
  snap = latestSnap(mock);
  assert.equal(snap.state, "working");
  assert.equal(snap.donePulseUntil, 0);

  // A new completion (fresh stateStartedAt) pulses again.
  const T3 = Date.now();
  mock.setAgents([
    ...doneRows,
    { terminalId: "t3", title: "GPT", agent: "gpt", state: "done", stateStartedAt: T3 },
  ]);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p3", terminalId: "t3", state: "done", receivedAt: T3, mainAgent: { state: "done", outcome: "success", stateStartedAt: T3 } });
  await sleep(280);
  snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  assert.ok(snap.donePulseUntil >= T3 + DONE_PULSE_MS - 500 && snap.donePulseUntil <= T3 + DONE_PULSE_MS + 900, "new completion starts a fresh pulse");

  // Re-entering done (working → done) with the same timestamp also counts as a new completion.
  mock.setAgents([
    ...doneRows,
    { terminalId: "t3", title: "GPT", agent: "gpt", state: "working", stateStartedAt: T3 },
  ]);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p3", terminalId: "t3", state: "working", receivedAt: Date.now() });
  await sleep(50);
  assert.equal(latestSnap(mock).state, "working");
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p3", terminalId: "t3", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "success", stateStartedAt: T3 } });
  await sleep(70);
  snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  assert.ok(snap.donePulseUntil > 0, "re-entering done pulses again");
  worker.deactivate();
});

// ── 2b. Review-fix regressions (P1 #1–#6, #15, P2 #12–#16, P3 #21) ───────────
await test("interruption outcome maps to error (pure)", () => {
  assert.equal(resolveAgentEventState("done", "interruption", "done"), "error");
  assert.equal(resolveAgentEventState("done", "failure", "done"), "error");
  assert.equal(resolveAgentEventState("done", "success", "done"), "done");
});

await test("pickTotalTokens rejects null/string/boolean token values and null workspace", () => {
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: 100, running: true }], null), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: 100, running: true }], ""), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: null, running: true }], "ws"), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: "100", running: true }], "ws"), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: true, running: true }], "ws"), null);
  assert.equal(pickTotalTokens([{ workspaceId: "ws", totalTokens: 50, running: true }, { workspaceId: "ws", totalTokens: null, running: true }], "ws"), 50);
});

await test("appearance: conflicts retry with original payload; extra conflicts fail without stripping", async () => {
  // Two conflicts, third attempt succeeds — background must stay on all three attempts.
  const mock = createMockOrca({ conflictRemaining: 2 });
  worker.default(mock.orca);
  await sleep(80);
  const res = await mock.commands.get("cycle-theme")();
  assert.equal(res, "Switched to Horizon Light");
  assert.equal(mock.appearanceLog.length, 3);
  assert.equal(mock.appearanceLog.every((a) => "background" in a.parsed), true, "conflict retries keep original payload");
  assert.equal(mock.settingsStore.activeTheme, "horizon-light");
  worker.deactivate();

  // Exhausting conflict retries must fail (no background stripping / no success claim).
  const m2 = createMockOrca({ conflictRemaining: 10 });
  worker.default(m2.orca);
  await sleep(80);
  const r2 = await m2.commands.get("cycle-theme")();
  assert.match(r2, /Failed to switch theme/);
  assert.equal(m2.appearanceLog.length, 4); // 1 initial + MAX_CONFLICT_RETRIES(3)
  assert.equal(m2.appearanceLog.every((a) => "background" in a.parsed), true);
  assert.equal(m2.settingsStore.activeTheme, undefined);
  assert.equal(latestSnap(m2).theme, "obsidian-horizon");
  worker.deactivate();
});

await test("appearance: read failures and generic rejections never strip background; only background field errors do", async () => {
  const mRead = createMockOrca({ appearanceReadFail: "cannot read appearance revision" });
  worker.default(mRead.orca);
  await sleep(80);
  const rRead = await mRead.commands.get("cycle-theme")();
  assert.match(rRead, /Failed to switch theme/);
  assert.equal(mRead.appearanceLog.length, 0, "read failure never reaches apply");
  assert.equal(mRead.settingsStore.activeTheme, undefined);
  worker.deactivate();

  const mGen = createMockOrca({ genericReject: "host exploded", genericRejectCode: "action_failed" });
  worker.default(mGen.orca);
  await sleep(80);
  const rGen = await mGen.commands.get("cycle-theme")();
  assert.match(rGen, /Failed to switch theme/);
  assert.equal(mGen.appearanceLog.length, 1, "generic rejection is not retried as background strip");
  assert.equal("background" in mGen.appearanceLog[0].parsed, true);
  assert.equal(mGen.settingsStore.activeTheme, undefined);
  assert.equal(latestSnap(mGen).theme, "obsidian-horizon");
  worker.deactivate();
});

await test("native pet sheet has all nine animations with three visible actors per frame", async () => {
  const dir = path.join(ROOT, "pets/prism-trio");
  const pet = JSON.parse(fs.readFileSync(path.join(dir, "pet.json"), "utf8"));
  const png = fs.readFileSync(path.join(dir, pet.spritesheetPath));
  const { inflateSync } = await import("node:zlib");
  const { width, height } = pet.frame;
  assert.equal(png.readUInt32BE(16), width * 8);
  assert.equal(png.readUInt32BE(20), height * 9);
  assert.equal(png.toString("ascii", 37, 41), "IDAT");
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const stride = width * 8 * 4 + 1;
  assert.equal(raw.length, stride * height * 9);
  for (const name of ["idle","running-left","running-right","waving","jumping","failed","waiting","running","review"]) {
    const { row, frames, frameDurationsMs } = pet.animations[name];
    assert.equal(frames, frameDurationsMs.length);
    const variants = new Set();
    for (let f=0; f<frames; f++) {
      const visible = [0,0,0], lines = [];
      for (let y=0; y<height; y++) {
        const offset = (row*height+y)*stride+1+f*width*4;
        lines.push(raw.subarray(offset, offset+width*4));
        for (let x=0; x<width; x++) if (raw[offset+x*4+3]) visible[Math.floor(3*x/width)]++;
      }
      assert.ok(visible.every(count => count > 200), name);
      variants.add(createHash("sha256").update(Buffer.concat(lines)).digest("hex"));
    }
    assert.ok(variants.size > 1, name);
  }
});

await test("runtime background rejection preserves chat video and persists only the stage palette", async () => {
  const mock = createMockOrca({ genericReject: "runtime backgrounds are not supported", genericRejectCode: "invalid_params" });
  worker.default(mock.orca);
  try {
    const setTheme = mock.handlers.get("stage.setTheme");
    const result = await setTheme({ theme: "horizon-light" }, mock.panelCtx);
    assert.equal(result.stageOnly, true);
    assert.equal(result.strippedBackground, false);
    assert.equal(result.snapshot.settings.orcaWhale, false);
    assert.equal(mock.appearanceLog.length, 1);
    assert.equal(mock.settingsStore.activeTheme, "horizon-light");
    mock.failSetting("activeTheme");
    await assert.rejects(() => setTheme({ theme: "obsidian-horizon" }, mock.panelCtx), /persist/);
    assert.equal((await mock.handlers.get("stage.getSnapshot")()).appliedTheme, "horizon-light");
  } finally { worker.deactivate(); }
});

await test("appearance strips only app background validation failures, including plain host errors", async () => {
  for (const [message, strip, code = "invalid_params"] of [
    ["Unknown field: app.background.videoPath", true], ["background is not supported", true],
    ["Invalid terminal.background", false], ["Invalid --background", false],
    ["Invalid background service", false], ["Invalid background.other", false],
    ["Invalid background", false, "unavailable"], ["Invalid background color", false],
    ["Unrecognized key(s) in object: 'background'", true], ["app.background.opacity must be a number", true],
  ]) {
    const mock = createMockOrca({ fieldError: { code, message } });
    worker.default(mock.orca);
    try {
      await mock.commands.get("cycle-theme")();
      assert.equal(mock.appearanceLog.length, strip ? 2 : 1, message);
      assert.equal("background" in mock.appearanceLog.at(-1).parsed, !strip, message);
    } finally { worker.deactivate(); }
  }
});

await test("old initialization cannot unlock a new activation; hung workspace does not block commands or status", async () => {
  const old = createMockOrca({ deferInitialSettingsGet: true });
  worker.default(old.orca);
  await waitFor(() => old.pendingSettingsGets.length);
  worker.deactivate();
  const current = createMockOrca({ deferInitialSettingsGet: true });
  const call = current.orca.host.call;
  current.orca.host.call = (name, args) => name === "workspace.readContext" ? new Promise(() => {}) : call(name, args);
  worker.default(current.orca);
  try {
    await waitFor(() => current.pendingSettingsGets.length);
    let ready = false;
    const boot = current.handlers.get("stage.getSnapshot")().then(s => { ready = true; return s; });
    old.resolveSettingsGet({ activeTheme: "obsidian-horizon" });
    await sleep(30);
    assert.equal(ready, false);
    current.resolveSettingsGet({ activeTheme: "horizon-light" });
    await waitFor(() => ready && current.statusBar.length);
    assert.equal((await boot).theme, "horizon-light");
    await current.commands.get("cycle-theme")();
    assert.equal(current.settingsStore.activeTheme, "obsidian-horizon");
  } finally { worker.deactivate(); }
});

await test("a stalled settings read falls back and releases the activation queue", async () => {
  const mock = createMockOrca({ deferInitialSettingsGet: true });
  worker.default(mock.orca);
  try {
    await waitFor(() => latestSnap(mock), 3000, "bounded settings read");
    await mock.commands.get("cycle-theme")();
    mock.resolveSettingsGet({ activeTheme: "obsidian-horizon" });
    await sleep(30);
    assert.equal((await mock.handlers.get("stage.getSnapshot")()).theme, "horizon-light");
  } finally { worker.deactivate(); }
});

await test("a stale list and late events cannot revive closed terminals or a preempted done pulse", async () => {
  const context = { workspaceId: "ws-1", terminals: [{id:"t1"}, {id:"t2"}] };
  const mock = createMockOrca({ workspaceContext: context });
  mock.setAgentsDeferred(true);
  worker.default(mock.orca);
  try {
    await waitFor(() => mock.pendingAgents.length);
    const snap = mock.handlers.get("stage.getSnapshot");
    const a = {workspaceId:"ws-1", paneKey:"a", terminalId:"t1", sessionId:"new", state:"done"};
    const b = {workspaceId:"ws-1", paneKey:"b", terminalId:"t2", state:"working"};
    mock.emitAgentStatus(a);
    const pulse = (await snap()).pulseId;
    assert.ok(pulse > 0);
    mock.pendingAgents[0].resolve({agents:[{terminalId:"t1", sessionId:"old", state:"working"}]});
    await sleep(20);
    assert.equal((await snap()).state, "done");
    mock.emitAgentStatus(b);
    assert.equal((await snap()).state, "working");
    mock.emitWorkspace({ context: {...context, terminals:[{id:"t1"}]} });
    mock.emitAgentStatus(b);
    mock.emitAgentStatus({...a, workspaceId:undefined, state:"working"});
    mock.emitAgentStatus(a);
    assert.equal((await snap()).state, "idle");
    assert.equal((await snap()).pulseId, pulse);
  } finally { worker.deactivate(); }
});

await test("init barrier: snapshot/commands wait for initial settings read; old value cannot overwrite command theme", async () => {
  const mock = createMockOrca({ deferInitialSettingsGet: true });
  worker.default(mock.orca);
  await waitFor(() => mock.pendingSettingsGets.length >= 1, 800, "initial settings.get pending");
  assert.equal(latestSnap(mock), undefined, "no snapshot before settings are ready");
  let snapDone = false;
  const snapPromise = mock.handlers.get("stage.getSnapshot")(undefined, mock.panelCtx).then((s) => { snapDone = true; return s; });
  await sleep(40);
  assert.equal(snapDone, false, "stage.getSnapshot waits for init barrier");
  const cyclePromise = mock.commands.get("cycle-theme")();
  await sleep(30);
  assert.equal(mock.appearanceLog.length, 0, "command is serialized behind initialization");
  mock.resolveSettingsGet({
    activeTheme: "horizon-light", ambientIntensity: "70", performanceMode: "balanced", motion: "auto",
    activeMascots: "k,d,w", orcaWhale: true, edgeGlow: true, showHabitats: true, rainbowCoat: false,
  });
  const [bootSnap, cycleRes] = await Promise.all([snapPromise, cyclePromise]);
  assert.equal(bootSnap.theme, "horizon-light", "first snapshot waits for loaded settings");
  assert.equal(cycleRes, "Switched to Obsidian Horizon", "cycle continues from loaded horizon-light");
  assert.equal(mock.settingsStore.activeTheme, "obsidian-horizon");
  assert.equal(latestSnap(mock).theme, "obsidian-horizon");
  assert.equal(latestSnap(mock).appliedTheme, "obsidian-horizon");
  assert.equal(mock.appearanceLog.at(-1).parsed.base, "dark");
  await sleep(60);
  assert.equal(mock.statusBar.at(-1).text, "OP · Horizon");
  worker.deactivate();
});

await test("deactivate during in-flight appearance apply blocks later setting/statusbar/push writes", async () => {
  const mock = createMockOrca({ deferApply: true });
  worker.default(mock.orca);
  await sleep(90);
  const cmd = mock.commands.get("cycle-theme")();
  await waitFor(() => mock.pendingApplies.length >= 1, 800, "pending apply");
  worker.deactivate();
  mock.resolveApply(0);
  const res = await cmd;
  assert.equal(res, "Plugin deactivated");
  await sleep(50);
  assert.equal(mock.settingsStore.activeTheme, undefined, "no setting write after deactivate");
  assert.equal(mock.statusBar.some((s) => s.text === "OP · Light"), false, "no status bar write after deactivate");
  assert.equal(mock.posts.some((p) => p.payload && p.payload.theme === "horizon-light"), false);
});

await test("failed theme apply does not poison the settings cache and a repeated echo retries", async () => {
  const mock = createMockOrca({ initialSettings: { activeTheme: "obsidian-horizon" } });
  worker.default(mock.orca);
  await sleep(90);
  mock.setGenericReject("appearance unavailable");
  mock.settingsStore.activeTheme = "horizon-light";
  mock.emitSettingsChange("activeTheme");
  await sleep(130);
  let snap = latestSnap(mock);
  assert.equal(mock.appearanceLog.length, 1);
  assert.equal(snap.theme, "obsidian-horizon", "failed apply leaves settings cache untouched");
  assert.equal(snap.appliedTheme, "obsidian-horizon");
  assert.equal(snap.settings.activeTheme, "obsidian-horizon");
  assert.equal(mock.statusBar.at(-1).text, "OP · Horizon");
  // Host still holds horizon-light; allow apply and re-emit the same change → must retry.
  mock.setGenericReject(null);
  mock.emitSettingsChange("activeTheme");
  await sleep(150);
  assert.equal(mock.appearanceLog.length, 2, "same external value retries because cache was not committed");
  snap = latestSnap(mock);
  assert.equal(snap.theme, "horizon-light");
  assert.equal(snap.appliedTheme, "horizon-light");
  assert.equal(mock.statusBar.at(-1).text, "OP · Light");
  worker.deactivate();
});

await test("an unrelated motion echo cannot undo an applied but unpersisted theme", async () => {
  const mock = createMockOrca({ failSettingKeys:["activeTheme"] });
  worker.default(mock.orca);
  try {
    assert.match(await mock.commands.get("cycle-theme")(), /could not be persisted/);
    await mock.commands.get("toggle-motion")();
    await sleep(50);
    const snap = await mock.handlers.get("stage.getSnapshot")();
    assert.equal(snap.theme, "obsidian-horizon");
    assert.equal(snap.appliedTheme, "horizon-light");
    assert.equal(mock.appearanceLog.length, 1);
    assert.match(mock.statusBar.at(-1).tooltip, /Horizon Light.*off/);
    mock.failSetting("activeTheme", false);
    await mock.commands.get("cycle-theme")();
    assert.equal(mock.settingsStore.activeTheme, "obsidian-horizon");
  } finally { worker.deactivate(); }
});

await test("partial settings failure reads back real state and reports action_failed; failed motion command does not commit", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(90);
  mock.failSetting("edgeGlow", true);
  const update = mock.handlers.get("stage.updateSettings");
  await assert.rejects(
    () => update({ patch: { ambientIntensity: "35", edgeGlow: false } }, mock.panelCtx),
    (e) => e.code === "action_failed" && /edgeGlow/.test(e.message)
  );
  await sleep(50);
  let snap = latestSnap(mock);
  assert.equal(snap.settings.ambientIntensity, "35", "successful key committed");
  assert.equal(snap.settings.edgeGlow, true, "rejected key rolled back from host readback");
  assert.equal(mock.settingsStore.ambientIntensity, "35");
  assert.equal(mock.settingsStore.edgeGlow, undefined);
  mock.failSetting("edgeGlow", false);

  mock.failSetting("motion", true);
  const out = await mock.commands.get("toggle-motion")();
  assert.match(out, /failed to persist/);
  await sleep(40);
  snap = latestSnap(mock);
  assert.equal(snap.settings.motion, "auto", "failed motion write does not commit cache");
  assert.equal(mock.settingsStore.motion, undefined);
  mock.failSetting("motion", false);
  worker.deactivate();
});

await test("no focused workspace: no cross-workspace token/agent leakage; valid workspace isolates queries", async () => {
  const mock = createMockOrca({ workspaceContext: null });
  mock.setSessions([{ workspaceId: "ws-OTHER", totalTokens: 234, running: true, updatedAt: 10 }]);
  mock.setAgents([{ terminalId: "t1", agent: "claude", state: "working", stateStartedAt: 10 }]);
  worker.default(mock.orca);
  await sleep(110);
  let snap = latestSnap(mock);
  assert.equal(snap.workspace, null);
  assert.equal(snap.totalTokens, null, "must not show other workspace tokens");
  assert.equal(snap.state, "idle");
  assert.equal(mock.sessionCalls.length, 0, "no agent.listSessions without workspaceId");
  assert.equal(mock.agentsCalls.length, 0, "no agents.list without workspaceId");
  mock.emitAgentStatus({ workspaceId: "ws-OTHER", paneKey: "p1", terminalId: "t1", state: "working", receivedAt: Date.now() });
  await sleep(50);
  assert.equal(latestSnap(mock).state, "idle", "events without known workspace are ignored");
  mock.setSessions([
    { workspaceId: "ws-OTHER", totalTokens: 234, running: true, updatedAt: 10 },
    { workspaceId: "ws-1", totalTokens: 500, running: true, updatedAt: 20 },
  ]);
  mock.emitWorkspace({ context: { workspaceId: "ws-1", branch: "main", displayName: "Good", terminals: [{ id: "t1" }] } });
  await sleep(160);
  snap = latestSnap(mock);
  assert.equal(snap.workspace.workspaceId, "ws-1");
  assert.equal(snap.totalTokens, 500);
  assert.ok(mock.sessionCalls.length > 0 && mock.sessionCalls.every((c) => c && c.workspaceId === "ws-1"));
  worker.deactivate();
});

await test("closed terminals are pruned immediately and their errors cleared", async () => {
  const mock = createMockOrca({ workspaceContext: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [{ id: "t1" }, { id: "t2" }] } });
  const now = Date.now();
  mock.setAgents([
    { terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: now, sessionId: "s1" },
    { terminalId: "t2", title: "Gemini", agent: "gemini", state: "working", stateStartedAt: now, sessionId: "s2" },
  ]);
  worker.default(mock.orca);
  await sleep(110);
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", sessionId: "s1", state: "done", receivedAt: Date.now(), mainAgent: { state: "done", outcome: "failure", stateStartedAt: Date.now() } });
  await sleep(50);
  assert.equal(latestSnap(mock).state, "error");
  // Close only t2.
  mock.emitWorkspace({ context: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [{ id: "t1" }] } });
  await sleep(50);
  let snap = latestSnap(mock);
  assert.equal(snap.agents.length, 1);
  assert.equal(snap.agents[0].terminalId, "t1");
  assert.equal(snap.state, "error");
  // Close t1 too → empty terminal list must clear the error immediately.
  mock.emitWorkspace({ context: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [] } });
  await sleep(50);
  snap = latestSnap(mock);
  assert.equal(snap.agents.length, 0);
  assert.equal(snap.state, "idle");
  worker.deactivate();
});

await test("terminal session switch does not inherit old error; events win over older list rows", async () => {
  const mock = createMockOrca({ workspaceContext: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [{ id: "t1" }] } });
  worker.default(mock.orca);
  await sleep(100);
  const tErr = Date.now() - 5000;
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p1", terminalId: "t1", sessionId: "s1", state: "done", receivedAt: tErr, mainAgent: { state: "done", outcome: "failure", stateStartedAt: tErr } });
  await sleep(50);
  assert.equal(latestSnap(mock).state, "error");
  // Same terminal, new session s2, even with an OLDER stateStartedAt, must not inherit s1's error.
  mock.setAgents([{ terminalId: "t1", title: "Claude", agent: "claude", state: "working", stateStartedAt: tErr - 1000, sessionId: "s2" }]);
  mock.emitWorkspace({ context: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [{ id: "t1", title: "Claude" }] } });
  await sleep(260);
  const snap = latestSnap(mock);
  assert.equal(snap.state, "working", "old session error must not be inherited");
  const rowT1 = snap.agents.find((a) => a.terminalId === "t1");
  assert.ok(rowT1);
  assert.equal(rowT1.sessionId, "s2");
  assert.equal(rowT1.state, "working");
  worker.deactivate();
});

await test("event-only records expire by timer; changes beyond 64-agent snapshot slice still recompute state", async () => {
  process.env.PRISM_EVENT_ONLY_TTL_MS = "60";
  try {
    const mock = createMockOrca({ workspaceContext: { workspaceId: "ws-1", branch: "main", displayName: "Demo", terminals: [{ id: "t1" }] } });
    worker.default(mock.orca);
    await sleep(100);
    mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "pX", terminalId: "t1", state: "working", receivedAt: 1 });
    await sleep(35);
    assert.equal(latestSnap(mock).state, "working");
    await sleep(70); // timer prunes (~65ms) before the 160ms agents.list refresh
    const snap = latestSnap(mock);
    assert.equal(snap.agents.length, 0, "event-only record actively pruned by timer");
    assert.equal(snap.state, "idle");
    worker.deactivate();
  } finally {
    delete process.env.PRISM_EVENT_ONLY_TTL_MS;
  }

  const mock4 = createMockOrca();
  const rows = [];
  for (let i = 0; i < 70; i++) rows.push({ terminalId: `t${i}`, title: `A${i}`, agent: "claude", state: "working", stateStartedAt: 1000 + i });
  mock4.setAgents(rows);
  worker.default(mock4.orca);
  await sleep(110);
  assert.equal(latestSnap(mock4).agents.length, 64);
  assert.equal(latestSnap(mock4).state, "working");
  // Agent #69 (outside the truncated 64-agent snapshot) turns waiting; refresh must still notice.
  mock4.setAgents(rows.map((r, i) => (i === 69 ? { ...r, state: "waiting", stateStartedAt: 5000 } : r)));
  mock4.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p0", terminalId: "t0", state: "working", receivedAt: 6000 });
  await sleep(280);
  const snap4 = latestSnap(mock4);
  assert.equal(snap4.agents.length, 64, "snapshot payload stays capped");
  assert.equal(snap4.state, "waiting", "full-record change detection recomputes beyond slice");
  worker.deactivate();
});

await test("done pulse: interruption error, pulseId restart for second completion, missing-mainAgent dedup", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(90);
  const base = { workspaceId: "ws-1", paneKey: "p1", terminalId: "t1" };
  const ti = Date.now();
  mock.emitAgentStatus({ ...base, state: "done", receivedAt: ti, mainAgent: { state: "done", outcome: "interruption", stateStartedAt: ti } });
  await sleep(45);
  let snap = latestSnap(mock);
  assert.equal(snap.state, "error", "done + interruption maps to error");
  assert.equal(snap.donePulseUntil, 0);
  mock.emitAgentStatus({ ...base, state: "working", receivedAt: Date.now() });
  await sleep(45);
  const d1 = Date.now();
  mock.emitAgentStatus({ ...base, state: "done", receivedAt: d1, mainAgent: { state: "done", outcome: "success", stateStartedAt: d1 } });
  await sleep(45);
  snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  const pulse1 = snap.pulseId;
  const until1 = snap.donePulseUntil;
  assert.ok(pulse1 > 0);
  // A second completion inside the same pulse window must restart the pulse with a new pulseId.
  const d2 = d1 + 20;
  mock.emitAgentStatus({ workspaceId: "ws-1", paneKey: "p2", terminalId: "t2", state: "done", receivedAt: d2, mainAgent: { state: "done", outcome: "success", stateStartedAt: d2 } });
  await sleep(55);
  snap = latestSnap(mock);
  assert.equal(snap.state, "done");
  assert.ok(snap.pulseId > pulse1, `pulseId increments for a second completion (${pulse1} -> ${snap.pulseId})`);
  assert.ok(snap.donePulseUntil > until1, "donePulseUntil extends for the new completion");
  // Duplicate done event WITHOUT mainAgent must not be treated as a new completion just because
  // receivedAt changed: pulseId and donePulseUntil stay unchanged.
  const until2 = snap.donePulseUntil, pulse2 = snap.pulseId;
  mock.emitAgentStatus({ ...base, state: "done", receivedAt: d2 + 30 });
  await sleep(55);
  snap = latestSnap(mock);
  assert.equal(snap.pulseId, pulse2, "missing mainAgent duplicate keeps pulseId");
  assert.equal(snap.donePulseUntil, until2, "missing mainAgent duplicate does not extend pulse");
  worker.deactivate();
});

await test("storage size limit uses UTF-8 byte length (not JS character count)", async () => {
  const mock = createMockOrca();
  worker.default(mock.orca);
  await sleep(90);
  const setStorage = mock.handlers.get("stage.setStorage");
  // 2 × 16000 CJK chars: passes isValidJsonValue (each ≤16384 chars, array ≤512) and JSON char length
  // is ~32006 (< 65536) but its UTF-8 byte length is ~96000 (> 64 KiB).
  const payload = ["汉".repeat(16000), "汉".repeat(16000)];
  assert.ok(JSON.stringify(payload).length < 65536);
  assert.ok(Buffer.byteLength(JSON.stringify(payload), "utf8") > 64 * 1024);
  await assert.rejects(
    () => setStorage({ key: "stage.big", value: payload }, mock.panelCtx),
    (e) => e.code === "invalid_params" && /64 KiB|UTF-8/.test(e.message)
  );
  assert.equal(mock.storageStore.has("stage.big"), false);
  const ok = await setStorage({ key: "stage.ok", value: { note: "中文小值", used: true } }, mock.panelCtx);
  assert.equal(ok.ok, true);
  assert.deepEqual(mock.storageStore.get("stage.ok"), { note: "中文小值", used: true });
  worker.deactivate();
});

// ── 3. Panel modules (module parse + pure rig helpers) ───────────────────────
console.log("panel modules");
await test("panel ES modules import cleanly in Node (syntax + top-level safety)", async () => {
  const aurora = await importFresh("panel/prism-aurora.js");
  const ripple = await importFresh("panel/prism-ripple.js");
  const vial = await importFresh("panel/vial-tube.js");
  const rim = await importFresh("panel/rim-canvas.js");
  const rig = await importFresh("panel/mascot-rig.js");
  const stateHelpers = await importFresh("panel/stage-state.js");
  assert.equal(typeof stateHelpers.normalizeTotalTokens, "function");
  assert.equal(typeof stateHelpers.resolveSnapshotRevision, "function");
  assert.equal(typeof rig.computeAmbientRimAlpha, "function");
  assert.equal(typeof aurora.createAuroraController, "function");
  assert.equal(typeof aurora.STATE_META.working.rgb[0], "number");
  assert.equal(typeof ripple.createRippleField, "function");
  assert.equal(typeof vial.createVialTube, "function");
  assert.equal(typeof rim.createRimController, "function");
  assert.equal(typeof rig.mountDualMascotStage, "function");
  assert.equal(rig.HABITAT_MODES.length, 11);
  assert.deepEqual([...rig.HABITAT_MODES].sort(), ["books", "cactus", "campfire", "candle", "coffee", "crystal", "hourglass", "lamp", "lantern", "starjar", "vinyl"]);
  assert.deepEqual(Object.keys(rig.MINI_SPRITES).sort(), ["cowboy", "shades", "wizard"]);
  // sprite atlas decodes for all four main mascots + poses
  for (const kind of ["clawd", "cat", "dragon", "whale"]) {
    const layers = rig.buildClipLayers(kind, "idle", 0);
    assert.ok(layers.length >= 4, `${kind} idle layers`);
    assert.ok(layers.some((l) => l && l.rows && l.rows.length), `${kind} has pixel rows`);
  }
  assert.ok(rig.buildClipLayers("whale", "whaleSpout", 1).length >= 5);
  assert.ok(rig.buildClipLayers("clawd", "happy", 0).length >= 5);
  assert.ok(rig.buildClipLayers("dragon", "dragonFlame", 2).length >= 5);
  assert.ok(rig.PALETTES.whale["#"]);
  for (const mode of ["lamp", "lantern", "candle", "campfire", "crystal", "starjar", "cactus", "hourglass", "coffee", "books", "vinyl"]) {
    const prop = rig.PROPS["hab" + mode[0].toUpperCase() + mode.slice(1)];
    assert.ok(prop && prop.rows && prop.rows.length, `habitat prop ${mode}`);
  }
  assert.ok(rig.HABITAT_MODES.includes(rig.resolveHabitatModeForTime(Date.UTC(2026, 0, 1, 23, 0), 3, 0)));
  assert.deepEqual(rig.parseMascotSpec("r:k1,d1,w1+m"), { c: 0, k: 1, d: 1, w: 1, minis: true });
});

await test("panel token helper maps null/empty/NaN to placeholder (never 0)", async () => {
  const { normalizeTotalTokens, isValidTotalTokens } = await importFresh("panel/stage-state.js");
  // Regression: Number(null) === 0 and Number("") === 0 used to make the vial show 0% instead of the 22% placeholder.
  assert.equal(normalizeTotalTokens(null), null);
  assert.equal(normalizeTotalTokens(undefined), null);
  assert.equal(normalizeTotalTokens(""), null);
  assert.equal(normalizeTotalTokens("   "), null);
  assert.equal(normalizeTotalTokens(NaN), null);
  assert.equal(normalizeTotalTokens(Infinity), null);
  assert.equal(normalizeTotalTokens(-Infinity), null);
  assert.equal(normalizeTotalTokens(-1), null);
  assert.equal(normalizeTotalTokens("abc"), null);
  assert.equal(normalizeTotalTokens(false), null);
  assert.equal(normalizeTotalTokens(true), null);
  assert.equal(normalizeTotalTokens([]), null);
  assert.equal(normalizeTotalTokens({}), null);
  assert.equal(normalizeTotalTokens(0), 0, "a real zero token count is valid");
  assert.equal(normalizeTotalTokens(123456), 123456);
  assert.equal(normalizeTotalTokens("123456"), 123456);
  assert.equal(normalizeTotalTokens(12.5), 12.5);
  assert.equal(isValidTotalTokens(null), false);
  assert.equal(isValidTotalTokens(""), false);
  assert.equal(isValidTotalTokens(0), true);
  assert.equal(isValidTotalTokens(42), true);
});

await test("panel snapshot revision guard is monotonic and never lowers the high-water mark", async () => {
  const { resolveSnapshotRevision } = await importFresh("panel/stage-state.js");
  // local fallback first
  let r = resolveSnapshotRevision(0, { revision: 0 }, { local: true });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 0);
  assert.equal(r.reason, "local");
  // later worker revision still applies after local fallback
  r = resolveSnapshotRevision(r.nextRevision, { revision: 1 });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 1);
  assert.equal(r.reason, "newer");
  // newer / equal / stale worker revisions
  r = resolveSnapshotRevision(1, { revision: 3 });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 3);
  r = resolveSnapshotRevision(3, { revision: 3 });
  assert.equal(r.accept, true);
  assert.equal(r.reason, "equal");
  assert.equal(r.nextRevision, 3);
  r = resolveSnapshotRevision(3, { revision: 2 });
  assert.equal(r.accept, false);
  assert.equal(r.reason, "stale");
  assert.equal(r.nextRevision, 3);
  // stale local/0-revision fallback cannot override a worker snapshot
  r = resolveSnapshotRevision(3, { revision: 0 }, { local: true });
  assert.equal(r.accept, false);
  assert.equal(r.reason, "stale-local");
  assert.equal(r.nextRevision, 3);
  r = resolveSnapshotRevision(3, { state: "idle" }); // missing revision = local 0
  assert.equal(r.accept, false);
  // force always applies but never lowers the high-water mark
  r = resolveSnapshotRevision(3, { revision: 0 }, { force: true, local: true });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 3);
  r = resolveSnapshotRevision(3, { revision: 1 }, { force: true });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 3);
  r = resolveSnapshotRevision(3, { revision: 4 }, { force: true });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 4);
  // after a forced stale snapshot, a later larger worker revision still applies
  r = resolveSnapshotRevision(resolveSnapshotRevision(5, { revision: 1 }, { force: true }).nextRevision, { revision: 6 });
  assert.equal(r.accept, true);
  assert.equal(r.nextRevision, 6);
  // malformed revisions / snapshots
  r = resolveSnapshotRevision(0, { revision: 2.9 });
  assert.equal(r.nextRevision, 2);
  r = resolveSnapshotRevision(0, { revision: "7" });
  assert.equal(r.nextRevision, 7);
  r = resolveSnapshotRevision(0, null);
  assert.equal(r.accept, false);
  assert.equal(r.nextRevision, 0);
});

await test("stage-app wiring: settings.activeTheme is source of truth, snapshot guard + token helper applied atomically", () => {
  const app = fs.readFileSync(path.join(ROOT, "panel/stage-app.js"), "utf8");
  assert.ok(app.includes('from "./stage-state.js"'));
  assert.ok(app.includes("resolveSnapshotRevision(lastSnapshotRevision, snap, opts)"));
  assert.ok(app.includes("lastSnapshotRevision = decision.nextRevision"));
  assert.ok(app.includes("let lastSnapshotRevision = 0;"));
  // applyAllSettings derives themeId from settings.activeTheme before calling applyTheme
  const allStart = app.indexOf("function applyAllSettings()");
  assert.ok(allStart > 0, "applyAllSettings exists");
  const allBody = app.slice(allStart, app.indexOf("\nfunction mergeSettings", allStart));
  assert.match(allBody, /settings\.activeTheme/);
  assert.match(allBody, /themeId = wantedTheme;/);
  assert.match(allBody, /applyTheme\(wantedTheme/);
  assert.equal(/applyTheme\(themeId/.test(app), false, "stale module-level themeId must never drive applyTheme");
  // refreshSettingsFromHost syncs themeId before applying
  const refreshStart = app.indexOf("async function refreshSettingsFromHost()");
  const refreshBody = app.slice(refreshStart, app.indexOf("// ── User actions", refreshStart));
  assert.match(refreshBody, /themeId = settings\.activeTheme/);
  // applySnapshot ordering: revision guard → derive next tokens → commit settings → apply settings → tokens → state
  const snapStart = app.indexOf("function applySnapshot(snap, opts = {})");
  const snapBody = app.slice(snapStart, app.indexOf("// ── Worker bridge", snapStart));
  const order = [
    snapBody.indexOf("resolveSnapshotRevision("),
    snapBody.indexOf("normalizeTotalTokens(snap.totalTokens)"),
    snapBody.indexOf("lastSnapshotRevision = decision.nextRevision"),
    snapBody.indexOf("settings = nextSettings"),
    snapBody.indexOf("applyAllSettings()"),
    snapBody.indexOf("vial.setTokens(nextTokens"),
    snapBody.indexOf("setStageStateVisual(realState"),
  ];
  for (const idx of order) assert.ok(idx >= 0, "expected step present in applySnapshot");
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], "applySnapshot steps must stay in order");
  assert.ok(snapBody.indexOf("if (!decision.accept) return false;") < order[2], "stale snapshot rejected before any mutation");
  // no numeric coercion of null tokens anywhere in stage-app
  assert.equal(/Number\.isFinite\(Number\((snap|workerSnapshot)/.test(app), false, "must not use Number(snap.totalTokens) (Number(null) === 0)");
  assert.ok((app.match(/normalizeTotalTokens\(/g) || []).length >= 2, "applySnapshot + boot both use normalizeTotalTokens");
  assert.ok(app.includes("local: true"));
});

await test("mascot ambient rim alpha is strictly 25%–35% for active levels and 0 when off", async () => {
  const rig = await importFresh("panel/mascot-rig.js");
  assert.equal(rig.computeAmbientRimAlpha(0), 0, "ambient=0 turns the rim light off");
  assert.equal(rig.computeAmbientRimAlpha(-1), 0);
  assert.equal(rig.computeAmbientRimAlpha(NaN), 0);
  assert.ok(Math.abs(rig.computeAmbientRimAlpha(0.35) - 0.285) < 1e-9);
  assert.ok(Math.abs(rig.computeAmbientRimAlpha(0.7) - 0.32) < 1e-9);
  assert.ok(Math.abs(rig.computeAmbientRimAlpha(1) - 0.35) < 1e-9);
  assert.equal(rig.computeAmbientRimAlpha(2), 0.35);
  for (const s of [0.01, 0.1, 0.25, 0.35, 0.5, 0.7, 0.9, 1]) {
    const a = rig.computeAmbientRimAlpha(s);
    assert.ok(a >= 0.25 - 1e-12 && a <= 0.35 + 1e-12, `alpha(${s}) = ${a} must be within 25%–35%`);
  }
  const src = fs.readFileSync(path.join(ROOT, "panel/mascot-rig.js"), "utf8");
  assert.equal(src.includes("(0.25 + 0.10 * ambientRim.strength) * ambientRim.strength"), false, "old attenuated formula removed");
  assert.equal(src.includes("0.30 * strength"), false, "habitat drop-shadow uses the clamped helper");
  assert.ok(src.includes("computeAmbientRimAlpha(ambientRim.strength)"));
  assert.ok(src.includes("computeAmbientRimAlpha(strength).toFixed(3)"));
});

await test("stage-state helpers: settings.activeTheme precedence, optimistic overlay, bridge fallback classification", async () => {
  const { mergeSnapshotSettings, isBridgeFallbackResult, BRIDGE_FALLBACK_CODES } = await importFresh("panel/stage-state.js");
  // snap.settings.activeTheme must win over snap.theme
  let merged = mergeSnapshotSettings({ theme: "obsidian-horizon", settings: { activeTheme: "horizon-light", motion: "on" } }, { activeTheme: "obsidian-horizon", motion: "auto" });
  assert.equal(merged.activeTheme, "horizon-light");
  assert.equal(merged.motion, "on");
  // snap.theme only fills in when settings.activeTheme is missing
  merged = mergeSnapshotSettings({ theme: "horizon-light", settings: {} }, { activeTheme: "obsidian-horizon" });
  assert.equal(merged.activeTheme, "horizon-light");
  assert.equal(mergeSnapshotSettings({settings:{motion:"off"}}, {rainbowCoat:true}).rainbowCoat, true);
  // pending optimistic overrides survive equal-revision settings merges
  merged = mergeSnapshotSettings(
    { theme: "obsidian-horizon", settings: { activeTheme: "obsidian-horizon", motion: "auto", rainbowCoat: false } },
    { activeTheme: "obsidian-horizon", motion: "auto", rainbowCoat: false },
    [{ key: "motion", value: "on" }, { key: "rainbowCoat", value: true }]
  );
  assert.equal(merged.motion, "on");
  assert.equal(merged.rainbowCoat, true);
  assert.equal(merged.activeTheme, "obsidian-horizon");
  // bridge fallback classification: only missing/unavailable/unknown_method may fall back to direct writes
  assert.deepEqual([...BRIDGE_FALLBACK_CODES], ["unavailable", "unknown_method"]);
  assert.equal(isBridgeFallbackResult({ status: "missing" }), true);
  assert.equal(isBridgeFallbackResult({ status: "error", code: "unavailable" }), true);
  assert.equal(isBridgeFallbackResult({ status: "error", code: "unknown_method" }), true);
  assert.equal(isBridgeFallbackResult({ status: "error", code: "timeout" }), false);
  assert.equal(isBridgeFallbackResult({ status: "error", code: "action_failed", message: "nope" }), false, "business failure must not fall back");
  assert.equal(isBridgeFallbackResult({ status: "error", code: "invalid_params" }), false);
  assert.equal(isBridgeFallbackResult({ status: "ok", value: {} }), false);
  assert.equal(isBridgeFallbackResult(null), false);
});

await test("stage-app wiring covers review fixes #3/#6/#7/#14/#16/#17", () => {
  const app = fs.readFileSync(path.join(ROOT, "panel/stage-app.js"), "utf8");
  // #7 parallel startup with 2600ms overall budget and late snapshot handling
  assert.ok(app.includes("Promise.all([settingsP, prefsP, snapshotP])"));
  assert.ok(app.includes("STARTUP_TIMEOUT_MS = 2600"));
  const fetchStart = app.indexOf("function fetchBootSnapshot()");
  const fetchBody = app.slice(fetchStart, app.indexOf("async function refreshSnapshotFromWorker", fetchStart));
  assert.match(fetchBody, /timedOut = true/);
  assert.match(fetchBody, /applySnapshot\(snap\)/);
  assert.match(app, /withTimeout\(req, STARTUP_TIMEOUT_MS\)/);
  // refreshSettingsFromHost: generation + newer-snapshot guard + timeout
  assert.ok(app.includes("settingsRequestSeq") && app.includes("settingsAppliedSeq"));
  assert.ok(app.includes("if (lastSnapshotRevision > revAtStart) return;"));
  assert.ok(app.includes("withTimeout(Promise.resolve().then(() => orca.settings.get()), SETTINGS_TIMEOUT_MS)"));
  // #3 structured bridge + optimistic overrides + rollback
  assert.ok(app.includes('{ status: "missing" }'));
  assert.ok(app.includes("isBridgeFallbackResult(result)"));
  assert.ok(app.includes("const pendingOptimistic = new Map()"));
  assert.ok(app.includes("mergeSnapshotSettings(snap, confirmedSettings, pendingOverrides())"));
  assert.ok(app.includes("function beginOptimistic(") && app.includes("function clearOptimistic("));
  assert.ok(app.includes("recomputeSettingsFromConfirmed()"));
  assert.match(app, /if \(result\.status === "ok"\) \{[\s\S]*?clearOptimistic\(op\.opId, true\)/);
  assert.match(app, /showToast\(`主题切换失败：/);
  assert.match(app, /showToast\(`设置更新失败：/);
  // #6 pulseId forwarded to state visual + local snapshot
  assert.ok(app.includes("pulseId: nextPulseId"));
  assert.ok(app.includes("pulseId: 0"));
  const visualStart = app.indexOf("function setStageStateVisual(state, opts = {})");
  const visualBody = app.slice(visualStart, app.indexOf("function triggerErrorShake", visualStart));
  assert.ok(visualBody.includes("pulseRestart"));
  assert.ok(visualBody.includes("aurora.setState(state, forceRestart)"));
  assert.ok(visualBody.includes("ripple.setState(state, forceRestart)"));
  assert.ok(visualBody.includes("vial.setState(state, forceRestart)"));
  // #14 preview water separated + replay real tokens on exit
  const nudgeStart = app.indexOf("function nudgeWater(spec)");
  const nudgeBody = app.slice(nudgeStart, app.indexOf("// ── Controls construction", nudgeStart));
  assert.ok(nudgeBody.includes("vial.setPreviewFraction("));
  assert.equal(/vial\.nudge\(/.test(nudgeBody), false, "preview menu must not mutate real token data");
  assert.match(app, /if \(vial && typeof vial\.setPreviewFraction === "function"\) vial\.setPreviewFraction\(null\);/);
  assert.match(app, /if \(workerSnapshot\) syncVialTokensFromSnapshot\(workerSnapshot\);/);
  // #16 rainbow coat callback + #8 aurora canvas replacement callback + single right reserve
  assert.match(app, /onCanvasReplaced:[^}]*auroraCanvas = nextCanvas;[^}]*nextCanvas.hidden = !settings.homeGlow/);
  assert.ok(app.includes("onCoatChange: (on) =>"));
  assert.ok(app.includes("rightReserveWidth: 30"));
  assert.equal(app.includes("rightReserveWidth: 36"), false);
  // #17 bfcache-safe pagehide/pageshow, no beforeunload cleanup
  assert.ok(app.includes("ev.persisted === true"));
  assert.ok(app.includes('on(window, "pageshow"'));
  assert.equal(app.includes('on(window, "beforeunload"'), false);
  assert.ok(app.includes("function pauseAll()") && app.includes("function resumeAll()"));
  // CSS single reservation for mascot stage
  const css = fs.readFileSync(path.join(ROOT, "panel/styles.css"), "utf8");
  const mascotCss = css.slice(css.indexOf(".prism-mascot-stage {"), css.indexOf(".prism-mascot-stage {") + 300);
  assert.equal(/right:\s*36px/.test(mascotCss), false, "mascot stage must not double-reserve the vial");
  assert.match(mascotCss, /right:\s*0/);
  // preview menu is now a plain button group (no incomplete role=menu)
  const html = fs.readFileSync(path.join(ROOT, "panel/index.html"), "utf8");
  assert.equal(html.includes('role="menu"'), false);
  assert.match(html, /id="controls"[^>]*role="group"/);
  assert.match(html, /id="preview-menu"[^>]*role="group"/);
});

await test("prism-aurora lifecycle: perf mode, GL failure cleanup, context loss/restore, canvas swap", async () => {
  const aurora = await importFresh("panel/prism-aurora.js");
  function makeEnv(opts = {}) {
    let now = 5;
    let rafSeq = 0;
    const rafs = new Map();
    const timers = new Map();
    let timerSeq = 0;
    const stats = { glContextCalls: 0, twoDCalls: 0, loseContext: 0, deleteShader: 0, deleteProgram: 0, drawArrays: 0, created: 0, compileFails: 0, linkFails: 0 };
    const win = {
      performance: { now: () => now },
      setTimeout(fn, ms) { const id = ++timerSeq; timers.set(id, { fn, at: now + ms }); return id; },
      clearTimeout(id) { timers.delete(id); },
      requestAnimationFrame(fn) { const id = ++rafSeq; rafs.set(id, fn); return id; },
      cancelAnimationFrame(id) { rafs.delete(id); },
    };
    function make2DCtx(c) {
      const grad = { addColorStop() {} };
      return new Proxy({ canvas: c }, {
        get(target, prop) {
          if (prop in target) return target[prop];
          if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => grad;
          return () => {};
        },
        set(target, prop, value) { target[prop] = value; return true; },
      });
    }
    function makeGL(c) {
      return {
        canvas: c,
        VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
        DEPTH_TEST: 5, BLEND: 6, TRIANGLES: 7, COLOR_BUFFER_BIT: 8,
        createShader() { return {}; },
        shaderSource() {},
        compileShader() {},
        getShaderParameter(sh) {
          if (opts.compileFail) { stats.compileFails += 1; return false; }
          return true;
        },
        getShaderInfoLog() { return "boom shader"; },
        deleteShader() { stats.deleteShader += 1; },
        createProgram() { return {}; },
        attachShader() {}, linkProgram() {},
        getProgramParameter() { return !opts.linkFail; },
        deleteProgram() { stats.deleteProgram += 1; },
        getUniformLocation() { return {}; },
        useProgram() {}, disable() {}, viewport() {}, uniform1f() {}, uniform2f() {}, uniform3f() {},
        drawArrays() { stats.drawArrays += 1; },
        clearColor() {}, clear() {},
        getExtension(name) { return name === "WEBGL_lose_context" ? { loseContext() { stats.loseContext += 1; } } : null; },
      };
    }
    const doc = {
      defaultView: win,
      hidden: false,
      createElement() { return makeCanvas(); },
    };
    function makeCanvas() {
      const listeners = new Map();
      const c = {
        width: 0, height: 0, ownerDocument: doc, className: "aurora-canvas", id: "aurora-canvas", style: {},
        parentNode: null, _kind: null, _listeners: listeners,
        getBoundingClientRect() { return { width: this._w ?? 320, height: this._h ?? 480 }; },
        addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
        removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn)); },
        listenerCount(type) { return (listeners.get(type) || []).length; },
        cloneNode() { const n = makeCanvas(); stats.created += 1; return n; },
        replaceChild(fresh, old) { fresh.parentNode = this; this._replaced = fresh; old.parentNode = null; },
        getContext(kind) {
          if (kind === "2d") { stats.twoDCalls += 1; this._kind = "2d"; return make2DCtx(this); }
          if (kind === "webgl2") {
            stats.glContextCalls += 1;
            if (opts.glUnavailable) return null;
            this._kind = "gl"; return this._gl || (this._gl = makeGL(this));
          }
          return null;
        },
      };
      return c;
    }
    const canvas = makeCanvas();
    return {
      canvas, doc, win, stats,
      tick() { now += 20; },
      runTimers() { const due = [...timers.entries()].filter(([, t]) => t.at <= now); for (const [id, t] of due) { timers.delete(id); t.fn(); } },
      timerCount: () => timers.size,
      pendingFrames: () => rafs.size,
    };
  }

  {
    const env = makeEnv();
    env.canvas._w = env.canvas._h = 99999;
    const ctl = aurora.createAuroraController(env.canvas, {perfMode:"quality", state:"working"});
    assert.ok(env.canvas.width * env.canvas.height <= 4_000_000);
    env.canvas._listeners.get("webglcontextlost")[0]({preventDefault() {}});
    ctl.pause();
    for (let i = 0; i < 65; i++) env.tick();
    env.runTimers();
    assert.equal(ctl.getMode(), "2d");
    assert.equal(ctl.getCanvas().width, 0);
    ctl.resume();
    assert.ok(ctl.getCanvas().width > 0);
    ctl.dispose();
  }

  // 1) perfMode=performance at construction must never touch WebGL, and switches safely.
  {
    const env = makeEnv();
    const replacements = [];
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "performance", state: "working", reducedMotion: true, onCanvasReplaced: (c) => replacements.push(c) });
    assert.equal(ctl.getMode(), "2d");
    assert.equal(env.stats.glContextCalls, 0, "performance mode never calls getContext('webgl2')");
    assert.equal(replacements.length, 0);
    ctl.setPerformanceMode("quality");
    assert.equal(env.stats.glContextCalls, 1, "quality retries GL safely");
    assert.equal(replacements.length, 1, "fresh canvas node swapped for GL");
    assert.notEqual(ctl.getCanvas(), env.canvas);
    assert.equal(env.canvas.width, 0, "old canvas backing store released");
    assert.equal(env.canvas.listenerCount("webglcontextlost"), 0, "old canvas listeners detached");
    assert.equal(ctl.getMode(), "webgl2");
    assert.ok(env.stats.drawArrays > 0);
    // switching back to performance releases GL + listeners and swaps a fresh 2D canvas
    const glCanvas = ctl.getCanvas();
    glCanvas.getBoundingClientRect = () => ({ width: 320, height: 480 });
    ctl.setPerformanceMode("performance");
    assert.notEqual(ctl.getCanvas(), glCanvas);
    assert.equal(glCanvas.listenerCount("webglcontextlost"), 0);
    assert.ok(env.stats.deleteProgram >= 1 && env.stats.loseContext >= 1, "GL program/context released");
    assert.equal(ctl.getMode(), "2d");
    ctl.dispose();
    assert.equal(ctl.getCanvas().width, 0);
    assert.equal(ctl.getCanvas().listenerCount("webglcontextlost"), 0);
  }
  // 2) GL compile failure → full cleanup + 2D fallback on a fresh canvas.
  {
    const env = makeEnv({ compileFail: true });
    const replacements = [];
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "balanced", onCanvasReplaced: (c) => replacements.push(c) });
    assert.equal(ctl.getMode(), "2d");
    assert.equal(replacements.length, 1);
    assert.equal(env.canvas.width, 0);
    assert.equal(env.canvas.listenerCount("webglcontextlost"), 0);
    assert.ok(env.stats.deleteShader >= 1, "compiled shaders cleaned up after failure");
    assert.ok(env.stats.loseContext >= 1, "failed GL context released");
    ctl.dispose();
  }
  // 2b) GL link failure → program deleted and 2D fallback.
  {
    const env = makeEnv({ linkFail: true });
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "balanced" });
    assert.equal(ctl.getMode(), "2d");
    assert.ok(env.stats.deleteProgram >= 1);
    assert.ok(env.stats.deleteShader >= 2);
    ctl.dispose();
  }
  // 3) context lost → rAF stopped, bounded timer degrades to 2D if never restored.
  {
    const env = makeEnv();
    const replacements = [];
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "quality", onCanvasReplaced: (c) => replacements.push(c) });
    assert.equal(ctl.getMode(), "webgl2");
    const glCanvas = ctl.getCanvas();
    const lostFn = (glCanvas._listeners.get("webglcontextlost") || [])[0];
    const restoredFn = (glCanvas._listeners.get("webglcontextrestored") || [])[0];
    assert.equal(typeof lostFn, "function");
    assert.equal(typeof restoredFn, "function");
    let prevented = false;
    lostFn({ preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.ok(env.timerCount() >= 1, "recovery watchdog armed");
    // before timeout, wake/render must not spin a rAF loop on the lost context
    ctl.wake();
    assert.equal(env.pendingFrames(), 0, "lost context schedules no RAF");
    env.tick(); // +20ms, still before 1200ms watchdog
    env.runTimers();
    assert.equal(ctl.getMode(), "webgl2", "still waiting for restore before timeout");
    for (let i = 0; i < 70; i++) env.tick();
    env.runTimers();
    assert.equal(ctl.getMode(), "2d", "watchdog degrades to 2D after 1200ms");
    assert.equal(replacements.length, 1, "degrade swaps to fresh 2D canvas");
    assert.equal(glCanvas.listenerCount("webglcontextlost"), 0);
    ctl.dispose();
  }
  // 4) context restored → program rebuilt and GL keeps working; restore failure → 2D degrade.
  {
    const env = makeEnv();
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "balanced" });
    const glCanvas = ctl.getCanvas();
    const lostFn = (glCanvas._listeners.get("webglcontextlost") || [])[0];
    const restoredFn = (glCanvas._listeners.get("webglcontextrestored") || [])[0];
    lostFn({ preventDefault() {} });
    const callsBefore = env.stats.glContextCalls;
    restoredFn();
    assert.equal(env.stats.glContextCalls, callsBefore + 1, "restore reinitializes GL program");
    assert.equal(ctl.getMode(), "webgl2");
    assert.equal(ctl.getCanvas(), glCanvas, "restored context reuses its canvas");
    ctl.dispose();
  }
  // 5) perf mode switch deferred while paused; applied on resume.
  {
    const env = makeEnv();
    const replacements = [];
    const ctl = aurora.createAuroraController(env.canvas, { perfMode: "performance", reducedMotion: true, onCanvasReplaced: (c) => replacements.push(c) });
    ctl.pause();
    ctl.setPerformanceMode("quality");
    assert.equal(replacements.length, 0, "no canvas swap while paused");
    assert.equal(ctl.getMode(), "2d");
    ctl.resume();
    assert.equal(replacements.length, 1, "deferred perf mode applied on resume");
    assert.equal(ctl.getMode(), "webgl2");
    ctl.dispose();
  }
});

function makeLooseCanvasEnv(opts = {}) {
  let now = 10;
  let rafSeq = 0;
  const rafs = new Map();
  const win = {
    performance: { now: () => now },
    setTimeout(fn, ms) { return setTimeout(fn, ms); },
    clearTimeout(id) { clearTimeout(id); },
    requestAnimationFrame(fn) { const id = ++rafSeq; rafs.set(id, fn); return id; },
    cancelAnimationFrame(id) { rafs.delete(id); },
  };
  const make2DCtx = (canvas) => new Proxy({ canvas }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === "createRadialGradient" || prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (prop === "measureText") return () => ({ width: 10 });
      return () => {};
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  function makeCanvas() {
    const listeners = new Map();
    const attrs = new Map();
    const c = {
      width: 0, height: 0, className: "", style: {}, _rect: { width: opts.width ?? 320, height: opts.height ?? 520 },
      _listeners: listeners, _attrs: attrs, _ctx: null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      getBoundingClientRect() { return this._rect; },
      addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
      removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn)); },
      dispatch(type, ev = {}) { for (const fn of [...(listeners.get(type) || [])]) fn(ev); },
      getContext(kind) { if (kind === "2d") return this._ctx || (this._ctx = make2DCtx(this)); return null; },
    };
    return c;
  }
  const doc = { hidden: false, defaultView: win, createElement: () => makeCanvas() };
  return {
    doc, win,
    makeCanvas() { const c = makeCanvas(); c.ownerDocument = doc; return c; },
    pendingFrames: () => rafs.size,
    tick(ms = 20) { now += ms; }, now: () => now,
    flushRaf() { const fns = [...rafs.values()]; rafs.clear(); for (const fn of fns) fn(now + 16); },
  };
}

await test("rim overlay caps large surfaces, shrinks on collapse and releases listeners", async () => {
  const {createRimController} = await importFresh("panel/rim-canvas.js");
  const env = makeLooseCanvasEnv({width:99999, height:99999});
  const root = env.makeCanvas(), events = new Map();
  for (const target of [env.win, env.doc]) {
    target.addEventListener = (name, fn) => events.set(name, fn);
    target.removeEventListener = name => events.delete(name);
  }
  root.querySelectorAll = () => [];
  root.appendChild = node => { root.overlay = node; };
  const ctl = createRimController({root, host:root});
  const move = () => events.get("pointermove")({clientX:10, clientY:20});
  Object.assign(root._rect, {left:0,top:0});
  move();
  assert.ok(root.overlay.width && root.overlay.width * root.overlay.height <= 4_000_000);
  root._rect.width = 0;
  ctl.resize();
  assert.equal(root.overlay.width, 0);
  assert.equal(env.pendingFrames(), 0);
  root._rect.width = 260;
  move();
  assert.ok(root.overlay.width > 0);
  ctl.pause();
  ctl.setPerformanceMode("quality");
  assert.equal(root.overlay.width, 0);
  ctl.dispose();
  assert.equal(events.size, 0);
});

await test("prism-ripple: DPR-independent atlases, resize preserves wave field, paused/zero-size perf deferral, done force", async () => {
  // (setReducedMotion is applied after construction below; initial options are also supported)
  const rippleMod = await importFresh("panel/prism-ripple.js");
  const env = makeLooseCanvasEnv();
  const canvas = env.makeCanvas();
  const ctl = rippleMod.createRippleField(canvas, { theme: "obsidian-horizon", state: "idle", reducedMotion: false });
  ctl.setReducedMotion(false);
  // initial 2D backing store and both atlas keys (ink vs accent) include dpr
  let dims = ctl.getDims();
  assert.ok(dims.cols > 0 && dims.rows > 0);
  assert.notEqual(dims.atlasKeyInk, dims.atlasKeyAccent);
  assert.ok(dims.atlasKeyInk.startsWith("ink|"));
  assert.ok(dims.atlasKeyAccent.startsWith("accent|"));
  assert.ok(dims.atlasKeyInk.endsWith(`|${dims.dpr}`));
  // wave field survives a same-size resize (no wave clearing)
  ctl.pointerDown(160, 400, 1);
  const before = ctl.getWaveEnergy();
  assert.ok(before > 0, "pointer injects wave energy");
  ctl.resize();
  const after = ctl.getWaveEnergy();
  assert.ok(after >= before * 0.99, `same-size resize must not clear wave field (${before} -> ${after})`);
  // changing perf mode updates DPR + rebuilds atlases (keys change) and backing store
  const oldDpr = dims.dpr;
  ctl.setPerformanceMode("performance");
  dims = ctl.getDims();
  assert.equal(dims.dpr, 1);
  assert.notEqual(dims.atlasKeyInk, `ink|#7c8aa0|obsidian-horizon|${oldDpr}`);
  assert.ok(dims.atlasKeyInk.endsWith("|1"));
  assert.equal(canvas.width, Math.round(dims.cssW * 1));
  // paused: perf mode switch defers backing-store reallocation; canvas width zeroed by pause
  ctl.pause();
  assert.equal(canvas.width, 0);
  ctl.setPerformanceMode("quality");
  dims = ctl.getDims();
  assert.equal(dims.dpr, 1, "deferred perf change not applied while paused");
  assert.equal(canvas.width, 0, "backing store stays released while paused");
  ctl.resume();
  dims = ctl.getDims();
  assert.equal(dims.dpr, 2, "resume applies deferred perf mode");
  assert.equal(canvas.width, Math.round(dims.cssW * 2));
  // zero-size deferral
  ctl.pause();
  canvas._rect = { width: 0, height: 0 };
  ctl.resize(); // no-op until measured
  assert.equal(canvas.width, 0);
  ctl.resume();
  assert.equal(canvas.width, 0, "zero-size panel remains unallocated after resume");
  ctl.setState("working");
  ctl.wake();
  env.tick(); env.flushRaf();
  assert.equal(env.pendingFrames(), 0);
  canvas._rect = { width: 300, height: 600 };
  ctl.resize();
  assert.ok(canvas.width > 0 && canvas.height > 0, "measured resize allocates backing store");
  // absurd size is clamped
  canvas._rect = { width: 99999, height: 99999 };
  ctl.resize();
  dims = ctl.getDims();
  assert.ok(dims.cssW <= 2048 && dims.cssH <= 2048, "abnormal size clamped");
  assert.ok(canvas.width * canvas.height <= 3_300_000, "pixel budget capped");
  // done with force re-injects wave without state change
  ctl.setState("done", false);
  ctl.setState("done", false);
  const e1 = ctl.getWaveEnergy();
  ctl.setState("done", true);
  const e2 = ctl.getWaveEnergy();
  assert.ok(e2 > e1, "setState(done, true) restarts the done ripple");
  ctl.dispose();
});

await test("vial-tube: preview water separated from real tokens, null/workspace resets high-water latch, focus/blur a11y, deferred perf", async () => {
  const vialMod = await importFresh("panel/vial-tube.js");
  const env = makeLooseCanvasEnv();
  const canvas = env.makeCanvas();
  const container = env.makeCanvas();
  const tipEl = { hidden: true, textContent: "" };
  const highEvents = [];
  const ctl = vialMod.createVialTube(canvas, tipEl, container, {
    theme: "obsidian-horizon", state: "idle", reducedMotion: true,
    onHighWater: (ev) => highEvents.push(ev),
  });
  assert.ok(container._listeners.get("focus")?.length >= 1, "focus listener registered");
  assert.ok(container._listeners.get("blur")?.length >= 1, "blur listener registered");
  container.dispatch("focus");
  assert.equal(tipEl.hidden, false, "focus shows tooltip");
  assert.match(container.getAttribute("aria-label"), /上下文 token 水位试管/);
  assert.match(container.getAttribute("aria-label"), /暂无会话数据/);
  container.dispatch("blur");
  assert.equal(tipEl.hidden, true, "blur hides tooltip");
  // placeholder never triggers high water; high token latches once
  ctl.setTokens(450000, 512000);
  assert.equal(highEvents.length, 1, "first high-water triggers even at early performance.now()");
  assert.equal(ctl.isHighWater(), true);
  assert.match(container.getAttribute("aria-label"), /87\.9%/);
  // a real null / missing token value resets the latch
  ctl.setTokens(null, 512000);
  assert.equal(ctl.isHighWater(), false, "null token clears high-water lock");
  assert.match(tipEl.textContent, /暂无会话数据/);
  ctl.setTokens(499000, 512000);
  assert.equal(highEvents.length, 2, "high-water fires again after latch reset");
  // preview water level is independent from real token data
  ctl.setTokens(128000, 512000); // 25%
  assert.equal(ctl.isHighWater(), false);
  ctl.setPreviewFraction(0.86);
  assert.equal(ctl.isPreviewActive(), true);
  assert.equal(ctl.getDisplayedFraction(), 0.86);
  assert.match(tipEl.textContent, /预览水位：86\.0%/);
  assert.match(tipEl.textContent, /440,320 \/ 512,000/);
  // new real snapshot arrives while previewing: preview stays displayed but real data is stored
  ctl.setTokens(256000, 512000);
  assert.equal(ctl.isPreviewActive(), true);
  assert.equal(ctl.getDisplayedFraction(), 0.86, "snapshot does not overwrite preview while active");
  // exiting preview replays the latest real snapshot
  ctl.setPreviewFraction(null);
  assert.equal(ctl.isPreviewActive(), false);
  assert.equal(ctl.getTargetFill(), 0.5, "latest real snapshot replayed after preview exit");
  assert.equal(ctl.getDisplayedFraction(), 0.5);
  assert.equal(/预览水位/.test(tipEl.textContent), false);
  // resetHighWater API for workspace switches
  ctl.setTokens(500000, 512000);
  assert.equal(ctl.isHighWater(), true);
  ctl.resetHighWater();
  assert.equal(ctl.isHighWater(), false);
  // deferred perf-mode backing store while paused, then resume applies it
  const beforeW = canvas.width;
  ctl.pause();
  assert.equal(canvas.width, 0);
  ctl.setPerformanceMode("quality");
  ctl.resume();
  assert.equal(ctl.getMetrics ? ctl.getMetrics().dpr : 2, 2);
  assert.ok(canvas.width > beforeW || canvas.width === Math.round(ctl.getMetrics().cssW * 2));
  // abnormal sizes clamp
  container._rect = { width: 99999, height: 99999 };
  ctl.resize();
  const m = ctl.getMetrics();
  assert.ok(m.cssW <= 256 && m.cssH <= 1600);
  assert.ok(canvas.width * canvas.height <= 2_100_000);
  ctl.dispose();
});

await test("animated vial ignores the old fill on preview exit and zero-size surfaces stop RAF", async () => {
  const {createVialTube} = await importFresh("panel/vial-tube.js");
  const env = makeLooseCanvasEnv();
  const host = env.makeCanvas();
  const ctl = createVialTube(env.makeCanvas(), null, host, {reducedMotion:true});
  ctl.setPreviewFraction(0.9);
  ctl.setTokens(null, 100);
  ctl.setTokens(10, 100);
  ctl.setPreviewFraction(Infinity);
  assert.equal(ctl.getDisplayedFraction(), 0.9);
  ctl.setReducedMotion(false);
  ctl.setPreviewFraction(null);
  env.tick(); env.flushRaf();
  assert.equal(ctl.isHighWater(), false);
  assert.equal(ctl.getMetrics().highWaterCount, 1);
  host._rect.width = 0;
  ctl.resize();
  ctl.setState("working");
  env.tick(); env.flushRaf();
  assert.equal(env.pendingFrames(), 0);
  ctl.dispose();
});

await test("mascot helpers: narrow roster layout 260/320/380 no overlap; true 1px lit rim pixels; whale palette/spout/eyepatches; first water-high", async () => {
  const rig = await importFresh("panel/mascot-rig.js");
  // #11 narrow layout geometry at 260 / 320 / 380 px
  for (const width of [260, 320, 380]) {
    for (const [mains, minis] of [[3, 3], [4, 3]]) {
      const layout = rig.computeRosterLayout(width, mains, minis, { rightReserveWidth: 30 });
      assert.equal(layout.placed.length, mains + minis);
      for (let i = 0; i < layout.placed.length; i++) {
        const p = layout.placed[i];
        assert.ok(p.cx - p.halfW >= layout.minX - 0.01, `${width}px main ${i} within left bound`);
        assert.ok(p.cx + p.halfW <= layout.maxX + 0.01, `${width}px main ${i} within right reserve bound`);
        if (i > 0) {
          const prev = layout.placed[i - 1];
          const gap = (p.cx - p.halfW) - (prev.cx + prev.halfW);
          assert.ok(gap >= layout.gap - 0.05, `${width}px ${mains}+${minis} sprites must not overlap (gap=${gap.toFixed(2)})`);
        }
      }
      if (width >= 320 && mains === 3 && minis === 3) assert.equal(layout.scale, 1, `${width}px default 3+3 fits at full scale`);
      if (width === 260 && mains === 4 && minis === 3) assert.ok(layout.scale < 1, "260px full roster scales spacing proportionally");
    }
  }
  // #19 true 1px rim pixels derived from alpha mask
  // 5x4 mask with a solid 2x2 block at x=1..2, y=1..2
  const mask = new Uint8ClampedArray(5 * 4);
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2]]) mask[y * 5 + x] = 255;
  const rightRim = rig.computeLitSideRimPixels(mask, 5, 4, 1, 40);
  const leftRim = rig.computeLitSideRimPixels(mask, 5, 4, -1, 40);
  assert.deepEqual(Array.from(rightRim), [2, 1, 2, 2], "right-lit rim marks right boundary pixels only");
  assert.deepEqual(Array.from(leftRim), [1, 1, 1, 2], "left-lit rim marks left boundary pixels only");
  for (const [x, y] of [[2, 1], [2, 2], [1, 1], [1, 2]]) assert.equal(mask[y * 5 + x] > 40, true, "rim pixel is a visible sprite pixel");
  for (let i = 0; i < rightRim.length; i += 2) {
    const x = rightRim[i], y = rightRim[i + 1];
    assert.equal(mask[y * 5 + (x + 1)] > 40, false, "pixel outward (toward light) of rim is transparent");
  }
  // interior pixel is never marked
  const big = new Uint8ClampedArray(5 * 5);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) big[y * 5 + x] = 200;
  const rimBig = rig.computeLitSideRimPixels(big, 5, 5, 1, 40);
  for (let i = 0; i < rimBig.length; i += 2) {
    const x = rimBig[i], y = rimBig[i + 1];
    assert.equal(x, 3, "only the lit outer column is rimmed; interior stays untouched");
  }
  const rigSrc = fs.readFileSync(path.join(ROOT, "panel/mascot-rig.js"), "utf8");
  assert.ok(rigSrc.includes("applyTrueAmbientRim("), "runtime uses real alpha-mask rim");
  assert.equal(rigSrc.includes("(oxG + 17) * pxS - 1"), false, "old off-contour fillRect removed");
  assert.equal(rigSrc.includes("createLinearGradient(left ? cw : 0"), false, "old 6px mini gradient removed");
  // #16/#19 orca whale palette, prism spout, eye patches
  assert.ok(rig.ORCA_WHALE_PALETTE["#"] && rig.ORCA_WHALE_PALETTE.U && rig.ORCA_WHALE_PALETTE.U !== rig.PALETTES.whale.U);
  assert.equal(rig.resolveOrcaWhaleColor("A", rig.ORCA_WHALE_PALETTE), "#7fe3ff");
  assert.equal(rig.resolveOrcaWhaleColor("B", rig.ORCA_WHALE_PALETTE), "#bfa8ff");
  assert.equal(rig.resolveOrcaWhaleColor("C", rig.ORCA_WHALE_PALETTE), "#f7b5ff");
  assert.equal(rig.resolveOrcaWhaleColor("#", rig.ORCA_WHALE_PALETTE), rig.ORCA_WHALE_PALETTE["#"]);
  const patches = rig.orcaEyePatchRects("idle");
  assert.equal(patches.length, 2);
  assert.deepEqual(patches.map((p) => [p.x, p.y, p.w, p.h]), [[3, 2, 3, 3], [10, 2, 3, 3]]);
  assert.deepEqual(patches[0].pupil, { x: 4, y: 3 });
  assert.deepEqual(patches[1].pupil, { x: 11, y: 3 });
  const spoutLayers = rig.buildClipLayers("whale", "whaleSpout", 1);
  assert.ok(spoutLayers.some((l) => l && l.rows && l.rows.some((r) => /[ABC]/.test(r))), "whale spout layers contain prism chars");
  // whale palette sanity: dark body / white belly + eyepatch overlay
  const hexLum = (h) => {
    const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  assert.ok(hexLum(rig.ORCA_WHALE_PALETTE["#"]) < 0.08, "orca body dark");
  assert.ok(hexLum(rig.ORCA_WHALE_PALETTE.U) > 0.7, "orca belly/eye white");
  // water-high first trigger at early performance.now() (<2200)
  assert.equal(rig.shouldFireWaterHigh(false, undefined, 900), true);
  assert.equal(rig.shouldFireWaterHigh(true, 900, 1500), false, "cooldown applies after first trigger");
  assert.equal(rig.shouldFireWaterHigh(true, 900, 3200), true);
  // #16 rainbow coat no longer depends on host tuned/forged gates
  assert.equal(rigSrc.includes("chromaGates.tuned && chromaGates.forged"), false);
  assert.ok(rigSrc.includes("options.onCoatChange?.(prismaticCoat)"));
  // a11y: main actors are keyboard-focusable buttons
  assert.ok(rigSrc.includes("['tabindex', '0']"));
  assert.ok(rigSrc.includes("onKeyDown") && rigSrc.includes("triggerPoke(ent, options.tapJump === true)"));
  // #17 hidden habitats stop lighting immediately
  assert.ok(rigSrc.includes("if (!a || !lk || !habitatsVisible) return { lv: 0"));
});

await test("panel sources avoid innerHTML, external CDNs and Antigravity globals", () => {
  const files = ["panel/index.html", "panel/styles.css", "panel/prism-aurora.js", "panel/prism-ripple.js", "panel/vial-tube.js", "panel/rim-canvas.js", "panel/mascot-rig.js", "panel/stage-app.js", "panel/stage-state.js"];
  const forbidden = [/innerHTML/i, /__agPrefix|__agPrism|__agDualMascot|__agCsRipple|__agVialCore/i, /data-ag-cs/i, /data-ag-prism/i, /ag-v2-/i, /electronNative/i, /cdn\./i, /unpkg\.com|jsdelivr|cdnjs/i];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const re of forbidden) assert.equal(re.test(text), false, `${rel} must not match ${re}`);
    if (rel.endsWith(".js")) {
      // no runtime network fetches
      assert.equal(/\bfetch\s*\(/.test(text), false, `${rel} must not call fetch()`);
      assert.equal(/XMLHttpRequest/.test(text), false, `${rel} must not use XHR`);
    }
  }
  const html = fs.readFileSync(path.join(ROOT, "panel/index.html"), "utf8");
  assert.equal(/<script(?![^>]*src=)/i.test(html), false, "no inline scripts");
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, "no inline event handlers");
  assert.ok(html.includes('src="./stage-app.js"'));
  const app = fs.readFileSync(path.join(ROOT, "panel/stage-app.js"), "utf8");
  assert.ok(app.includes("visibilitychange") && app.includes("function cleanup") && app.includes("dispose"));
  assert.ok(app.includes("stage.getSnapshot") && app.includes("stage.state") && app.includes("stage.updateSettings"));
  assert.ok(app.includes("prefers-reduced-motion"));
});

// ── 4. Assets, manifest, themes, BOM ─────────────────────────────────────────
console.log("assets & manifest");
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === ".orca" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out); else out.push(full);
  }
  return out;
}
const allFiles = walk(ROOT);
const relFiles = allFiles.map((f) => path.relative(ROOT, f).replace(/\\/g, "/"));

await test("no .json file starts with a UTF-8 BOM", () => {
  const jsonFiles = allFiles.filter((f) => f.toLowerCase().endsWith(".json"));
  assert.ok(jsonFiles.length >= 5, "expected manifest + 2 themes + 2 terminal themes");
  for (const f of jsonFiles) {
    const buf = fs.readFileSync(f);
    const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    assert.equal(bom, false, `${path.relative(ROOT, f)} has a UTF-8 BOM`);
  }
});

await test("manifest fields follow the v2 contract", () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "orca-plugin.json"), "utf8"));
  assert.equal(m.manifestVersion, 2);
  assert.equal(m.id, "obsidian-prism-orca");
  assert.equal(m.name, "Obsidian Prism × PowerTools");
  assert.equal(m.version, "0.4.0");
  assert.equal(m.contributes.settings.find(s=>s.key==="language").default,"en");
  assert.equal(m.execution, "trusted-worker");
  assert.equal(m.pluginApi, 1);
  assert.equal(m.main, "src/worker.ts");
  assert.equal(m.icon, "images/icon.png");
  assert.equal(m.cover.path, "images/cover.png");
  assert.equal(m.screenshots.length, 5);
  for(const shot of m.screenshots){
    const b=fs.readFileSync(path.join(ROOT,shot.path));
    assert.ok(shot.alt && shot.caption && b.readUInt32BE(16)>=1280 && b.readUInt32BE(20)>=800 && b.length<=1536*1024);
  }
  assert.equal(m.engines.orca, ">=1.4.254");
  assert.equal(m.license, "GPL-3.0-only");
  assert.deepEqual(m.contributes.themes.map((t) => t.id), ["obsidian-horizon", "horizon-light", "alabaster-dark","alabaster-light"]);
  assert.deepEqual(m.contributes.terminalThemes.map((t) => t.id), m.contributes.themes.map(t=>t.id));
  assert.equal(m.contributes.panels,undefined);
  assert.doesNotMatch(JSON.stringify(m),/prism.stage|舞台/i);
  assert.deepEqual(m.contributes.events, [{ on: "agent.status.changed" }, { on: "workspace.changed" }]);
  const settingsByKey = Object.fromEntries(m.contributes.settings.map((s) => [s.key, s]));
  assert.equal(settingsByKey.activeTheme.default, "obsidian-horizon");
  assert.deepEqual(settingsByKey.activeTheme.enum, ["obsidian-horizon", "horizon-light"]);
  for(const name of ["ambientIntensity","performanceMode","showVial","rimMode","cornerStyle","homeGlow","homeRipple"])assert.equal(settingsByKey[name],undefined);
  assert.deepEqual(settingsByKey.motion.enum, ["auto", "on", "off"]);
  assert.equal(settingsByKey.motion.default, "auto");
  assert.equal(settingsByKey.activeMascots.default, "k,d,w");
  assert.equal(settingsByKey.activeMascots.enum.length, 15);
  for (const setting of m.contributes.settings) {
    assert.equal(setting.default, DEFAULT_SETTINGS[setting.key]);
    if (setting.key === "activeTheme") continue;
    for (const value of setting.enum ?? [true, false]) {
      const patch = { [setting.key]: value };
      assert.deepEqual(parseSettingsPatch(patch), {ok:true, value:patch});
      assert.equal(normalizeSettings(patch)[setting.key], value);
    }
    assert.equal(parseSettingsPatch({[setting.key]: "invalid"}).ok, false);
  }
  assert.equal(settingsByKey.orcaWhale.default, false);
  assert.equal(settingsByKey.showMinis, undefined);
  assert.equal(settingsByKey.expandStats.default, false);
  assert.equal(settingsByKey.edgeGlow.default, true);
  assert.equal(normalizeSettings({ activeTheme:"daylight-caustics" }).activeTheme,"horizon-light");
  assert.equal(settingsByKey.showHabitats.default, true);
  assert.equal(settingsByKey.rainbowCoat.default, false);
  assert.deepEqual(m.contributes.commands.map((c) => c.id), ["cycle-theme", "toggle-motion"]);
  assert.equal(m.contributes.commands[0].title, "Obsidian Prism: Next Theme");
  assert.equal(m.contributes.commands[1].title, "Obsidian Prism: Toggle Motion");
  assert.equal(m.contributes.statusBarItems[0].id, "prism-theme-switcher");
  assert.equal(m.contributes.statusBarItems[0].text, "OP · Horizon");
  assert.equal(m.contributes.statusBarItems[0].icon, "star");
  assert.equal(m.contributes.statusBarItems[0].command, "cycle-theme");
  assert.deepEqual(m.capabilities.map((c) => c.kind), ["appearance:write", "settings:own", "storage:own", "workspace:read", "agent:read"]);
  for (const t of [...m.contributes.themes, ...m.contributes.terminalThemes]) assert.ok(fs.existsSync(path.join(ROOT, t.path)), `${t.path} exists`);
  assert.ok(fs.existsSync(path.join(ROOT, m.icon)));
  assert.ok(fs.existsSync(path.join(ROOT, m.cover.path)));
  assert.ok(fs.existsSync(path.join(ROOT, m.main)));

});

await test("themes have complete tokens, tokenColors and matching background assets", () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "orca-plugin.json"), "utf8"));
  const baseExpect = {"alabaster-dark":"dark","alabaster-light":"light", "obsidian-horizon": "dark", "horizon-light": "light" };
  // Native Orca themes paint their background video behind the app. The base token must
  // stay translucent, otherwise opaque outer surfaces hide the artwork in normal chat view.
  const bgExpect = {"alabaster-dark":"rgb(22 19 16 / 0.25)","alabaster-light":"rgb(242 234 219 / 0.42)",
    "obsidian-horizon": "rgb(11 11 14 / 0.25)",


    "horizon-light": "rgb(238 243 249 / 0.42)",
  };
  for (const t of m.contributes.themes) {
    const theme = JSON.parse(fs.readFileSync(path.join(ROOT, t.path), "utf8"));
    assert.equal(theme.schemaVersion, 1);
    assert.equal(theme.base, baseExpect[t.id]);
    assert.ok(Object.keys(theme.tokens).length >= 60, `${t.id} tokens`);
    assert.equal(theme.tokens["--background"], bgExpect[t.id]);
    for (const key of ["--background", "--editor-surface", "--foreground", "--card", "--popover", "--primary", "--secondary", "--muted", "--accent", "--border", "--floating-border", "--ring", "--sidebar", "--worktree-sidebar", "--tab-bar", "--chat-user-message", "--diff-added", "--diff-removed", "--git-decoration-added"]) {
      assert.ok(typeof theme.tokens[key] === "string" && theme.tokens[key].length > 0, `${t.id} token ${key}`);
    }
    assert.ok(Array.isArray(theme.tokenColors) && theme.tokenColors.length >= 30, `${t.id} tokenColors`);
    for (const rule of theme.tokenColors) {
      assert.ok(Array.isArray(rule.scope) && rule.scope.length > 0, "rule scope");
      assert.ok(rule.settings && (rule.settings.foreground || rule.settings.fontStyle), "rule settings");
    }
    const bg = theme.background;
    const media=({"alabaster-dark":"obsidian-horizon","alabaster-light":"horizon-light"})[t.id]??t.id;
    assert.equal(bg.path, `images/${media}.webp`);
    assert.equal(bg.videoPath, `images/${media}.mp4`);
    assert.equal(bg.opacity, 1);
    assert.equal(bg.size, "cover");
    assert.equal(bg.position, "center");
    assert.ok(fs.existsSync(path.join(ROOT, bg.path)), `${bg.path} exists`);
    assert.ok(fs.existsSync(path.join(ROOT, bg.videoPath)), `${bg.videoPath} exists`);
  }
});

await test("terminal themes include all 16 ANSI slots and matching mode", () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "orca-plugin.json"), "utf8"));
  const modeExpect = {"alabaster-dark":"dark","alabaster-light":"light", "obsidian-horizon": "dark", "horizon-light": "light" };
  const ansiKeys = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];
  for (const t of m.contributes.terminalThemes) {
    const term = JSON.parse(fs.readFileSync(path.join(ROOT, t.path), "utf8"));
    assert.equal(term.schemaVersion, 1);
    assert.equal(term.mode, modeExpect[t.id]);
    for (const key of ["foreground", "background", "cursor", ...ansiKeys]) {
      assert.match(term.terminal[key], /^#[0-9a-fA-F]{6}$/, `${t.id} terminal.${key}`);
    }
  }
});

await test("terminal ANSI slots meet contrast on their terminal background (black/white fixed)", () => {
  const lum = (h) => {
    const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const contrast = (a, b) => {
    const l1 = lum(a), l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, "orca-plugin.json"), "utf8"));
  const ansiKeys = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"];
  for (const t of m.contributes.terminalThemes) {
    const term = JSON.parse(fs.readFileSync(path.join(ROOT, t.path), "utf8"));
    const bg = term.terminal.background;
    for (const key of ["foreground", "cursor", ...ansiKeys]) {
      const c = contrast(term.terminal[key], bg);
      assert.ok(c >= 4.5, `${t.id} ANSI ${key} contrast ${c.toFixed(2)} must be >= 4.5 on ${bg}`);
    }
    // explicit regression targets from the review
    if (t.id === "horizon-light") {
      assert.ok(contrast(term.terminal.white, bg) >= 4.5, "daylight white (was #E2E8F0 at 1.15:1) is now readable");
      assert.notEqual(term.terminal.white, "#E2E8F0");
    } else {
      assert.ok(contrast(term.terminal.black, bg) >= 4.5, `${t.id} black (was ~1.06:1) is now readable`);
    }
  }
});

await test("images exist, are non-empty and carry expected magic/dimensions", () => {
  const ids = ["obsidian-horizon", "horizon-light"];
  for (const id of ids) {
    const mp4 = fs.readFileSync(path.join(ROOT, "images", `${id}.mp4`));
    assert.ok(mp4.length > 400 * 1024 && mp4.length < 2.2 * 1024 * 1024, `${id}.mp4 size ${mp4.length}`);
    assert.equal(mp4.slice(4, 8).toString("ascii"), "ftyp", `${id}.mp4 ftyp`);
    assert.ok(mp4.includes(Buffer.from("moov")), `${id}.mp4 moov atom`);
    const webp = fs.readFileSync(path.join(ROOT, "images", `${id}.webp`));
    assert.equal(webp.slice(0, 4).toString("ascii"), "RIFF");
    assert.equal(webp.slice(8, 12).toString("ascii"), "WEBP");
    assert.ok(webp.length > 2000, `${id}.webp size`);
  }
  const icon = fs.readFileSync(path.join(ROOT, "images/icon.png"));
  assert.equal(icon.slice(1, 4).toString("ascii"), "PNG");
  assert.equal(icon.readUInt32BE(16), 128);
  assert.equal(icon.readUInt32BE(20), 128);
  const cover = fs.readFileSync(path.join(ROOT, "images/cover.png"));
  assert.equal(cover.slice(1, 4).toString("ascii"), "PNG");
  assert.ok(cover.readUInt32BE(16) >= 800 && cover.readUInt32BE(20) >= 500, "cover at least 800x500 (Orca validator requirement)");
});

await test("license, notices, readme and generator scripts are present", () => {
  for (const rel of ["LICENSE", "THIRD_PARTY_NOTICES.md", "README.md", "src/worker.ts", "tools/generate-backgrounds.mjs", "tools/build-themes.mjs", "panel/index.html", "panel/styles.css"]) {
    assert.ok(relFiles.includes(rel), `${rel} exists`);
  }
  const license = fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8");
  assert.match(license, /GNU GENERAL PUBLIC LICENSE/i);
  assert.match(license, /Version 3/);
  const notices = fs.readFileSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8");
  assert.match(notices, /RMvdesi/);
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  assert.match(readme, /RMvdesi\/obsidian-prism/);
  assert.match(readme, /MIT/);
  assert.match(readme, /Orca 官方插件 API/);
  assert.match(readme, /Background Opacity/);
  assert.match(readme, /0\.35–0\.65/);
  assert.match(readme, /Reduce Visual Effects/);
  // upstream CDP/daemon files must not have been copied
  for (const banned of ["inject.js", "cdp.js", "daemon.log", ".daemon.pid"]) {
    assert.equal(fs.existsSync(path.join(ROOT, banned)), false, `${banned} must not be copied`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, "src/daemon")), false);
  assert.equal(fs.existsSync(path.join(ROOT, "sidecars")), false);
  // #20: port date / Orca modifications / dead NOTICE reference cleanup
  assert.match(license, /Obsidian Prism for Orca — Modification Notice/);
  assert.match(license, /2026-12-19/);
  assert.match(license, /Version 3, 29 June 2007/);
  assert.equal(/\.\/NOTICE|\]\(\.\/NOTICE\)/.test(license), false, "no dead NOTICE link in LICENSE");
  assert.match(notices, /Orca Port Modification Notice/);
  assert.match(notices, /2026-12-19/);
  assert.equal(notices.includes("(./NOTICE)"), false, "dead NOTICE markdown link removed from THIRD_PARTY_NOTICES");
  assert.match(notices, /upstream distribution does not ship a standalone `NOTICE` file/);
  assert.match(readme, /2026-12-19/);
  assert.match(readme, /原发行包未附带独立的 `NOTICE` 文件/);
  assert.equal(readme.includes("(./NOTICE)"), false, "dead NOTICE link removed from README");
  for (const rel of ["LICENSE", "README.md", "THIRD_PARTY_NOTICES.md"]) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    assert.equal(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, false, `${rel} must not start with a UTF-8 BOM`);
    assert.equal(buf.includes(Buffer.from("\uFEFF", "utf8")), false, `${rel} must not contain stray BOM characters`);
  }
});

await test("generator script picks FFMPEG_PATH fallback chain and writes deterministic assets", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/generate-backgrounds.mjs"), "utf8");
  assert.match(src, /process\.env\.FFMPEG_PATH/);
  assert.doesNotMatch(src, /[A-Z]:\\\\/,"generator must not assume a particular machine");
  assert.match(src, /"ffmpeg"/);
  assert.match(src, /libx264/);
  assert.match(src, /yuv420p/);
  assert.match(src, /libwebp/);
  assert.match(src, /faststart/);
  assert.match(src, /FRAMES = FPS \* DURATION/);
  // #12/#21 source guards: pipe error/early-close handling, kill + close wait, temp-file atomic replace, cleanup, decoded loop assertion
  assert.match(src, /child\.stdin\.on\("error"/);
  assert.match(src, /ffmpeg exited early/);
  assert.match(src, /child\.kill\("SIGKILL"\)/);
  assert.match(src, /await closed/);
  assert.match(src, /fs\.renameSync\(tmpOut, outPath\)/);
  assert.match(src, /writeAllSync\(fd,/);
  assert.match(src, /fs\.rmSync\(rawPath, \{ force: true \}\)/);
  assert.match(src, /function verifyDecodedLoop\(mp4Path, id\)/);
  assert.match(src, /decoded loop seam too large/);
  assert.match(src, /raw loop discontinuity/);
  assert.match(src, /"-f", "mp4", outPath/);
  assert.match(src, /"-f", "webp", tmpOut/);
  // Real generated verification report must contain decoded-loop assertions for both themes.
  const report = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/background-report.json"), "utf8"));
  assert.equal(report.themes.length, 2);
  assert.equal(new Set(report.themes.map(entry => entry.id)).size, 2);
  for (const entry of report.themes) {
    for (const ext of ["mp4", "webp"]) {
      const file = fs.readFileSync(path.join(ROOT, "images", entry.id + "." + ext));
      assert.equal(createHash("sha256").update(file).digest("hex"), entry[ext + "Sha256"], "regenerate with --verify after changing " + entry.id);
    }
    if (entry.id === "obsidian-horizon") assert.ok(entry.peakChannel > 180, "Horizon needs contrast behind the chat overlay");
    assert.ok(entry.peakChannel > 0 && entry.peakChannel <= entry.peakCap);
    assert.equal(entry.loopMaxDiff, 0, `${entry.id} raw loop is exact`);
    assert.ok(entry.decodedLoop, `${entry.id} decoded loop stats present`);
    assert.equal(entry.decodedLoop.pass, true, `${entry.id} decoded seam passes`);
    assert.ok(entry.decodedLoop.seamMeanAbs > 0 && entry.decodedLoop.seamMaxAbs > 0);
    assert.equal(entry.decodedLoop.adjacentMeanAbs.length, 3);
    assert.ok(entry.decodedLoop.seamMeanAbs <= entry.decodedLoop.meanLimit, `${entry.id} seam mean within limit`);
    assert.ok(entry.decodedLoop.seamMaxAbs <= entry.decodedLoop.maxLimit, `${entry.id} seam max within limit`);
  }
});

await test("workbench flyout shows enabled plugins including data-only themes, without disabled or unapproved items",async()=>{
  const {enabledPlugins} = await importFresh("native/workbench.js");
  const plugins=enabledPlugins(["idle","running","restarting","disabled","errored","pending","running","idle"].map((status,i)=>({
    status,pluginKey:"local."+i,needsReconsent:i===6,blockedByKillList:i===7
  })));
  assert.deepEqual(plugins.map(p=>p.key),["local.1","local.0","local.2","local.4"]);
});

await test("chat overview isolates messages, deduplicates calls, decodes provider steps and tracks agents",async()=>{
  const {summarize} = await importFresh("native/overview.js");
  const call = {type:"tool-call",name:"update_steps",callId:"one",input:{steps:JSON.stringify([{title:"first",status:"done"},{title:"two",status:"inProgress"}])}};
  const result = summarize([
    {role:"system",blocks:[call]}, {role:"user",blocks:[{type:"text",text:"hi"}]},
    {role:"assistant",source:"hook",blocks:[{type:"tool-call",name:"skip"}]},
    {role:"assistant",model:"local",blocks:[call,call,{type:"text",text:"ok"},{type:"subagent-group",agents:[{id:"w",name:"Review",state:"working"}]}]},
    {role:"assistant",blocks:[{type:"subagent",id:"w",name:"Review",state:"completed"},{type:"tool-call",name:"TodoWrite",input:"bad"}]}
  ]);
  assert.deepEqual(result.tasks,[{label:"first",state:"done"},{label:"two",state:"in_progress"}]);
  assert.deepEqual(result.agents,[{label:"Review",state:"completed"}]);
  assert.deepEqual([result.questions,result.replies,result.total],[1,1,2]);
  for (const [name,input] of [["TodoWrite",{todos:[{content:"todo"}]}],["update_plan",{plan:[{step:"todo"}]}]]) {
    assert.equal(summarize([{role:"assistant",blocks:[{type:"tool-call",name,input}]}]).tasks[0].label,"todo");
  }
  assert.equal(summarize([]).tasks,null);
});

await test("events respect opt-out, deduplicate calls, omit private payloads and keep 200 newest",async()=>{
  const {summarize}=await importFresh("native/overview.js");
  const messages=Array.from({length:210},(_,i)=>{
    const call={type:"tool-call",name:"test-"+i,callId:String(i),input:{body:"PRIVATE"}};
    return {role:"assistant",blocks:[call,call,{type:"text",text:"PRIVATE"}]};
  });
  assert.equal(summarize(messages).events.length,0);
  const {events}=summarize(messages,true);
  assert.equal(events.length,200);
  assert.equal(events[0].label,"test-209");
  assert.equal(events[199].kind,"对话");
  assert.ok(!JSON.stringify(events).includes("PRIVATE"));
});

await test("local calendar covers nine holidays, non-leap lunar months and all four seasons",async()=>{
  const {occasion,nextChange,easter,thanksgiving,resolve}=await importFresh("native/calendar.js");
  const at=(y,m,d)=>new Date(y,m-1,d,12);
  for(const [m,d,id] of [[2,17,"festival"],[6,19,"dragon"],[8,19,"qixi"],[9,25,"moon"],[4,5,"easter"],[4,22,"earth"],[10,31,"halloween"],[11,26,"thanks"],[12,25,"christmas"],[1,5,"winter"],[3,7,"spring"],[7,1,"summer"],[11,8,"autumn"]]){
    assert.equal(occasion(at(2026,m,d)),id,id);
  }
  for(let day=8;day<=28;day++){
    assert.equal(occasion(at(2038,4,day)),day<9||day>27?"spring":day<=11||day===22?"earth":"easter");
  }
  for(let d=11;d<=28;d++)assert.equal(occasion(at(2025,12,d)),d>=12&&d<=27?"christmas":"winter");
  assert.equal(occasion(at(2024,2,10)),"festival");
  assert.equal(occasion(at(2025,8,29)),"qixi");
  assert.equal(occasion(at(2025,7,31)),"summer");
  assert.equal(resolve(50,[{id:"first",on:50},{id:"cn",on:50,cn:true},{id:"late",on:52}],"none"),"cn");
  assert.equal(nextChange(new Date(2026,11,11,23,59,59,750)),250);
  for(let y=1990;y<=2120;y++){
    const t=new Date(thanksgiving(y)*86400000),e=new Date(easter(y)*86400000);
    assert.equal(t.getUTCDay(),4);assert.ok(t.getUTCDate()>=22&&t.getUTCDate()<=28);
    assert.equal(e.getUTCDay(),0);assert.ok(+e>=Date.UTC(y,2,22)&&+e<=Date.UTC(y,3,25));
  }
});
await test("Bot rows, usage by model, per-turn limits and stale tasks",async()=>{
  const {botRows,measureTurn}=await importFresh("native/metrics.js");
  const {summarize}=await importFresh("native/overview.js");
  const rows=botRows([{id:"b",name:"worker"}],{b:[{chatId:"old",closed:true},{chatId:"work",running:[{title:"test"}]},{chatId:"later",lastActiveAt:1}]});
  assert.deepEqual(rows.map(r=>[r.id,r.live]),[["work",true],["later",false]]);
  const messages=[{role:"assistant",model:"one",usage:{outputTokens:45},blocks:[{type:"tool-call",name:"update_plan",input:{plan:[{step:"old"}]}}]},
    {role:"user",timestamp:1000,blocks:[{type:"text",text:"go"}]},{role:"assistant",timestamp:2500,model:"two",usage:{outputTokens:3,inputTokens:-4},blocks:[{type:"text",text:"正常"},{type:"subagent",name:"review",model:"other",totalTokens:7}]}];
  const s=summarize(messages);
  assert.equal(s.tasks,null);assert.equal(s.agents[0].tokens,7);
  assert.deepEqual(s.models.map(m=>[m.label,m.output,m.hasInput]),[["one",45,false],["two",3,false]]);
  assert.equal(measureTurn({messages}).seconds,1.5);assert.equal(measureTurn({messages}).output,3);
});

await test("Orca Antigravity and Codex task notifications have the same progress semantics as the tray",async()=>{
  const {summarize}=await importFresh("native/overview.js");
  const frame=(provider,kind,payload)=>({role:"system",blocks:[{type:"text",providerFrame:{provider,kind,payload:{head:JSON.stringify(payload)}}}]});
  const plan=frame("antigravity","plan_update",{plan:{planId:"p",type:"items",entries:[{content:"one",status:"completed"},{content:"two",status:"in_progress"}]}});
  assert.deepEqual(summarize([plan]).tasks,[{label:"one",state:"completed"},{label:"two",state:"in_progress"}]);
  assert.deepEqual(summarize([plan,frame("antigravity","plan_removed",{planId:"p"})]).tasks,[]);
  assert.deepEqual(summarize([frame("codex","notification:turn/plan/updated",{plan:[{step:"Current",status:"inProgress"}]})]).tasks,[{label:"Current",state:"in_progress"}]);
});

await test("Active and resting star limits and direct, evidence-based Bot handoffs",async()=>{
  const {recentRequests,systemFor,flight,position,lane}=await importFresh("native/orbit.js");
  const rows=["a","b","c","d","e","f","g"].map(botId=>({botId,live:botId==="g"}));
  const request=(toBotId,extra={},timestamp=200000)=>({timestamp,blocks:[{botRequest:{messageId:"sent",toBotId,...extra}}]});
  const requests=recentRequests([request("c",{},1),request("b",{refusal:"busy"}),request("d",{client:{}}),request("g",{fromBotId:"f"})],200100);
  assert.deepEqual(requests,[{id:"sent",from:"f",to:"g",at:200000}]);
  assert.deepEqual(recentRequests([request("a"),{role:"user"},request("c",{messageId:null})],400100).map(r=>r.to),["a"]);
  assert.equal(recentRequests([request("c",{refusal:"busy"}),request("d",{client:{}})]).length,0);
  const scene=systemFor(rows,{requests});
  assert.equal(scene.bots.length,2);
  assert.equal(scene.stars.length,5);
  const many=Array.from({length:24},(_,i)=>({botId:"b"+i,live:i<8}));
  const busy=systemFor(many,{working:true});
  assert.equal(busy.bots.length,4);
  assert.equal(busy.stars.length,10);
  assert.equal(systemFor(many,{}).bots.length,5);
  assert.deepEqual(systemFor(many,{orbitIds:["b22"]}).stars.map(r=>r.botId),["b22"]);
  assert.equal(scene.bots[0].botId,"g");
  assert.deepEqual(scene.links,[{from:"f",to:"g"}]);
  assert.deepEqual(systemFor(rows,{}).links,[]);
  assert.deepEqual(systemFor(rows,{requests:[{to:"g"}]}).links,[{from:"@main",to:"g"}]);
  assert.deepEqual(systemFor(rows,{},[{botId:"a",requests:[{to:"g"}]}]).links,[{from:"a",to:"g"}]);
  assert.deepEqual(systemFor(rows,{botId:"f",requests:[{to:"g"}]}).links,[{from:"f",to:"g"}]);
  const selected=systemFor(rows,{botId:"f",requests:[{to:"g"}]});
  assert.equal(selected.primary,"@main");
  assert.equal(selected.owner,"f");
  assert.ok(selected.bots.some(b=>b.botId==="f"));
  assert.equal(new Set([0,1,2,3,4].map(i=>lane(i).join(","))).size,5);
  for(const i of [0,1,2,3,4])assert.notDeepEqual(position(i,5,0),position(i,5,.5));
  for(const [a,b] of [[30,220],[220,30]])assert.match(flight([a,96],[b,96]),/Q125 (6|12) /);
  rows[6].live=false;
  assert.deepEqual(systemFor(rows,{requests}).links,[]);
});

await test("Delivered requests survive idle recipients, new turns and late replies, with independent nested transfers",async()=>{
  const {requestTracker,recentRequests,systemFor}=await importFresh("native/orbit.js");
  const rows=["a","b","c"].map(id=>({botId:id,id,live:false}));
  const packet=(id,to)=>({type:"text",botRequest:{toBotId:to,messageId:id}});
  const info={sessionId:"main",requests:recentRequests([{timestamp:100,blocks:[packet("1","a"),packet("2","c"),packet("missing","b")]}])};
  const ended=new Set(),reads=[];
  const tracker=requestTracker(async(method,params)=>{
    if(method==="agentSession.history"){
      reads.push(params.sessionId);
      return {page:{items:[{timestamp:110,body:{blocks:[packet("3","b"),packet("4","c")]}}]}};
    }
    const id=params.messageId;
    if(id==="missing")return {outcome:null,chatId:null,mailIds:[]};
    return {delivered:true,outcome:ended.has(id)?"answered":null,chatId:id==="1"?"a":null};
  });
  async function tick(now){
    const state=tracker.read(info,rows,now);
    await new Promise(r=>setImmediate(r));
    return systemFor(rows,state).links.map(l=>l.from+">"+l.to);
  }
  assert.deepEqual(await tick(200),[]);
  assert.deepEqual(await tick(300),["@main>a","@main>c"]);
  await tick(500);
  info.requests=[];
  assert.deepEqual(await tick(300000),["@main>a","@main>c","a>b","a>c"]);
  assert.deepEqual([...new Set(reads)],["a"]);
  ended.add("3");ended.add("2");
  await tick(301000);
  assert.deepEqual(await tick(301010),["@main>a","c>@main","b>a","a>c"]);
  ended.add("1");ended.add("4");
  await tick(302000);
  assert.deepEqual(await tick(302010),["a>@main","c>@main","b>a","c>a"]);
  assert.deepEqual(await tick(304200),[]);
  tracker.reset();
  assert.deepEqual(await tick(304230),[]);
});

await test("A parent's quick acknowledgement does not hide later Bot-to-Bot delivery and return",async()=>{
  const {requestTracker,systemFor}=await importFresh("native/orbit.js");
  const info={sessionId:"main",lastQuestion:900,requests:[{id:"first",at:1000,to:"worker"}]};
  const rows=[{botId:"worker",id:"home",sessionId:"workerSession"},{botId:"artist",id:"studio"}];
  let child=false,done=false;
  const tracker=requestTracker(async(method,params)=>{
    if(method==="agentSession.history"){
      assert.equal(params.sessionId,"workerSession");
      return {page:{items:child?[{observedAt:3500,body:{blocks:[{botRequest:{messageId:"second",toBotId:"artist"}}]}}]:[]}};
    }
    if(params.messageId==="first")return {chatId:"home",outcome:"answered"};
    return {delivered:true,outcome:done?"answered":null};
  });
  async function step(now){
    const state=tracker.read(info,rows,now);
    await new Promise(r=>setImmediate(r));
    return state;
  }
  await step(1200);await step(1300);
  child=true;await step(4000);await step(4010);
  const active=await step(4100);
  assert.equal(active.pending,1);
  assert.equal(systemFor(rows,active).mainLive,true);
  assert.equal(systemFor(rows,{unfinished:true}).mainLive,true);
  assert.deepEqual(systemFor(rows,active).links,[{from:"worker",to:"artist"}]);
  assert.equal(active.total,2);assert.equal(active.answered,1);
  assert.deepEqual(active.requests,[{from:"worker",to:"artist",waiting:true}]);
  assert.equal(active.transfers[0].status,"等待回复");
  assert.deepEqual((await step(7200)).requests,active.requests);
  done=true;await step(9000);
  assert.deepEqual((await step(9200)).requests,[{from:"artist",to:"worker",waiting:true,reply:true}]);
  assert.equal(systemFor(rows,await step(9400)).mainLive,true);
  const finished=await step(12000);
  assert.deepEqual(finished.requests,[]);
  assert.equal(systemFor(rows,finished).mainLive,false);
  tracker.reset();
  info.requests=[{id:"second",at:13000,to:"artist",from:"worker"}];
  await step(12900);await step(13001);
  const quick=await step(13100);
  assert.equal(quick.requests[0]?.from,"worker");
  assert.equal((await step(14200)).requests[0]?.from,"artist");
});

await test("Native settings pair both editor and terminal slots without writing unrelated options",async()=>{
  const {appearancePatch,resolveAppearance,undoPatch}=await importFresh("native/workbench.js");
  const prior=new Map([["theme",{before:"system",after:"light"}],["terminalThemeDark",{before:"old",after:"ours"}]]);
  assert.deepEqual(undoPatch(prior,{theme:"light",terminalThemeDark:"external"}),{theme:"system"});
  const slots={theme:"system",pluginAppThemeDark:"plugin:local.obsidian-prism-orca/alabaster-dark",pluginAppThemeLight:"plugin:other/theme"};
  assert.deepEqual(resolveAppearance(slots,true),{scheme:"system",base:"dark",palette:"warm",terminalBackgroundOpacity:1,reduceVisualEffects:false});
  assert.equal(resolveAppearance(slots,false).palette,"host");
  assert.equal(resolveAppearance({...slots,theme:"dark"},false).palette,"warm");
  const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,"orca-plugin.json"),"utf8"));
  const entries=key=>manifest.contributes[key].map(t=>({
    ...JSON.parse(fs.readFileSync(path.join(ROOT,t.path),"utf8")),
    pluginKey:"local.obsidian-prism-orca",label:t.title,id:"plugin:local.obsidian-prism-orca/"+t.id
  }));
  const themes=entries("themes"),terms=entries("terminalThemes");
  assert.deepEqual(appearancePatch({scheme:"system"}),{theme:"system"});
  assert.deepEqual(appearancePatch({palette:"custom"}),{});
  assert.deepEqual(appearancePatch({terminalBackgroundOpacity:0}),{terminalBackgroundOpacity:0});
  assert.equal(resolveAppearance({...slots,terminalBackgroundOpacity:.47},true).terminalBackgroundOpacity,.47);
  for(const invalid of [null,NaN,Infinity,-.01,1.1,"0"])assert.throws(()=>appearancePatch({terminalBackgroundOpacity:invalid}));
  assert.deepEqual(appearancePatch({reduceVisualEffects:false}),{reduceVisualEffects:false});
  for(const palette of ["warm","obsidian"]){
    const patch=appearancePatch({palette},themes,terms);
    assert.ok(!("theme" in patch));
    for(const s of ["Dark","Light"]){
      assert.equal(patch["pluginAppTheme"+s],patch["terminalTheme"+s]);
      assert.equal(patch["editorTheme"+s],null);
      assert.equal(patch["pluginAppTheme"+s].includes("alabaster"),palette==="warm");
      assert.equal(themes.find(t=>t.id===patch["pluginAppTheme"+s]).base,s.toLowerCase());
    }
  }
  assert.throws(()=>appearancePatch({palette:"warm"},themes,terms.slice(0,2)));
});

await test("language catalog covers Orca, preserves unknown text, and falls back to English",async()=>{
  const {messages}=await importFresh("native/messages.js");
  const {languages,locale,msg,setLanguage,resolveLanguage}=await importFresh("native/i18n.js");
  const manifest=JSON.parse(fs.readFileSync(path.join(ROOT,"orca-plugin.json"),"utf8"));
  assert.deepEqual(manifest.contributes.settings.find(s=>s.key==="language").enum,Object.keys(languages));
  assert.equal(locale(),"en");
  assert.equal(msg("语言"),"Language");
  assert.equal(resolveLanguage("auto","plugin:local.demo/zh_Hant_TW"),"zh-Hant");
  assert.equal(resolveLanguage("auto","zh-CN"),"zh");
  assert.equal(resolveLanguage("auto","xx"),"en");
  assert.equal(resolveLanguage("en","ja"),"en");
  assert.equal(resolveLanguage("auto","pt-BR"),"pt");
  assert.equal(Object.keys(languages).length,12);
  for(const [key,row] of Object.entries(messages)){
    assert.equal(row.length,10,key);
    assert.ok(row.every(v=>typeof v==="string"&&v.trim()),key);
  }
  for(const code of Object.keys(languages)){
    setLanguage(code);
    assert.equal(msg("ボット 123"),"ボット 123");
    for(const key of Object.keys(messages)){
      if(!["zh","zh-Hant","ja"].includes(code)) assert.doesNotMatch(msg(key),/[\u4e00-\u9fff]/,key);
    }
  }
});

await test("Orca navigation uses capabilities even after minifier export changes", async () => {
  const {workspaceStore,chatOpener}=await importFresh("native/host.js");
  const state={updateSettings(){},setRightSidebarTab(){},setRightSidebarOpen(){}};
  const store={getState:()=>state,subscribe(){}};
  const broken={getState(){throw Error("not ready")},subscribe(){}};
  assert.equal(workspaceStore({z:broken,x8:store}),store);
  assert.equal(workspaceStore({z:broken}),null);
  function open(bot,sessionId){return {structuredSession:{sessionId},hostId:bot.hostId,folderWorkspaceId:bot.folderWorkspaceId,retry:false}}
  assert.equal(chatOpener({t:()=>false,w:open}),open);
  assert.equal(chatOpener({w:open,r:open}),null);
  assert.equal(chatOpener({t:()=>false}),null);
});

await test("native renderer installation is reversible, repeatable and refuses unrelated changes", async () => {
  const { changeRenderer, followUpdate, rememberInstall, forgetInstall, requireExternalProject } = await importFresh("tools/chat-renderer.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prism-ui-test-"));
  try {
    for (const source of [true,false]) {
      const root = path.join(dir, source ? "src/renderer" : "resources/app.asar.unpacked/out/renderer");
      fs.mkdirSync(path.join(root,"assets"),{recursive:true});
      fs.mkdirSync(path.join(dir,"src/main"),{recursive:true});
      fs.writeFileSync(path.join(dir,"electron.vite.config.ts"),"");
      fs.writeFileSync(path.join(dir,"Orca.exe"),"");
      const info = path.join(root,"../package.json");
      const index = path.join(root,"index.html");
      const original = '<html><head><script type="module" src="./assets/app.js"></script>' + '\n    <link rel="modulepreload" href="app.js">'.repeat(80) + "</head><body>原文</body></html>";
      fs.writeFileSync(index,original);
      fs.writeFileSync(info,"{}");
      if (!source) assert.throws(() => changeRenderer("install",dir),/1.4.314/);
      fs.writeFileSync(info,JSON.stringify({name:"orca-compiled-output",version:"1.4.314"}));
      const chunk=(name,src)=>fs.writeFileSync(path.join(root,"assets",name),src);
      const client="setRightSidebarTab setRightSidebarOpen updateSettings";
      const page='{"data-native-chat-scroll":true,className:"overflow-y-auto"}';
      chunk("app.js",client+' import "./NativeChatComposer-test.js"; import "./scroll.js";');
      chunk("NativeChatComposer-test.js","native-chat-composer-card");
      chunk("scroll.js",page);
      assert.throws(()=>requireExternalProject(dir,path.join(dir,"workspaces","plugin")),/outside/);
      requireExternalProject(dir,dir+"-plugins");
      assert.equal(changeRenderer("install",dir,source).installed,true);
      const installed = fs.readFileSync(index,"utf8");
      if (!source) assert.equal(Buffer.byteLength(installed), Buffer.byteLength(original));
      const url = installed.match(/src="([^"]+chat.js)"/)[1];
      assert.ok(fs.existsSync(path.resolve(root,url)));
      assert.ok(fs.existsSync(path.join(path.dirname(path.resolve(root,url)), "overview.js")));
      assert.ok(fs.existsSync(path.join(path.dirname(path.resolve(root,url)), "workbench.js")));
      changeRenderer("install",dir,source);
      assert.equal(fs.readFileSync(index,"utf8"),installed);
      fs.appendFileSync(index,"extra");
      assert.throws(() => changeRenderer("remove",dir,source),/changed/);
      fs.writeFileSync(index,installed);
      changeRenderer("remove",dir,source);
      assert.equal(fs.readFileSync(index,"utf8"),original);
      assert.equal(fs.existsSync(path.resolve(root,url)),false);
      if(!source){
        changeRenderer("install",dir);
        const tracking=path.join(dir,"follow.json");
        rememberInstall(dir,"1.4.314",tracking);
        assert.equal(followUpdate(tracking),"current 1.4.314");
        const next=original.replaceAll("./assets/app.js","./assets/client-new.js").replace("原文","新版本");
        fs.writeFileSync(index,next);
        chunk("client-new.js",client+' import "./controls-new.js"; import "./thread-new.js"');
        chunk("controls-new.js","native-chat-composer-card");
        chunk("thread-new.js",page);
        assert.throws(()=>changeRenderer("install",dir),/backup differs/);
        chunk("thread-new.js","missing hooks");
        fs.writeFileSync(info,JSON.stringify({name:"orca-compiled-output",version:"1.4.315"}));
        assert.throws(()=>changeRenderer("install",dir),/Unsupported/);
        assert.equal(fs.readFileSync(index,"utf8"),next);
        chunk("thread-new.js",page);
        assert.equal(followUpdate(tracking),"restored 1.4.315");
        assert.equal(followUpdate(tracking),"current 1.4.315");
        const css=path.join(path.dirname(path.resolve(root,url)), "chat.css");
        const cssData=fs.readFileSync(css);
        fs.unlinkSync(css);
        assert.equal(followUpdate(tracking),"restored 1.4.315");
        assert.deepEqual(fs.readFileSync(css),cssData);
        fs.writeFileSync(css,"local edit");
        assert.throws(()=>followUpdate(tracking),/Modified enhancement/);
        assert.equal(fs.readFileSync(css,"utf8"),"local edit");
        fs.writeFileSync(css,cssData);
        fs.writeFileSync(index,next);
        assert.equal(followUpdate(tracking),"restored 1.4.315");
        const saved=fs.readFileSync(tracking,"utf8");
        fs.writeFileSync(tracking,JSON.stringify({...JSON.parse(saved),hash:"changed"}));
        assert.throws(()=>followUpdate(tracking),/Local enhancement changed/);
        fs.writeFileSync(tracking,saved);
        changeRenderer("remove",dir);
        assert.equal(fs.readFileSync(index,"utf8"),next);
        fs.writeFileSync(info,JSON.stringify({name:"orca-compiled-output",version:"1.5.0"}));
        chunk("thread-new.js",page+' import "./bot-session-open-later.js"');
        chunk("bot-session-open-later.js","structuredSession folderWorkspaceId");
        assert.equal(followUpdate(tracking),"restored 1.5.0");
        const map=fs.readFileSync(path.join(path.dirname(path.resolve(root,url)), "host.js"),"utf8");
        assert.ok(map.includes("bot-session-open-later.js") && map.includes("client-new.js"));
        changeRenderer("remove",dir);
        fs.writeFileSync(info,JSON.stringify({name:"orca-compiled-output",version:"2.0.0"}));
        assert.throws(()=>followUpdate(tracking),/1.4.314/);
        forgetInstall(dir,tracking);
        assert.equal(followUpdate(tracking),"unregistered");
        assert.equal(fs.readFileSync(index,"utf8"),next);
      }
    }
  } finally { fs.rmSync(dir,{recursive:true, force:true}); }
});

await test("generator failure path: non-zero exit, prior outputs untouched, raw/temp files cleaned", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "prism-gen-test-"));
  try {
    fs.mkdirSync(path.join(tempRoot, "tools"), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, "images"), { recursive: true });
    const generator = fs.readFileSync(path.join(ROOT, "tools/generate-backgrounds.mjs"), "utf8");
    fs.writeFileSync(path.join(tempRoot, "tools/generate-backgrounds.mjs"),
      generator.replace("const PIPE_OK = probePipe();", "const PIPE_OK = true;"));
    const sentinelMp4 = Buffer.from("SENTINEL-MP4-DO-NOT-OVERWRITE");
    const sentinelWebp = Buffer.from("SENTINEL-WEBP-DO-NOT-OVERWRITE");
    fs.writeFileSync(path.join(tempRoot, "images/obsidian-horizon.mp4"), sentinelMp4);
    fs.writeFileSync(path.join(tempRoot, "images/obsidian-horizon.webp"), sentinelWebp);
    const tmpDir = path.join(tempRoot, "tmp");
    fs.mkdirSync(tmpDir);
    // Point FFMPEG_PATH at node itself: force an early pipe close, temp-file encode fails after rendering, generator must exit 1.
    const r = spawnSync(process.execPath, [path.join(tempRoot, "tools/generate-backgrounds.mjs")], {
      env: { ...process.env, FFMPEG_PATH: process.execPath, PRISM_TMP_DIR: tmpDir },
      stdio: ["ignore", "ignore", "pipe"], encoding: "utf8",
      timeout: 60000,
      windowsHide: true,
    });
    assert.equal(r.error, undefined, "child process did not time out or fail to start");
    assert.match(r.stderr, /pipe error: .*using temp raw file fallback/);
    assert.notEqual(r.status, 0, "generator exits non-zero on ffmpeg failure");
    assert.deepEqual(fs.readFileSync(path.join(tempRoot, "images/obsidian-horizon.mp4")), sentinelMp4, "existing mp4 is not overwritten on failure");
    assert.deepEqual(fs.readFileSync(path.join(tempRoot, "images/obsidian-horizon.webp")), sentinelWebp, "existing webp is untouched");
    const leftover = fs.readdirSync(path.join(tempRoot, "images")).filter((f) => f.includes(".tmp-"));
    assert.deepEqual(leftover, [], "no temp output files left behind");
    assert.deepEqual(fs.readdirSync(tmpDir), [], "temporary raw frames cleaned up in finally");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

// ── Summary ──────────────────────────────────────────────────────────────────
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  for (const f of failures) console.error(`- ${f.name}: ${f.error && f.error.message}`);
  process.exit(1);
}
// make sure no stray timer keeps the process alive
process.exit(0);
