import {msg} from "./i18n.js";
import {loadWorkspaceStore,isPrism} from "./host.js";
const entries = [
  ["explorer","资源管理器","M3 6h7l2 2h9v12H3z M3 10h18"],
  ["vault","智能体","M8 4h8 M12 4v4 M4 8h16v12H4z M9 13v2 M15 13v2 M2 12v4 M22 12v4"],
  ["source-control","源代码控制","M6 4v12 M6 14c0-6 12 0 12-8 M9 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M21 4a3 3 0 1 1-6 0 3 3 0 1 1 6 0"],
  ["checks","检查项","M3 6l2 2 4-5 M12 6h9 M3 14l2 2 4-5 M12 14h9 M12 20h9"],
  ["plugins","插件","M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"]
];
const statusText = {running:"运行中",idle:"已启用 · 空闲",errored:"运行错误",restarting:"正在重启"};
const opener = 'button[data-activity-plugin-key="starryhe37.obsidian-prism-orca"],.op-plugins,button[data-activity-plugin-key="local.obsidian-prism-orca"]';
function element(parent,tag,cls,label) {
  const el = document.createElement(tag);
  el.className=cls;
  if (label) el.textContent=label;
  if (tag==="button") el.type="button";
  parent.appendChild(el);
  return el;
}
let store;
async function orcaState() {
  // The source build can use mounted activity buttons instead.
  try {
    store ??= await loadWorkspaceStore();
    return store?.getState?.();
  } catch { return null; }
}
// Reuse the same store and validated plugin theme catalog as Settings → Appearance.
// Theme IDs are assigned by the host and may differ between installs.
export function appearancePatch(changes,themes=[],terminals=[]){
  const patch={};
  if(["system","dark","light"].includes(changes.scheme))patch.theme=changes.scheme;
  if(["warm","obsidian"].includes(changes.palette)){
    const ours=t=>isPrism(t.pluginKey)&&typeof t.id==="string"&&t.id.startsWith("plugin:");
    const warm=changes.palette==="warm";
    const matches=t=>ours(t)&&(warm?/\/alabaster-(dark|light)$/:/\/(obsidian-horizon|horizon-light)$/).test(t.id);
    for(const base of ["light","dark"]){
      const suffix=base==="dark"?"Dark":"Light";
      const app=themes.find(t=>matches(t)&&t.base===base);
      const term=terminals.find(t=>matches(t)&&t.mode===base);
      if(!app||!term)throw Error(msg("未找到完整的深浅主题，请检查 Orca 中启用的插件版本。"));
      patch["pluginAppTheme"+suffix]=app.id;
      patch["terminalTheme"+suffix]=term.id;
      patch["editorTheme"+suffix]=null; // “use application theme” in Orca
    }
    patch.terminalUseSeparateLightTheme=true;
  }
  if("terminalBackgroundOpacity" in changes){
    const n=changes.terminalBackgroundOpacity;
    if(!Number.isFinite(n)||n<0||n>1)throw Error(msg("背景不透明度应在 0% 到 100% 之间。"));
    patch.terminalBackgroundOpacity=n;
  }
  if(typeof changes.reduceVisualEffects==="boolean")patch.reduceVisualEffects=changes.reduceVisualEffects;
  return patch;
}
// Undo only values this window changed. An edit made in native Settings wins.
const prior=new Map();
export function canRestoreAppearance(){return prior.size>0}
export function resolveAppearance(s,systemDark){
  const scheme=s.theme||"system";
  const base=scheme==="system"?(systemDark?"dark":"light"):scheme;
  const id=base==="dark"?s.pluginAppThemeDark:s.pluginAppThemeLight;
  const palette=isPrism(id?.split("/")[0].replace(/^plugin:/,""))?(/alabaster/i.test(id)?"warm":"obsidian"):"host";
  return {scheme,base,palette,terminalBackgroundOpacity:s.terminalBackgroundOpacity??1,reduceVisualEffects:!!s.reduceVisualEffects};
}
export function undoPatch(records,current){
  return Object.fromEntries([...records].filter(([k,r])=>(current[k]??null)===r.after).map(([k,r])=>[k,r.before]));
}
export async function saveAppearance(changes){
  const state=await orcaState(),api=window.api?.plugins;
  if(!state?.settings||typeof state.updateSettings!=="function")throw Error(msg("当前 Orca 版本无法连接外观设置。"));
  const paired=["warm","obsidian"].includes(changes.palette);
  const [themes,terms]=paired?await Promise.all([api.listThemes(),api.listTerminalThemes()]):[];
  const before=store.getState().settings;
  const patch=changes.restore?undoPatch(prior,before):appearancePatch(changes,themes,terms);
  if(Object.keys(patch).length)await state.updateSettings(patch);
  const settings=store.getState().settings;
  let rejected=false;
  for(const [k,v] of Object.entries(patch)){
    if((settings[k]??null)!==v){rejected=true;continue}
    if(changes.restore||(before[k]??null)===v)continue;
    const old=prior.get(k);
    const original=old&&old.after===(before[k]??null)?old.before:(before[k]??(k==="terminalBackgroundOpacity"?1:null));
    if(original===v)prior.delete(k);
    else prior.set(k,{before:original,after:v});
  }
  if(rejected)throw Error(msg("Orca 未接受全部外观修改，请检查设置 → 外观。"));
  if(changes.restore)prior.clear();
  return resolveAppearance(settings,matchMedia("(prefers-color-scheme: dark)").matches);
}
export function bindAppearance(onChange){
  let disposed=false,unsubscribe,previous;
  function sync(){
    const s=store?.getState()?.settings;
    if(!s||disposed)return;
    const next=resolveAppearance(s,media.matches);
    const sig=JSON.stringify(next);
    if(sig===previous)return;
    previous=sig;onChange(next);
  }
  const media=matchMedia("(prefers-color-scheme: dark)");
  void orcaState().then(state=>{
    if(disposed||!state)return;
    sync();
    unsubscribe=store.subscribe?.((s,old)=>{if(s.settings!==old?.settings)sync()});
    media.addEventListener("change",sync);
  });
  return ()=>{disposed=true;unsubscribe?.();media.removeEventListener("change",sync)};
}

