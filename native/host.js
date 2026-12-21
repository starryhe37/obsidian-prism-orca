// The installer fills this from this build's module graph. Source builds use
// Orca's own preload and mounted buttons when a chunk cannot be identified.
const assets = /* orca-assets */ {};
const localName = /^[\w.-]+\.js$/;
function asset(name) {
  if (!name || !localName.test(name) || document.location.protocol !== "file:") return null;
  return new URL("./assets/" + name, document.location.href).href;
}
export function workspaceStore(module) {
  for (const api of Object.values(module)) {
    try {
      if (typeof api?.getState !== "function" || typeof api.subscribe !== "function") continue;
      const state = api.getState();
      if (typeof state?.updateSettings==="function" && typeof state.setRightSidebarTab==="function" &&
          typeof state.setRightSidebarOpen==="function") return api;
    } catch { /* another store may still be starting */ }
  }
  return null;
}
export async function loadWorkspaceStore() {
  const client = asset(assets.client) || [...document.querySelectorAll('link[rel="modulepreload"]')]
    .find(link=>/^client-[\w-]+\.js$/.test(link.href.split("/").pop()) && link.href===asset(link.href.split("/").pop()))?.href;
  return client ? workspaceStore(await import(client)) : null;
}
// Never guess by export order, a minified name or arity. When the opener is
// ambiguous, leave navigation to the native sidebar instead.
export function chatOpener(module) {
  const matches = Object.values(module).filter(fn=>{
    if (typeof fn!=="function") return false;
    const src=Function.prototype.toString.call(fn);
    return ["folderWorkspaceId","structuredSession","sessionId","hostId","retry"].every(k=>src.includes(k));
  });
  return matches.length===1 ? matches[0] : null;
}
export async function openBotChat(bot,id) {
  const src=asset(assets.bot);
  if (!src) return false;
  const open=chatOpener(await import(src));
  return open ? !!await open(bot,id) : false;
}

const releases = ["starryhe37.obsidian-prism-orca","local.obsidian-prism-orca"];
export const isPrism = key => releases.includes(key);
export let pluginKey = releases[1];
// Never route settings to a third-party plugin with the same display name.
export async function identifyPlugin() {
  try {
    const list = await window.api?.plugins?.list?.();
    if (Array.isArray(list)) pluginKey = releases.find(id=>list.some(p=>p?.pluginKey===id && ["running","idle"].includes(p.status) && !p.needsReconsent && !p.blockedByKillList)) || releases[1];
  } catch { /* Older local-only hosts can still use the development key. */ }
}
