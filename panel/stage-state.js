// Obsidian Prism for Orca — pure state-transition helpers for the Prism Stage panel.
// No DOM access: imported by panel/stage-app.js and unit-tested directly in Node (test/run-tests.mjs).

/**
 * Validates a snapshot token count. `null`, `undefined`, empty strings and non-finite or negative
 * values mean "no token data" (the vial then shows its 22% placeholder water level instead of 0%).
 * Note: `Number(null) === 0` and `Number("") === 0`, so a naive Number.isFinite(Number(v)) check is wrong.
 */
export function normalizeTotalTokens(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    if (value.trim() === "") return fallback;
  } else if (typeof value !== "number") {
    return fallback;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export function isValidTotalTokens(value) {
  return normalizeTotalTokens(value) !== null;
}

/**
 * Monotonic snapshot revision guard.
 *
 * - Worker snapshots carry positive integer revisions (`snap.revision >= 1`).
 * - Local fallback snapshots carry revision 0 (or a missing revision).
 * - Non-force worker snapshots are accepted only when `revision >= lastRevision`; equal revisions
 *   merge idempotently. Older revisions are rejected as stale.
 * - Local (revision 0) snapshots are accepted while no worker revision has been applied yet
 *   (`lastRevision === 0`), and rejected afterwards to avoid a stale fallback overriding the worker.
 * - `force` always applies, but never lowers the high-water mark: a forced stale snapshot leaves
 *   `nextRevision = max(lastRevision, snapshotRevision)` so later worker revisions still apply.
 */
export function resolveSnapshotRevision(lastRevision, snap, opts = {}) {
  const lastRaw = Number(lastRevision);
  const last = Number.isFinite(lastRaw) && lastRaw > 0 ? Math.floor(lastRaw) : 0;
  if (!snap || typeof snap !== "object") {
    return { accept: false, nextRevision: last, revision: 0, reason: "invalid" };
  }
  const revRaw = Number(snap.revision);
  const rev = Number.isFinite(revRaw) && revRaw > 0 ? Math.floor(revRaw) : 0;
  const force = opts.force === true;
  if (force) {
    return { accept: true, nextRevision: Math.max(last, rev), revision: rev, reason: "force" };
  }
  if (rev === 0 || opts.local === true) {
    if (last > 0) return { accept: false, nextRevision: last, revision: rev, reason: "stale-local" };
    return { accept: true, nextRevision: 0, revision: 0, reason: "local" };
  }
  if (rev < last) return { accept: false, nextRevision: last, revision: rev, reason: "stale" };
  return { accept: true, nextRevision: rev, revision: rev, reason: rev === last ? "equal" : "newer" };
}

/**
 * Merges a worker snapshot's settings into the current settings:
 * - `snap.settings.activeTheme` is authoritative over `snap.theme` (snap.theme is only a fallback
 *   when the settings payload has no activeTheme).
 * - Unconfirmed optimistic overrides (from panel controls awaiting worker confirmation) are applied
 *   last, so an equal-revision snapshot idempotent merge never clobbers an in-flight change.
 */
export function mergeSnapshotSettings(snap, fallbackSettings, pendingOverrides = []) {
  const incoming = snap?.settings && typeof snap.settings === "object" ? snap.settings : {};
  const raw = { ...fallbackSettings, ...incoming };
  if (!incoming.activeTheme && snap?.theme) raw.activeTheme = snap.theme;
  for (const ov of Array.isArray(pendingOverrides) ? pendingOverrides : []) {
    if (ov && typeof ov.key === "string") raw[ov.key] = ov.value;
  }
  return raw;
}

/** Codes that mean the worker bridge itself is missing/unreachable (safe to fall back to direct settings writes). */
export const BRIDGE_FALLBACK_CODES = ["unavailable", "unknown_method"];

/**
 * Classifies a structured bridgeRequest() result.
 * - `{status:"ok", value}` → success
 * - `{status:"missing"}` / `{status:"error", code in BRIDGE_FALLBACK_CODES}` → bridge unavailable fallback
 * - any other `{status:"error", code}` is a business failure (action_failed, invalid_params, ...)
 */
export function isBridgeFallbackResult(result) {
  if (!result || typeof result !== "object") return false;
  if (result.status === "missing") return true;
  return result.status === "error" && BRIDGE_FALLBACK_CODES.includes(result.code);
}