let bypass = false;
async function route(id) {
  const state = await orcaState();
  if (state?.setRightSidebarTab && state.setRightSidebarOpen) {
    if (id==="explorer" && state.showRightSidebarFiles) state.showRightSidebarFiles();
    else state.setRightSidebarTab(id);
    state.setRightSidebarOpen(true);
    return true;
  }
  const btn = [...document.querySelectorAll("button[data-activity-item-id]")].find(b=>b.dataset.activityItemId===id);
  if (!btn || btn.disabled) return false;
  bypass=true;
  try { if (!btn.hasAttribute("aria-current")) btn.click(); } finally { bypass=false; }
  return true;
}

export function navigation(parent,onOpen) {
  const nav = element(parent,"nav","op-nav");
  nav.setAttribute("aria-label",msg("工作区侧栏"));
  for (const [id,title,d] of entries) {
    const row = element(nav,"button",id==="plugins"?"op-plugins":"op-route");
    row.dataset.route=id;
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path = document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d",d);
    svg.append(path);
    // agy-powertools FolderIcon and GitBranchIcon, MIT.
    if(id==="explorer"||id==="source-control"){
      svg.setAttribute("viewBox","0 0 16 16");
      svg.style.strokeWidth="1.4";
      if(id==="explorer")path.setAttribute("d","M2 4.5C2 3.67 2.67 3 3.5 3h2.6c.35 0 .68.14.92.39l.79.82c.19.19.44.29.71.29H12.5c.83 0 1.5.67 1.5 1.5v5.5c0 .83-.67 1.5-1.5 1.5h-9C2.67 13 2 12.33 2 11.5v-7Z");
      else svg.innerHTML='<path d="M5 5.5v5m6-4.5v1a2 2 0 0 1-2 2H5"/><circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11" cy="4.5" r="1.5"/>';
    }
    row.append(svg);
    element(row,"span","",msg(title));
    if (id==="plugins") row.setAttribute("aria-haspopup","dialog");
    else row.onclick=async()=>{
      if (await route(id)) onOpen();
      else notice.textContent=msg("当前工作区未提供该视图");
    };
  }
  const notice=element(nav,"small","op-alert");
  notice.setAttribute("role","status");
}

