import {languages,setLanguage} from "./i18n.js";
import {pluginKey,identifyPlugin} from "./host.js";
import {mountForest} from "./forest.js";
// Obsidian Prism native renderer · GPL-3.0-only
// The overview reads this chat locally and queries the host for enabled plugin metadata.
import { bindEdges, bindPluginMenu, bindChrome, bindAppearance, saveAppearance } from "./workbench.js";
import { mountStudio, petList, habitats } from "./studio.js";
import { mountOverview } from "./overview.js";
import { mountDualMascotStage } from "../panel/mascot-rig.js";
import { createRippleField } from "../panel/prism-ripple.js";

const cardSelector = ".native-chat-composer-card,[data-native-chat-composer-scope].border-chat-composer-border.bg-chat-composer-surface";
const traySelector = "[data-native-chat-composer-tray-frame]";
const key = "obsidian-prism.chat.v1";
let studio, focused;
const powerKeys=["overview","expandStats","edgeGlow","eventLog"];
const prefs = { language:"en", orbitIds:[],iconScale:"large", mode:"auto", cool:true, ambient:"100", palette:"obsidian",pets:true,crab:false,habitats:true,habitat:"auto",orcaWhale:false, paper:"#0b0b0e", ink:"#f3f3f5", highlight:"#91c9ff", season:false, chatFont:"host", sidebar:true, smooth:true, compact:false, overview:true, expandStats:false, edgeGlow:true, eventLog:true, wave:true, whale:true, cat:true, dragon:true, coat:false, meters:true, animation:true, material:"soft", accent:"sky", radius:"balanced", waveLevel:"100", font:"host", ligatures:false };
try {
  const choices = {language:Object.keys(languages),iconScale:["normal","large"],ambient:["0","35","70","100"],palette:["obsidian","warm","custom"],habitat:Object.keys(habitats),chatFont:["host","system","yahei"],mode:["auto","orbit","glow","off"],material:["soft","halo","plain"],accent:["sky","iris","amber","mono"],radius:["sharp","balanced","soft"],waveLevel:["35","70","100"],font:["host","mono","cascadia"]};
  const saved = JSON.parse(localStorage.getItem(key));
  for (const name of Object.keys(prefs)) {
    if(name==="orbitIds"){if(Array.isArray(saved?.orbitIds))prefs.orbitIds=[...new Set(saved.orbitIds.filter(x=>typeof x==="string"&&x))].slice(0,10);continue}
    if(["paper","ink","highlight"].includes(name)){if(/^#[0-9a-f]{6}$/i.test(saved?.[name]))prefs[name]=saved[name];continue;}
    if (choices[name] ? choices[name].includes(saved?.[name]) : typeof saved?.[name] === "boolean") prefs[name] = saved[name];
  }
} catch { /* unavailable storage uses in-memory preferences */ }

const mounted = new Map();

// Use the native renderer's resolved mode. Never push cached settings on launch.
let revision=0, connected=false, lastSwitcher, lastMotion;
prefs.scheme=document.querySelector("html.light,body.light")?"light":"dark";
prefs.base=prefs.scheme;
prefs.reduceVisualEffects=false;
function paintShell(){
  const root=document.documentElement;
  root.dataset.hsIcons=prefs.iconScale;
  root.dataset.hsPalette=prefs.palette;
  root.dataset.hsBase=prefs.base;
  root.toggleAttribute("data-hs-sidebar",prefs.sidebar);
  root.toggleAttribute("data-hs-calm",calm());
  for(const k of ["paper","ink","highlight"])root.style.setProperty("--op-"+k,prefs[k]);
}
function receiveAppearance(next){
  if(prefs.palette==="custom")delete next.palette;
  Object.assign(prefs,next);
  paintShell();
  for(const view of mounted.values())view.configure();
  studio?.refreshAppearance();
}
async function syncSettings(){
  const seq=++revision;
  try {
    const res=await window.api?.plugins?.getSettings?.({pluginKey});
    if(seq!==revision) return;
    connected=!!res?.values;
    if(!connected) return;
    let changed=false;
    if(Object.hasOwn(languages,res.values.language)&&prefs.language!==res.values.language)apply({language:res.values.language});
    if(lastSwitcher&&lastSwitcher!==res.values.activeTheme&&res.values.activeTheme){
      const scheme=res.values.activeTheme==="horizon-light"?"light":"dark";
      void saveAppearance({scheme}).catch(()=>{});
    }
    lastSwitcher=res.values.activeTheme;
    if(lastMotion&&lastMotion!==res.values.motion){
      prefs.animation=res.values.motion!=="off";changed=true;
    }
    lastMotion=res.values.motion;
    for(const name of powerKeys){
      const value=res.values[name];
      if(typeof value==="boolean" && value!==prefs[name]) {prefs[name]=value;changed=true;}
    }
    const petKeys={showMascots:"pets",orcaWhale:"orcaWhale",showHabitats:"habitats",rainbowCoat:"coat"};
    for(const [k,name] of Object.entries(petKeys)){
      if(typeof res.values[k]==="boolean"&&res.values[k]!==prefs[name]){prefs[name]=res.values[k];changed=true}
    }
    if(typeof res.values.activeMascots==="string"){
      const ids=res.values.activeMascots.split(",");
      for(const [k,id] of petList)if(prefs[k]!==ids.includes(id)){prefs[k]=ids.includes(id);changed=true}
    }
    if(changed) for(const view of mounted.values()) view.configure();
  } catch {if(seq===revision) connected=false;}
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const calm=()=>reduced.matches||prefs.reduceVisualEffects||!prefs.animation;
const create = (tag, parent, className = "") => {
  const el = document.createElement(tag);
  el.className = className;
  parent.append(el);
  return el;
};

function apply(patch) {
  ++revision;
  Object.assign(prefs,patch);
  if("language" in patch){studio?.syncLanguage();updateLanguage()}
  paintShell();
  try { localStorage.setItem(key,JSON.stringify(prefs)); } catch {}
  for (const view of mounted.values()) view.configure();
}
function mount(card, pane) {
  const dock = create("div", pane, "op-dock");
  const aura = create("div", pane, "op-aura");
  aura.setAttribute("aria-hidden","true");
  const canvas = create("canvas", pane, "op-wave");
  const forest=mountForest(dock);
  const stage = create("div", dock, "op-actors");
  const events = new AbortController();
  const opts = { passive:true, signal:events.signal };
  const staticPane = getComputedStyle(pane).position === "static";
  const staticCard = getComputedStyle(card).position === "static";
  if (staticPane) pane.classList.add("op-parent");
  if (staticCard) card.classList.add("op-parent");
  card.classList.add("op-composer");
  let rig, wave, spacer, tray, raf = 0, active = false, lastSize = "", lastRoster = "";
  const overview = mountOverview(pane,card,tab=>{focused=pane;studio.open(tab)});

  for (const type of ["focusin","pointerdown"]) pane.addEventListener(type,()=>{focused=pane},opts);
  const ro = new ResizeObserver(layout);
  const scheme = new MutationObserver(layout);
  scheme.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
  // Pinning the overview changes the available composer width and can reflow
  // its toolbar before the next native ResizeObserver delivery.
  scheme.observe(pane,{attributes:true,attributeFilter:["data-native-chat-scheme","class"]});
  // A capped composer can move without resizing when the transcript attaches
  // or the sidebar finishes animating. Re-measure its position in both cases.
  if(card.parentElement) ro.observe(card.parentElement);
  pane.addEventListener("transitionend",e=>{
    if(e.target instanceof Element && e.target.contains(card))layout();
  },opts);
  ro.observe(canvas);
  ro.observe(card);
  ro.observe(pane);
  function layout() {
    if (!raf) raf = requestAnimationFrame(measure);
  }
  function measure() {
    raf = 0;
    const rect = card.getBoundingClientRect();
    const area = pane.getBoundingClientRect();
    const visible = !document.hidden && rect.width > 110 && rect.height > 0 && innerHeight > 460 &&
      rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth &&
      card.checkVisibility({visibilityProperty:true});
    dock.hidden = !visible;
    forest.update(visible&&prefs.season?"auto":"",calm());
    aura.hidden=!visible||!prefs.cool||prefs.material==="plain"||prefs.ambient==="0";
    canvas.hidden = !visible || !prefs.wave;
    if (!visible) {
      if (active) { wave?.pause(); rig?.park(true); }
      active = false;
      return;
    }
    // Clip the glyph layer even when the native toolbar creates its own stacking context.
    const x=Math.round(rect.left-area.left), y=Math.round(rect.top-area.top);
    const right=x+Math.round(rect.width),bottom=y+Math.round(rect.height);
    const radius=Math.min(parseFloat(getComputedStyle(card).borderRadius)||0,rect.height/2,rect.width/2);
    const hole="M"+x+" "+(y+radius)+"Q"+x+" "+y+" "+(x+radius)+" "+y+"H"+(right-radius)+"Q"+right+" "+y+" "+right+" "+(y+radius)+"V"+(bottom-radius)+"Q"+right+" "+bottom+" "+(right-radius)+" "+bottom+"H"+(x+radius)+"Q"+x+" "+bottom+" "+x+" "+(bottom-radius)+"Z";
    aura.style.clipPath=canvas.style.clipPath='path(evenodd, "M0 0H'+area.width+'V'+area.height+'H0Z'+hole+'")';
    aura.style.setProperty("--op-horizon",Math.min(area.height,Math.max(135,area.bottom-rect.top+18))+"px");
    const nextTray = pane.querySelector(traySelector);
    if (nextTray !== tray) {
      if (tray) ro.unobserve(tray);
      tray = nextTray;
      if (tray) ro.observe(tray);
    }
    const t = tray?.getBoundingClientRect();
    const stacked = t?.height > 0 && t.bottom <= rect.top + 10 && rect.top - t.bottom < 90;
    const next = stacked ? tray.closest("[data-native-chat-composer-tray-stack]") || tray : card;
    if (next !== spacer) {
      spacer?.classList.remove("op-space");
      spacer = next;
      spacer.classList.add("op-space");
      layout();
    }
    dock.style.left = Math.round(rect.left-area.left+pane.scrollLeft-pane.clientLeft) + "px";
    dock.style.top = Math.round((stacked ? t.top : rect.top)-area.top+pane.scrollTop-pane.clientTop-84) + "px";
    dock.style.width = rect.width + "px";
    const roster = prefs.pets?petList.filter(([k])=>prefs[k]).map(([,id])=>id+"1").join(","):"";
    stage.hidden = !roster;
    if (!roster && rig) { rig.destroy(); rig = null;delete stage.dataset.habitat; }
    if (roster && !rig) {
      rig = mountDualMascotStage(stage, {mascot:"r:"+roster, tapJump:true, showHabitats:prefs.habitats,
        reducedMotion:calm(), orcaWhale:prefs.orcaWhale, storage:{getItem:()=>null, setItem:()=>{}}});
      rig.setAmbientRim({active:true, rgb:[103,210,255], strength:.8, side:-1});
    } else if (rig && lastRoster !== roster) rig.setState({mascot:"r:"+roster});
    lastRoster = roster;
    rig?.setChromaticCoat(prefs.coat);
    rig?.setOrcaWhale(prefs.orcaWhale);
    rig?.setHabitatsVisible(prefs.habitats);
    if(rig&&stage.dataset.habitat!==prefs.habitat){rig.setHabitatPreview(prefs.habitat);stage.dataset.habitat=prefs.habitat}
    if (!active) rig?.park(false);
    const size = canvas.clientWidth+"x"+canvas.clientHeight;
    if (!prefs.wave && wave) { wave.dispose(); wave = null; }
    if (prefs.wave && !wave) {
      wave = createRippleField(canvas, {fullPage:true, reducedMotion:calm(), perfMode:"performance"});
      wave.setAmbientIntensity(Number(prefs.waveLevel)/100);
    } else if (!active) wave?.resume();
    else if (lastSize !== size) wave?.resize();
    wave?.setTheme(prefs.base==="light"?"horizon-light":"obsidian-horizon");
    lastSize = size;
    active = true;
  }
  function configure() {
    pane.classList.toggle("op-cool", prefs.cool);
    pane.dataset.hsPalette=prefs.palette;
    pane.dataset.hsFace=prefs.chatFont;
    pane.style.setProperty("--hs-ambient",Number(prefs.ambient)/100);
    for(const [name,color] of Object.entries({paper:prefs.paper,ink:prefs.ink,highlight:prefs.highlight})){
      pane.style.setProperty("--op-"+name,color);
    }
    document.documentElement.dataset.hsIcons=prefs.iconScale;
    document.documentElement.toggleAttribute("data-hs-sidebar",prefs.sidebar);
    pane.classList.toggle("op-compact", prefs.compact);
    overview.enable(prefs.overview,prefs);
    card.dataset.opMode = calm() && prefs.mode==="orbit"?"glow":prefs.mode;
    delete card.dataset.opNear;
    for(const k of ["radius","accent","material","font","ligatures"])pane.setAttribute("data-hs-"+k,prefs[k]);
    pane.toggleAttribute("data-hs-calm",calm());
    wave?.setAmbientIntensity(Number(prefs.waveLevel)/100);
    wave?.setReducedMotion(calm());
    rig?.setState({reducedMotion:calm()});
    layout();
  }
  function away() {
    cancelAnimationFrame(moveFrame);
    moveFrame = 0;
    delete card.dataset.opNear;
    forest.setHover(false);
    wave?.pointerLeave();
  }
  let moveFrame = 0;
  pane.addEventListener("pointermove", e => {
    if (!active || calm() || (!wave && !prefs.season && prefs.mode !== 'auto')) return;
    cancelAnimationFrame(moveFrame);
    moveFrame = requestAnimationFrame(() => {
      moveFrame = 0;
      if (!active) return;
      const r = card.getBoundingClientRect();
      const x = e.clientX-r.left, y = e.clientY-r.top;
      if(prefs.season){
        const d=dock.getBoundingClientRect();
        forest.setHover(x>=0 && x<r.width && e.clientY>=d.bottom-96 && e.clientY<r.bottom && !e.target.closest(".op-overview,.hs-pop"));
      }
      const dx=Math.max(-x,0,x-r.width),dy=Math.max(-y,0,y-r.height);
      const proximity=1-Math.hypot(dx,dy)/120;
      if (prefs.mode==="auto" && proximity>0 && e.pointerType!=="touch" && !e.target.closest(".op-overview,.hs-pop,.hs-studio")) {
        card.dataset.opNear = "";
        card.style.setProperty("--op-strength",String(proximity*proximity*(3-2*proximity)));
        card.style.setProperty("--op-x", x+"px");
        card.style.setProperty("--op-y", y+"px");
      } else delete card.dataset.opNear;
      if (wave) {
        const box = canvas.getBoundingClientRect();
        if (e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom) {
          const {cssW,cssH} = wave.getDims();
          wave.pointerMove((e.clientX-box.left)*cssW/box.width, (e.clientY-box.top)*cssH/box.height, e.movementX, e.movementY);
        }
        else wave.pointerLeave();
      }
    });
  }, opts);
  pane.addEventListener("pointerdown", e => {
    if (!active || !wave || e.target.closest(".op-overview,.op-composer,.op-dashboard")) return;
    const r = canvas.getBoundingClientRect();
    if (r.width && r.height && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      const {cssW,cssH} = wave.getDims();
      wave.pointerDown((e.clientX-r.left)*cssW/r.width, (e.clientY-r.top)*cssH/r.height, 2.4);
    }
  }, {...opts, capture:true});
  pane.addEventListener("pointerleave", away, opts);
  pane.addEventListener("scroll", layout, opts);
  window.addEventListener("resize", layout, opts);
  window.addEventListener("blur", away, opts);
  reduced.addEventListener("change", configure, opts);
  configure();
  return {pane, dock, overview, read:overview.read, layout, configure, dispose() {
    forest.dispose();overview.dispose();
    pane.style.removeProperty("--hs-ambient");
    delete pane.dataset.hsPalette;delete pane.dataset.hsFace;
    for(const k of ["paper","ink","highlight"])pane.style.removeProperty("--op-"+k);
    if(focused===pane)focused=null;
    for(const k of ["radius","accent","material","font","ligatures","calm"])pane.removeAttribute("data-hs-"+k);
    pane.classList.remove("op-cool","op-compact");
    events.abort();
    ro.disconnect();
    scheme.disconnect();
    cancelAnimationFrame(raf);
    cancelAnimationFrame(moveFrame);
    wave?.dispose();
    rig?.destroy();
    aura.remove();canvas.remove();
    dock.remove();
    spacer?.classList.remove("op-space");
    if (staticPane) pane.classList.remove("op-parent");
    if (staticCard) card.classList.remove("op-parent");
    card.classList.remove("op-composer");
    delete card.dataset.opMode;
    delete card.dataset.opNear;
    card.style.removeProperty("--op-strength");
    card.style.removeProperty("--op-x");
    card.style.removeProperty("--op-y");
  }};
}

function scan() {
  for (const [card, view] of mounted) {
    if (!card.isConnected || !view.dock.isConnected || !view.pane.contains(card) || document.hidden) {
      view.dispose();
      mounted.delete(card);
    } else view.layout();
  }
  if (document.hidden) return;
  for (const card of document.querySelectorAll(cardSelector)) {
    const pane = card.closest(".native-chat-appearance") || card.parentElement;
    if (pane && !mounted.has(card)) mounted.set(card, mount(card, pane));
  }
}
const watch = cardSelector + "," + traySelector + ",.op-dock,[data-composer-tray-row],[data-native-chat-scroll]";
function relevant(node) {
  return node.nodeType === 1 && (node.matches(watch) || node.querySelector(watch));
}
const observer = new MutationObserver(records => {
  if (records.some(r => Array.from(r.addedNodes).some(relevant) || Array.from(r.removedNodes).some(relevant))) scan();
});
let cleanupUI, refreshing = false;
function updateLanguage(){
  if(!setLanguage(prefs.language)||refreshing)return;
  refreshing=true;
  queueMicrotask(()=>{
    refreshing=false;
    if(!cleanupUI)return;
    const tab=studio.currentTab();
    stop();
    start();
    if(tab)studio.open(tab);
  });
}
const languageObserver=new MutationObserver(updateLanguage);
function start() {
  setLanguage(prefs.language);
  languageObserver.observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
  paintShell();
  const disconnectTheme=bindAppearance(receiveAppearance);
  studio=mountStudio({prefs,apply,read:()=>{
    const views=[...mounted.values()].filter(v=>!v.dock.hidden&&v.dock.checkVisibility());
    return (views.find(v=>v.pane===focused)||views[0])?.read();
  }});
  const chrome=bindChrome(()=>[...mounted.values()].filter(v=>!v.dock.hidden&&v.card?.isConnected!==false&&v.pane.checkVisibility()),()=>focused);
  const edges = bindEdges(()=>prefs.edgeGlow&&!calm()), plugins = bindPluginMenu(()=>studio.open());
  identifyPlugin().then(()=>{if(cleanupUI)syncSettings()});
  const timer=setInterval(()=>{if(mounted.size && !document.hidden) syncSettings()},3500);
  window.addEventListener("focus",syncSettings);
  cleanupUI = ()=>{
    disconnectTheme();
    for(const k of ["hsBase","hsPalette","hsCalm"])delete document.documentElement.dataset[k];
    for(const k of ["paper","ink","highlight"])document.documentElement.style.removeProperty("--op-"+k);
    ++revision;clearInterval(timer);window.removeEventListener("focus",syncSettings);chrome();edges();plugins();studio.dispose();delete document.documentElement.dataset.hsIcons;document.documentElement.removeAttribute("data-hs-sidebar")};
  observer.observe(document.body, {subtree:true, childList:true});

  scan();
}
document.addEventListener("visibilitychange", scan);
window.addEventListener("pagehide", stop);
function stop() {
  languageObserver.disconnect();
  cleanupUI?.();
  observer.disconnect();
  for (const view of mounted.values()) view.dispose();
  mounted.clear();
  cleanupUI=undefined;
}
window.addEventListener("pageshow", e => { if (e.persisted) start(); });
start();