export function enabledPlugins(list) {
  return list.filter(p=>p && Object.hasOwn(statusText,p.status) && !p.needsReconsent && !p.blockedByKillList)
    .map(p=>({name:p.name||p.manifest?.displayName||p.manifest?.name||p.pluginKey,
      key:p.pluginKey,version:p.version||p.manifest?.version,status:p.status,
      panels:p.panels||p.manifest?.contributes?.panels||[],types:p.types||[],worker:p.hasWorker}))
    .sort((a,b)=>Number(b.status==="running")-Number(a.status==="running") || a.name.localeCompare(b.name));
}

// A single flyout is shared by the overview, the activity bar and split panes.
export function bindPluginMenu(openStudio) {
  const events = new AbortController();
  const listen = (type,fn)=>document.addEventListener(type,fn,{capture:true,signal:events.signal});
  let anchor, menu, hideTimer, showTimer, refresh, locked=false, selected="", previous="", busy=false;
  function close() {
    clearTimeout(hideTimer); clearTimeout(showTimer);clearInterval(refresh);
    menu?.remove();
    anchor?.removeAttribute("aria-expanded");
    menu=anchor=null;
    selected=previous="";
    busy=locked=false;
  }
  function position() {
    if (!anchor?.isConnected || !anchor.checkVisibility() || !menu) return close();
    const a=anchor.getBoundingClientRect(), m=menu.getBoundingClientRect();
    const x=anchor.matches(".op-plugins") && a.left>m.width+12?a.left-m.width-5:a.right+m.width<innerWidth-8?a.right+5:innerWidth-m.width-10;
    const y=anchor.matches(".op-plugins")?a.top-10:a.bottom+6;
    menu.style.left=Math.max(5,x)+"px";
    menu.style.top=Math.max(6,Math.min(y,innerHeight-m.height-8))+"px";
  }
  function draw(list,focus=false) {
    if (!menu) return;
    menu.replaceChildren();
    const plugin=list.find(p=>p.key===selected);
    if (plugin) {
      const back=element(menu,"button","op-back",msg("‹  已启用插件"));
      back.onclick=()=>{selected="";draw(list,true)};
      element(menu,"strong","",plugin.name);
      const ours=isPrism(plugin.key);
      if(!ours||plugin.status==="errored")element(menu,"p","op-status "+plugin.status,msg(statusText[plugin.status]));
      element(menu,"small","",plugin.key+"  ·  "+(plugin.version||""));
      if (plugin.types.length) element(menu,"small","",plugin.types.join(" · "));
      if(ours){
        const studio=element(menu,"button","op-launch",msg("打开工具与美化  ↗"));
        studio.onclick=()=>{close();openStudio()};
      }else if (!plugin.panels.length) element(menu,"p","",msg("此插件未提供独立侧栏。"));
      for (const view of ours?[]:plugin.panels) {
        const open=element(menu,"button","op-launch",msg("打开 ")+(view.title||view.id)+"  ↗");
        open.onclick=async()=>{
          const parent=anchor?.closest(".op-sheet");
          if (await route("plugin:"+plugin.key+"/"+view.id)) {
            close();
            if(parent&&!parent.classList.contains("op-pinned"))parent.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));
          } else open.textContent=msg("当前工作区未提供该面板");
        };
      }
    } else {
      element(menu,"strong","",msg("已启用插件 · ")+list.length);
      for (const p of list) {
        const row=element(menu,"button","op-plugin-entry");
        element(row,"span","op-status "+p.status,p.name);
        element(row,"small","",(isPrism(p.pluginKey)||isPrism(p.key)?msg("工具与美化"):msg(statusText[p.status]))+"  ›");
        row.onclick=()=>{selected=p.key;locked=true;draw(list,true)};
      }
      if (!list.length) element(menu,"p","",msg("当前没有启用的插件"));
    }
    position();
    if (focus) menu.querySelector("button")?.focus({preventScroll:true});
  }
  async function update() {
    if (busy || !menu) return;
    const current=menu;
    busy=true;
    try {
      const list=enabledPlugins(await window.api.plugins.list());
      if (current!==menu) return;
      const sig=JSON.stringify(list);
      if (sig!==previous) {previous=sig;draw(list,menu.contains(document.activeElement));}
      else position();
    } catch {
      if (current===menu) {previous=""; menu.textContent=msg("暂时无法读取插件状态");position();}
    } finally {if (current===menu) busy=false;}
  }
  function open(target,click) {
    if (target===anchor) {clearTimeout(hideTimer);locked ||= click;return;}
    close();
    anchor=target;
    locked=click;
    anchor.setAttribute("aria-expanded","true");
    menu=element(document.body,"div","op-plugin-menu",msg("正在读取插件…"));
    menu.setAttribute("role","dialog");
    menu.setAttribute("aria-label",msg("插件运行状态"));
    menu.dataset.nativeChatTypingRedirectIgnore="true";
    position();
    if (menu) {update();refresh=setInterval(update,3000);}
  }
  listen("pointerover",e=>{
    if (e.pointerType==="touch") return;
    if (menu?.contains(e.target)) {clearTimeout(hideTimer);return;}
    const el=e.target.closest(opener);
    if (!el || el.contains(e.relatedTarget) || el.popoverTargetElement?.matches(":popover-open")) return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    showTimer=setTimeout(()=>{if (el.isConnected) open(el,false)},160);
  });
  listen("pointerout",e=>{
    if (e.target.closest(opener)?.contains(e.relatedTarget)) return;
    if (e.target.closest(opener)) clearTimeout(showTimer);
    if (!locked && (anchor?.contains(e.target)||menu?.contains(e.target))) {
      clearTimeout(hideTimer);hideTimer=setTimeout(close,340);
    }
  });
  listen("click",e=>{
    const el=e.target.closest(opener);
    if (!el || bypass) return;

    e.stopPropagation();e.preventDefault();
    if (locked && el===anchor) close();
    else {open(el,true);if (!e.detail) menu?.querySelector("button")?.focus();}
  });
  listen("pointerdown",e=>{if (!e.target.closest(opener) && !menu?.contains(e.target)) close()});
  listen("keydown",e=>{
    if (menu && e.key==="Escape") {e.preventDefault();e.stopPropagation();const t=anchor;close();t?.focus({preventScroll:true});}
  });
  listen("visibilitychange",close);
  window.addEventListener("resize",close,{signal:events.signal});
  return ()=>{events.abort();close()};
}

// Orca renders hover cards, menus, command palettes and tooltips in separate
// portals. Classify the actual painted surface, never the floating positioner.
const windowSlots = [
  "hover-card", "popover", "tooltip", "select", "dropdown-menu", "dropdown-menu-sub",
  "context-menu", "context-menu-sub", "dialog", "command-dialog", "sheet"
].map(name=>'[data-slot="'+name+'-content"]').join(",");
const windowSelector = [
  windowSlots, ".op-sheet", ".op-plugin-menu", ".op-part-menu", ".hs-pop", ".hs-usage-flyout",
  "[role=menu]", "[role=dialog]", "[role=alertdialog]", "[data-agent-launch-picker]",
  "[data-radix-menu-content]", "[data-tab-hover-card]", "[data-usage-options-menu]",
  "[data-link-action-popover]", "[data-workspace-status-appearance-popover]",
  "[data-native-chat-context-menu]", "[data-note-popover]", "[data-send-menu]", "[data-slash-menu]",
  "[data-checks-tooltip]", "[data-floating-terminal-panel]", "[data-annotate-palette-tooltip]",
  "[data-radix-popper-content-wrapper] > [data-side]", ".fixed.bg-floating-surface",
  ".absolute.bg-floating-surface", "[role=listbox]:is(.fixed,.absolute,[data-side])",
  ".fixed.bg-popover.border-floating-border", "[data-terminal-search-root]", "[data-agent-launch-pane-notice]",
  ':is(.absolute,.fixed).shadow-floating:is(.bg-card,.bg-popover,[class~="bg-popover/95"])',
  ':is(.absolute,.fixed).border[class~="bg-card/95"]:is(.shadow-lg,.shadow-xs)',
  "[data-sonner-toast][data-styled=true]"
].join(",");
const sidebarSelector = "[data-worktree-card-surface][data-worktree-card-active],[data-bot-sidebar-chat][aria-current],[data-right-sidebar-open=true],.op-tab";
const surfacesSelector = windowSelector+","+sidebarSelector;
function kindFor(el){
  if(el.matches(".hs-studio,.op-dashboard,[data-slot=dialog-overlay],[data-radix-popper-content-wrapper],[role=menuitem]"))return;
  // Some pickers have both a dialog shell and a nested list with menu semantics.
  // Keep genuine submenus (separate positioned surfaces), skip inner lists.
  if(el.matches("[data-agent-launch-picker],[role=menu],[role=listbox]") &&
     !el.matches(windowSlots+",[data-radix-menu-content],[popover],.absolute,.fixed") &&
     !el.parentElement?.hasAttribute("data-radix-popper-content-wrapper") &&
     el.parentElement?.closest(windowSlots+",[role=dialog],[role=menu]"))return;
  if(el.matches(sidebarSelector))return "sidebar";
  if(el.matches("[data-slot=tooltip-content],[data-checks-tooltip],[data-annotate-palette-tooltip]"))return "tip";
  if(el.matches("[data-floating-terminal-panel],[data-slot=sheet-content]"))return "frame";
  return "panel";
}

export function bindEdges(enabled=()=>true) {
  const events=new AbortController(), signal=events.signal;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const surfaces=new Set(), lit=new Set();
  let raf=0, x=0, y=0, pointing=false, origin;
  function schedule(){if(pointing&&!raf)raf=requestAnimationFrame(paint)}
  const resize=new ResizeObserver(schedule);
  function clear(el){
    if(!lit.delete(el))return;
    for(const key of ["--op-light","--op-light-x","--op-light-y"])el.style.removeProperty(key);
  }
  function remove(el){
    if(!surfaces.delete(el))return;
    clear(el);resize.unobserve(el);delete el.dataset.opSurface;
  }
  function register(el){
    const kind=el.matches(surfacesSelector)&&kindFor(el);
    if(!kind){remove(el);return}
    if(kind!=="sidebar")el.dataset.opSurface=kind;
    if(!surfaces.has(el)){surfaces.add(el);resize.observe(el)}
    schedule();
  }
  function scan(root){
    if(root.nodeType!==1)return;
    if(root.matches(surfacesSelector))register(root);
    if(root.childElementCount)root.querySelectorAll(surfacesSelector).forEach(register);
  }
  const watch=new MutationObserver(changes=>{
    let prune=false;
    for(const change of changes){
      if(change.type==="attributes"){register(change.target);continue}
      for(const node of change.addedNodes)scan(node);
      if(change.removedNodes.length)prune=true;
    }
    if(prune)for(const el of surfaces)if(!el.isConnected)remove(el);
  });
  watch.observe(document.body,{subtree:true,childList:true,attributes:true,
    attributeFilter:["data-slot","role","data-state","data-worktree-card-active","data-right-sidebar-open","aria-current","hidden"]});
  scan(document.body);
  function reset(){
    pointing=false;origin=null;cancelAnimationFrame(raf);raf=0;
    lit.forEach(clear);
  }
  function paint(){
    raf=0;
    if(reduced.matches||!enabled()||document.hidden||document.querySelector("dialog.op-dashboard[open]"))return reset();
    const targets=[];
    for(const el of surfaces){
      const r=el.getBoundingClientRect();
      if(!r.width||!r.height||!el.checkVisibility({visibilityProperty:true})){clear(el);continue}
      const dx=Math.max(0,r.left-x,x-r.right),dy=Math.max(0,r.top-y,y-r.bottom);
      let distance=Math.hypot(dx,dy), px=x, py=y;
      // The label can be an entire sidebar width away from its portal.
      // Project its pointer towards only the facing edge of that hover card.
      if(distance>24 && origin?.isConnected && el.matches("[data-slot=hover-card-content],[data-tab-hover-card]") &&
          el.dataset.state!=="closed"){
        const anchor=origin.getBoundingClientRect();
        const facing=dy===0 ? Math.min(Math.abs(anchor.right-r.left),Math.abs(anchor.left-r.right)) :
          dx===0 ? Math.min(Math.abs(anchor.bottom-r.top),Math.abs(anchor.top-r.bottom)) : Infinity;
        if(facing<=32 && x>=anchor.left && x<=anchor.right && y>=anchor.top && y<=anchor.bottom){
          const d=24+20*(1-Math.exp((24-distance)/70));
          if(dx)px=x<r.left?r.left-d:r.right+d;
          if(dy)py=y<r.top?r.top-d:r.bottom+d;
          distance=d;
        }
      }
      if(distance>=125){clear(el);continue}
      const t=1-distance/125;
      // Map back through the opening scale transform. Do not clamp the centre
      // to the corner: it should travel continuously while rounding the edge.
      targets.push([el,(px-r.left)*el.offsetWidth/r.width,(py-r.top)*el.offsetHeight/r.height,t*t*(3-2*t)]);
    }
    for(const [el,px,py,strength] of targets){
      lit.add(el);
      el.style.setProperty("--op-light-x",px.toFixed(2)+"px");
      el.style.setProperty("--op-light-y",py.toFixed(2)+"px");
      el.style.setProperty("--op-light",strength.toFixed(3));
    }
  }
  document.addEventListener("pointermove",e=>{
    if(e.pointerType==="touch"||reduced.matches||!enabled())return reset();
    origin=e.target.closest?.("[data-slot=hover-card-trigger],[data-hover-card-resting],[data-bot-sidebar-entry]");
    x=e.clientX;y=e.clientY;pointing=true;schedule();
  },{passive:true,capture:true,signal});
  // A delayed Bot card can appear after the pointer has stopped completely.
  for(const name of ["toggle","animationend","transitionend","scroll"]){
    document.addEventListener(name,e=>{
      if(name==="scroll"||name==="toggle"||surfaces.has(e.target))schedule();
    },{capture:true,passive:true,signal});
  }
  window.addEventListener("resize",schedule,{signal});
  reduced.addEventListener("change",reset,{signal});
  window.addEventListener("blur",reset,{signal});
  document.addEventListener("pointerleave",reset,{signal});
  document.addEventListener("visibilitychange",reset,{signal});
  return ()=>{events.abort();watch.disconnect();resize.disconnect();reset();surfaces.forEach(remove)};
}

// Preserve Orca's own handlers and permission state. The menu only proxies
// commands that are present in the currently visible chat pane.
export function bindChrome(views,focused){
  const selector="[data-pane-actions-menu-trigger]";
  const toggle=document.createElement("button");
  toggle.type="button";toggle.className="op-top-overview";
  toggle.setAttribute("aria-label",msg("切换会话概览"));
  toggle.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M7 9h10M7 12h10M7 15h6"/></svg>';
  // Bot home and other standalone chats have no workspace pane actions menu.
  const more=document.createElement("button"),popup=document.createElement("div");
  more.type="button";more.className="op-top-more";
  more.setAttribute("aria-label",msg("聊天操作"));
  more.setAttribute("aria-haspopup","menu");more.setAttribute("aria-expanded","false");
  more.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  popup.className="op-chrome-menu";popup.popover="auto";popup.setAttribute("role","menu");
  popup.setAttribute("aria-label",msg("聊天操作"));
  popup.addEventListener("toggle",()=>more.setAttribute("aria-expanded",String(popup.matches(":popover-open"))));
  more.popoverTargetElement=popup;
  more.onclick=e=>{
    e.preventDefault();
    if(popup.matches(":popover-open")){popup.hidePopover();return}
    const rect=more.getBoundingClientRect();
    popup.style.top=rect.bottom+4+"px";
    popup.style.right=Math.max(6,innerWidth-rect.right)+"px";
    popup.showPopover({source:more});
    popup.querySelector("button:not([disabled])")?.focus({preventScroll:true});
  };
  const listeners=new AbortController();
  // Native title tooltips are drawn by Windows outside the renderer. The two
  // plugin controls share the same portalled hover hint as the app's menus.
  let tipTimer;
  const tip=document.createElement("div");
  tip.className="op-chrome-tip";tip.dataset.slot="tooltip-content";tip.setAttribute("role","tooltip");
  function hideTip(){clearTimeout(tipTimer);tip.remove()}
  for(const action of [toggle,more]){
    function queueTip(){
      hideTip();
      tipTimer=setTimeout(()=>{
        if(!action.isConnected||action.hidden||action.getAttribute("aria-expanded")==="true")return;
        const r=action.getBoundingClientRect();
        tip.textContent=action.getAttribute("aria-label");document.body.append(tip);
        tip.style.top=r.bottom+6+"px";
        tip.style.left=Math.max(6,Math.min(innerWidth-tip.offsetWidth-6,(r.left+r.right-tip.offsetWidth)/2))+"px";
      },430);
    }
    action.onpointerenter=e=>{if(e.pointerType!=="touch")queueTip()};
    action.onfocus=()=>{if(action.matches(":focus-visible"))queueTip()};
    action.onpointerleave=action.onblur=action.onpointerdown=hideTip;
  }
  document.addEventListener("keydown",hideTip,{capture:true,signal:listeners.signal});
  window.addEventListener("blur",hideTip,{signal:listeners.signal});
  window.addEventListener("resize",hideTip,{signal:listeners.signal});
  const strip=document.createElement("div");
  strip.className="op-bot-tools";
  let view,bar,frame=0;
  const resize=new ResizeObserver(schedule);
  let tracked;
  function dockTools(node){
    if(node!==tracked){
      resize.disconnect();tracked=node;
      if(node)resize.observe(node);
    }
    if(node){
      if(!strip.isConnected)document.body.append(strip);
      strip.style.right=Math.round(innerWidth-node.getBoundingClientRect().left+4)+"px";
      if(toggle.parentElement!==strip)strip.append(toggle);
    }
  }
  function restore(){
    hideTip();bar?.removeAttribute("data-op-merged");bar=null;
    popup.remove();more.remove();
    document.querySelectorAll(".op-chat-commands").forEach(n=>n.remove());
  }
  function inject(menu,trigger,controls){
    if(menu.querySelector(".op-chat-commands"))return;
    const box=element(menu,"div","op-chat-commands");
    box.setAttribute("role","group");box.setAttribute("aria-label",msg("当前聊天"));
    for(const source of controls){
      const label=source.getAttribute("aria-label");
      const item=element(box,"button","op-chat-command");
      item.setAttribute("role","menuitem");
      item.disabled=source.disabled;
      const icon=source.querySelector("svg")?.cloneNode(true);
      if(icon)item.append(icon);
      element(item,"span","",label);
      item.onclick=e=>{
        e.preventDefault();e.stopPropagation();
        if(menu===popup)popup.hidePopover();
        else menu.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true}));
        requestAnimationFrame(()=>{
          if(!source.isConnected||source.disabled)return;
          if(source.getAttribute("aria-haspopup")==="menu"){
            source.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",code:"ArrowDown",bubbles:true,cancelable:true}));
          }else source.click();
        });
      };
    }
    box.onkeydown=e=>{
      if(!["ArrowDown","ArrowUp"].includes(e.key))return;
      const all=[...menu.querySelectorAll('[role="menuitem"]:not([disabled]):not([data-disabled])')];
      const i=all.indexOf(e.target);
      if(i<0)return;
      e.preventDefault();e.stopPropagation();all[(i+(e.key==="ArrowDown"?1:-1)+all.length)%all.length]?.focus();
    };
  }
  function sync(){
    frame=0;
    const list=views();
    const next=list.find(v=>v.pane===focused())||list[0];
    const buttons=[...document.querySelectorAll(selector)].filter(el=>el.getBoundingClientRect().width>0&&el.checkVisibility({visibilityProperty:true}));
    let trigger=buttons.find(el=>el.getAttribute("aria-expanded")==="true")||buttons[0];
    if(next!==view){view?.overview.attach(null);restore();view=next}
    const anchor=[...document.querySelectorAll(".sidebar-toggle")].find(el=>{
      const r=el.getBoundingClientRect();
      return r.width&&r.top<48&&r.right>innerWidth/2&&!el.classList.contains("sidebar-toggle-compact")&&el.checkVisibility();
    });
    const fallback=document.querySelector(".window-controls")||document.querySelector(".window-controls-titlebar-spacer");
    const overlay=navigator.windowControlsOverlay;
    const safeRight=overlay?.visible?overlay.getTitlebarAreaRect().right:0;
    const sideHeader=anchor?.closest(".right-sidebar-header-inset,.right-sidebar-header-side-inset");
    dockTools(!trigger&&view&&anchor?(sideHeader?.parentElement||anchor):null);
    if(!view||!trigger&&!anchor&&!fallback&&!safeRight){
      view?.overview.attach(null);toggle.remove();strip.remove();restore();return;
    }
    if(trigger){
      if(trigger.nextElementSibling!==toggle)trigger.after(toggle);
      if(strip.isConnected)strip.remove();
    }else if(!anchor){
      if(!strip.isConnected)document.body.append(strip);
      strip.style.right=Math.max(6,innerWidth-(safeRight||fallback.getBoundingClientRect().left)+6)+"px";
      if(toggle.parentElement!==strip)strip.append(toggle);
    }
    view.overview.attach(toggle);
    let actions;
    for(let node=view.pane;node&&node!==document.body;node=node.parentElement){
      const candidates=[...node.querySelectorAll(".pane-title-bar[data-chromeless] .pane-title-actions")].filter(el=>el.getBoundingClientRect().width);
      actions=candidates.find(el=>el.closest('[data-active-pane=true]'))||(candidates.length===1?candidates[0]:null);
      if(actions)break;
    }
    if(bar!==actions){restore();bar=actions}
    if(trigger&&more.isConnected)restore();
    bar=actions;
    if(!bar)return;
    const controls=[...bar.querySelectorAll("button[aria-label]")].filter(b=>!b.hidden);
    if(!controls.length){restore();return}
    if(!trigger){
      if(toggle.previousElementSibling!==more)toggle.before(more);
      if(!popup.isConnected)document.body.append(popup);
      const signature=controls.map(c=>[c.getAttribute("aria-label"),c.disabled].join(":")).join("|");
      if(popup.dataset.signature!==signature||!popup.childElementCount||controls.some(c=>!c.hasAttribute("data-op-proxy"))){
        popup.dataset.signature=signature;popup.replaceChildren();inject(popup,more,controls);
      }
    }
    for(const control of controls)control.dataset.opProxy="";
    bar.dataset.opMerged="";
    if(!trigger)return;
    const menu=document.getElementById(trigger.getAttribute("aria-controls")||"")||
      [...document.querySelectorAll('[role=menu][data-state=open]')].find(el=>el.getAttribute("aria-labelledby")===trigger.id);
    if(menu&&trigger.getAttribute("aria-expanded")==="true")inject(menu,trigger,controls);
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(sync)}
  const observer=new MutationObserver(records=>{
    if(records.some(r=>r.target.closest?.(".pane-title-actions")|| (r.type==="attributes"?r.target.matches(selector+",.pane-title-bar"):
      [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&!n.closest(".op-overview")&&
        (n.matches(selector+",.sidebar-toggle,.window-controls,.op-top-overview,[role=menu],.pane-title-bar,.op-dock,[data-radix-popper-content-wrapper]")||
         n.querySelector(selector+",.sidebar-toggle,.op-dock,.pane-title-bar,[role=menu]"))))))schedule();
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["data-state","data-active-pane","aria-controls","aria-expanded"]});
  for(const name of ["resize","focusin","pointerdown","visibilitychange"])window.addEventListener(name,schedule,{capture:true,signal:listeners.signal});
  navigator.windowControlsOverlay?.addEventListener("geometrychange",schedule,{signal:listeners.signal});
  toggle.onclick=()=>view?.overview.toggle();
  schedule();
  return ()=>{observer.disconnect();listeners.abort();cancelAnimationFrame(frame);dockTools(null);strip.remove();restore();toggle.remove();view?.overview.attach(null)};
}
